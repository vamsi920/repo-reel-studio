#!/usr/bin/env node
/**
 * Loads the current Claude models as LLM profiles on a Neo backend, so the
 * model picker, Auto and Neo Bots can use any of them.
 *
 *   node scripts/load-claude-models.mjs [--activate claude-sonnet-5-5]
 *
 * Environment:
 *   NEO_BACKEND_URL          default http://localhost:8000
 *   SESSION_API_KEY          the backend's session key
 *   NEO_LLM_GATEWAY_TOKEN    + NEO_LLM_GATEWAY_URL: go through the gateway
 *   ANTHROPIC_API_KEY        used directly when no gateway token is set
 *
 * A shared or public backend must use the gateway: an agent server returns
 * saved keys to anyone holding its session key. A direct key is refused for
 * any backend that is not on this machine. Running it again updates the same
 * profiles; other profiles are left alone.
 */
import { pathToFileURL } from "node:url";

export const CLAUDE_MODELS = [
  "claude-opus-5-5",
  "claude-sonnet-5-5",
  "claude-haiku-5-5",
  "claude-fable-5-2",
];
export const DEFAULT_GATEWAY_URL = "https://neo-deepwiki.fly.dev/llm/anthropic";

const LOOPBACK = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/;

/** The profile body for one model; throws when the key would be exposed. */
export function profileFor(model, env) {
  const backend = env.NEO_BACKEND_URL || "http://localhost:8000";
  const llm = { model: `anthropic/${model}`, reasoning_effort: "medium" };
  if (env.NEO_LLM_GATEWAY_TOKEN) {
    return {
      ...llm,
      api_key: env.NEO_LLM_GATEWAY_TOKEN,
      base_url: env.NEO_LLM_GATEWAY_URL || DEFAULT_GATEWAY_URL,
    };
  }
  if (!env.ANTHROPIC_API_KEY) {
    throw new Error("Set NEO_LLM_GATEWAY_TOKEN or ANTHROPIC_API_KEY.");
  }
  if (!LOOPBACK.test(backend)) {
    throw new Error(
      `${backend} is not on this machine: use NEO_LLM_GATEWAY_TOKEN, not the Anthropic key.`,
    );
  }
  return { ...llm, api_key: env.ANTHROPIC_API_KEY };
}

export async function loadClaudeModels({ env, activate, fetchImpl = fetch }) {
  const backend = (env.NEO_BACKEND_URL || "http://localhost:8000").replace(
    /\/+$/,
    "",
  );
  const call = async (method, path, body) => {
    const res = await fetchImpl(backend + path, {
      method,
      headers: {
        "X-Session-API-Key": env.SESSION_API_KEY ?? "",
        "Content-Type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    // Never echo the response: a validation error can repeat the request.
    if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status}`);
    return res.json();
  };
  for (const model of CLAUDE_MODELS) {
    await call("POST", `/api/profiles/${model}`, {
      include_secrets: true,
      llm: profileFor(model, env),
    });
  }
  if (activate) await call("POST", `/api/profiles/${activate}/activate`);
  const { profiles, active_profile: active } = await call(
    "GET",
    "/api/profiles",
  );
  return { profiles: profiles.map((p) => `${p.name} (${p.model})`), active };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const at = process.argv.indexOf("--activate");
  loadClaudeModels({
    env: process.env,
    activate: at > 0 ? process.argv[at + 1] : undefined,
  })
    .then((result) => console.log(JSON.stringify(result, null, 2)))
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
