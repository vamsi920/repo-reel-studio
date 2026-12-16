import { createClient } from "jsr:@supabase/supabase-js@2";
import { corsHeaders, jsonResponse } from "../_shared/cors.ts";
import { supabasePublishableKey } from "../_shared/supabase-keys.ts";
import {
  ANTHROPIC_VERSION,
  buildClaudeRequest,
  claudeAccess,
  guideModel,
  toOpenAiCompletion,
} from "./claude.ts";

/**
 * OpenAI-compatible endpoint for the in-app AI guide (page-agent in "guide
 * mode", see src/components/features/tutorial/ai-guide/), answered by Claude.
 * The browser speaks the OpenAI chat format both ways; `claude.ts` translates.
 * The key lives only here (NEO_LLM_GATEWAY_URL + NEO_LLM_GATEWAY_TOKEN, else
 * ANTHROPIC_API_KEY), never in the browser bundle.
 *
 * - Only real (non-anonymous) signed-in users may call it.
 * - The model and the output cap are fixed server-side; the browser can't
 *   pick a pricier model or ask for a huge completion.
 * - A small in-memory per-user limit stops a runaway client loop. It is per
 *   function instance, not global, which is enough for that purpose.
 *
 * `mode: "route_classify"` serves the frontend's model router ("Auto"): it
 * labels one user message LIGHT / STANDARD / HEAVY. The prompt, model and a
 * 16-token cap are fixed here; only the last user message is forwarded,
 * truncated, and the browser never sees a key. It has its own rate bucket so
 * routing can't starve the guide (or vice versa).
 */

const MAX_OUTPUT_TOKENS = 2048;
const MAX_REQUEST_BYTES = 200_000;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_CALLS = 40;

const ROUTE_CLASSIFY_MODE = "route_classify";
const ROUTE_CLASSIFY_MODEL = "claude-haiku-5-5";
const ROUTE_CLASSIFY_MAX_TOKENS = 16;
const ROUTE_CLASSIFY_MAX_INPUT_CHARS = 4000;
const ROUTE_CLASSIFY_MAX_CALLS = 30;
const ROUTE_CLASSIFY_PROMPT = [
  "You route requests to an AI coding agent between model tiers.",
  "Reply with exactly one word:",
  "LIGHT - chit-chat, short questions, trivial edits, summaries.",
  "STANDARD - ordinary coding tasks touching one area.",
  "HEAVY - multi-file refactors, architecture, hard debugging, security,",
  "performance or anything needing deep multi-step reasoning.",
].join("\n");

/**
 * `mode: "plan_guide"` asks for a whole guide as one JSON plan (no tools),
 * so the browser can show every step after the first without another call.
 */
const PLAN_GUIDE_MODE = "plan_guide";
const PLAN_GUIDE_MAX_TOKENS = 2048;

const recentCalls = new Map<string, number[]>();

function isRateLimited(
  key: string,
  now: number,
  maxCalls = RATE_LIMIT_MAX_CALLS,
): boolean {
  const calls = (recentCalls.get(key) ?? []).filter(
    (t) => now - t < RATE_LIMIT_WINDOW_MS,
  );
  calls.push(now);
  recentCalls.set(key, calls);
  return calls.length > maxCalls;
}

function lastUserText(messages: unknown[]): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i] as { role?: unknown; content?: unknown };
    if (m?.role === "user" && typeof m.content === "string") {
      return m.content.slice(0, ROUTE_CLASSIFY_MAX_INPUT_CHARS);
    }
  }
  return "";
}

async function getRealUserId(req: Request): Promise<string | null> {
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return null;
  const client = createClient(
    Deno.env.get("SUPABASE_URL")!,
    supabasePublishableKey((name) => Deno.env.get(name)),
    { global: { headers: { Authorization: authHeader } } },
  );
  const {
    data: { user },
  } = await client.auth.getUser();
  if (!user || user.is_anonymous) return null;
  return user.id;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "method_not_allowed" }, { status: 405 });
  }

  const userId = await getRealUserId(req);
  if (!userId) {
    return jsonResponse({ error: "unauthorized" }, { status: 401 });
  }

  const env = (name: string) => Deno.env.get(name);
  const claude = claudeAccess(env);
  if (!claude) {
    console.error("ai-guide: no Claude gateway or ANTHROPIC_API_KEY is set");
    return jsonResponse({ error: "not_configured" }, { status: 503 });
  }

  const raw = await req.text();
  if (raw.length > MAX_REQUEST_BYTES) {
    return jsonResponse({ error: "request_too_large" }, { status: 413 });
  }
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw);
  } catch {
    return jsonResponse({ error: "invalid_json" }, { status: 400 });
  }
  if (!Array.isArray(body.messages)) {
    return jsonResponse({ error: "messages_required" }, { status: 400 });
  }

  const isClassify = body.mode === ROUTE_CLASSIFY_MODE;
  const rateKey = isClassify ? `${userId}:${ROUTE_CLASSIFY_MODE}` : userId;
  if (
    isRateLimited(
      rateKey,
      Date.now(),
      isClassify ? ROUTE_CLASSIFY_MAX_CALLS : RATE_LIMIT_MAX_CALLS,
    )
  ) {
    return jsonResponse({ error: "rate_limited" }, { status: 429 });
  }

  let upstreamBody: Record<string, unknown> | null;
  if (isClassify) {
    const text = lastUserText(body.messages);
    upstreamBody = buildClaudeRequest({
      model: ROUTE_CLASSIFY_MODEL,
      maxTokens: ROUTE_CLASSIFY_MAX_TOKENS,
      messages: [
        { role: "system", content: ROUTE_CLASSIFY_PROMPT },
        { role: "user", content: text },
      ],
      // One word, and the browser waits 1.5 s at most.
      thinking: false,
    });
  } else if (body.mode === PLAN_GUIDE_MODE) {
    upstreamBody = buildClaudeRequest({
      model: guideModel(env),
      maxTokens: PLAN_GUIDE_MAX_TOKENS,
      messages: body.messages,
    });
  } else {
    upstreamBody = buildClaudeRequest({
      model: guideModel(env),
      maxTokens: MAX_OUTPUT_TOKENS,
      messages: body.messages,
      tools: body.tools,
      toolChoice: body.tool_choice,
    });
  }
  if (!upstreamBody) {
    return jsonResponse({ error: "messages_required" }, { status: 400 });
  }

  try {
    const upstream = await fetch(`${claude.url}/v1/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": claude.key,
        "anthropic-version": ANTHROPIC_VERSION,
      },
      body: JSON.stringify(upstreamBody),
    });
    const answer = await upstream.json().catch(() => null);
    if (upstream.ok && answer) return jsonResponse(toOpenAiCompletion(answer));
    // Never log or echo the provider's message: it can quote the request.
    console.error(
      `ai-guide upstream ${upstream.status}: ${answer?.error?.type ?? "unreadable answer"}`,
    );
    return jsonResponse(
      { error: "upstream_error", status: upstream.status },
      { status: 502 },
    );
  } catch {
    console.error("ai-guide upstream unreachable");
    return jsonResponse({ error: "upstream_error" }, { status: 502 });
  }
});
