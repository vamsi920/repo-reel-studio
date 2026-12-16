/**
 * OpenAI chat format <-> Claude Messages API, for the `ai-guide` function.
 * The browser (page-agent, the planner, the routing classifier) speaks the
 * OpenAI shape in both directions; Claude is an implementation detail of the
 * server. Pure and import-free, so vitest can load it outside Deno.
 */

export const ANTHROPIC_URL = "https://api.anthropic.com";
export const ANTHROPIC_VERSION = "2023-06-01";
export const DEFAULT_GUIDE_MODEL = "claude-haiku-5-5";
/** Claude counts its thinking as output, so leave room beside the answer. */
const THINKING_TOKENS = 4000;

type Json = Record<string, unknown>;
type Env = (name: string) => string | undefined;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Claude through the gateway when it is set up, else with our own key. */
export function claudeAccess(env: Env): { url: string; key: string } | null {
  const gateway = env("NEO_LLM_GATEWAY_URL");
  const token = env("NEO_LLM_GATEWAY_TOKEN");
  if (gateway && token) return { url: gateway.replace(/\/+$/, ""), key: token };
  const key = env("ANTHROPIC_API_KEY");
  return key ? { url: ANTHROPIC_URL, key } : null;
}

/** `AI_GUIDE_MODEL`, unless it still names another provider's model. */
export function guideModel(env: Env): string {
  const chosen = env("AI_GUIDE_MODEL")?.trim() ?? "";
  return chosen.startsWith("claude-") ? chosen : DEFAULT_GUIDE_MODEL;
}

/** Text of an OpenAI message: a string, or an array of content parts. */
function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) =>
      isObject(part) && typeof part.text === "string" ? part.text : "",
    )
    .filter(Boolean)
    .join("\n");
}

function parseArguments(raw: unknown): Json {
  if (typeof raw !== "string") return isObject(raw) ? raw : {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return isObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** Claude refuses empty text blocks, so an empty text adds none. */
function textBlocks(content: unknown): Json[] {
  const text = textOf(content);
  return text.trim() ? [{ type: "text", text }] : [];
}

function toBlocks(message: Json): Json[] {
  if (message.role === "tool") {
    return [
      {
        type: "tool_result",
        tool_use_id: message.tool_call_id,
        content: textOf(message.content),
      },
    ];
  }
  const blocks = textBlocks(message.content);
  if (message.role !== "assistant" || !Array.isArray(message.tool_calls)) {
    return blocks;
  }
  for (const call of message.tool_calls) {
    if (isObject(call) && isObject(call.function)) {
      blocks.push({
        type: "tool_use",
        id: call.id,
        name: call.function.name,
        input: parseArguments(call.function.arguments),
      });
    }
  }
  return blocks;
}

export interface ClaudeMessage {
  role: "user" | "assistant";
  content: Json[];
}

export function toClaudeMessages(messages: unknown[]): {
  system: string;
  messages: ClaudeMessage[];
} {
  const system: string[] = [];
  const out: ClaudeMessage[] = [];
  for (const message of messages.filter(isObject)) {
    if (message.role === "system" || message.role === "developer") {
      system.push(textOf(message.content));
      continue;
    }
    const content = toBlocks(message);
    if (content.length === 0) continue;
    const role = message.role === "assistant" ? "assistant" : "user";
    // Results of one assistant turn must come back in a single user message.
    const last = out.at(-1);
    if (last?.role === role) last.content.push(...content);
    else out.push({ role, content });
  }
  return { system: system.filter(Boolean).join("\n\n"), messages: out };
}

/**
 * page-agent describes its tools in the OpenAPI 3.0 dialect, where an
 * exclusive bound is a boolean beside `minimum`/`maximum`. Claude validates
 * JSON Schema 2020-12 and refuses that.
 */
function toJsonSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(toJsonSchema);
  if (!isObject(schema)) return schema;
  const out: Json = {};
  for (const [key, value] of Object.entries(schema)) {
    out[key] = toJsonSchema(value);
  }
  for (const [exclusive, bound] of [
    ["exclusiveMinimum", "minimum"],
    ["exclusiveMaximum", "maximum"],
  ]) {
    if (out[exclusive] === true) {
      out[exclusive] = out[bound];
      delete out[bound];
    } else if (out[exclusive] === false) {
      delete out[exclusive];
    }
  }
  return out;
}

export function toClaudeTools(tools: unknown): Json[] {
  if (!Array.isArray(tools)) return [];
  return tools.flatMap((tool) => {
    const fn = isObject(tool) ? tool.function : null;
    if (!isObject(fn) || typeof fn.name !== "string") return [];
    return [
      {
        name: fn.name,
        ...(typeof fn.description === "string"
          ? { description: fn.description }
          : {}),
        input_schema: toJsonSchema(fn.parameters ?? { type: "object" }),
      },
    ];
  });
}

export function toClaudeToolChoice(choice: unknown): Json {
  // page-agent reads only the first call of an answer.
  const single = { disable_parallel_tool_use: true };
  if (choice === "none") return { type: "none" };
  if (choice === "auto") return { type: "auto", ...single };
  if (isObject(choice) && isObject(choice.function)) {
    return { type: "tool", name: choice.function.name, ...single };
  }
  return { type: "any", ...single };
}

/** The bigger current models answer 400 to a forced tool call. */
const acceptsForcedTools = (model: string) => model.startsWith("claude-haiku-");

export interface ClaudeRequestOptions {
  model: string;
  /** Cap on the answer itself; room for thinking is added when it can run. */
  maxTokens: number;
  messages: unknown[];
  tools?: unknown;
  toolChoice?: unknown;
  thinking?: boolean;
}

/**
 * Body for `POST /v1/messages`, or null when nothing is left to answer. No
 * temperature: the current Claude models refuse a request that sets it.
 */
export function buildClaudeRequest(options: ClaudeRequestOptions): Json | null {
  const { model, thinking = true } = options;
  const { system, messages } = toClaudeMessages(options.messages);
  if (messages.length === 0) return null;

  const tools = toClaudeTools(options.tools);
  let toolChoice = toClaudeToolChoice(options.toolChoice);
  let instructions = system;
  let forced =
    tools.length > 0 &&
    (toolChoice.type === "any" || toolChoice.type === "tool");
  if (forced && !acceptsForcedTools(model)) {
    const which =
      toolChoice.type === "tool" ? `the ${toolChoice.name} tool` : "one tool";
    instructions = `${system}\n\nAlways answer by calling ${which}, never with text alone.`;
    toolChoice = toClaudeToolChoice("auto");
    forced = false;
  }
  // A forced tool call skips thinking by itself.
  const canThink = thinking && !forced;
  return {
    model,
    max_tokens: options.maxTokens + (canThink ? THINKING_TOKENS : 0),
    output_config: { effort: "low" },
    ...(thinking ? {} : { thinking: { type: "disabled" } }),
    ...(instructions ? { system: instructions } : {}),
    messages,
    ...(tools.length ? { tools, tool_choice: toolChoice } : {}),
  };
}

const FINISH_REASONS: Record<string, string> = {
  tool_use: "tool_calls",
  max_tokens: "length",
  model_context_window_exceeded: "length",
  refusal: "content_filter",
};

/** A Claude answer in the shape of an OpenAI chat completion. */
export function toOpenAiCompletion(answer: Json): Json {
  const blocks = (Array.isArray(answer.content) ? answer.content : []).filter(
    isObject,
  );
  const text = blocks
    .filter((block) => block.type === "text")
    .map((block) => block.text ?? "")
    .join("");
  const toolCalls = blocks
    .filter((block) => block.type === "tool_use")
    .map((block) => ({
      id: block.id,
      type: "function",
      function: {
        name: block.name,
        arguments: JSON.stringify(block.input ?? {}),
      },
    }));
  const usage = isObject(answer.usage) ? answer.usage : {};
  const count = (name: string) => Number(usage[name]) || 0;
  const cached = count("cache_read_input_tokens");
  const prompt =
    count("input_tokens") + cached + count("cache_creation_input_tokens");
  const completion = count("output_tokens");
  return {
    id: answer.id,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: answer.model,
    choices: [
      {
        index: 0,
        message: {
          role: "assistant",
          content: text || null,
          ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
        },
        finish_reason: FINISH_REASONS[String(answer.stop_reason)] ?? "stop",
      },
    ],
    usage: {
      prompt_tokens: prompt,
      completion_tokens: completion,
      total_tokens: prompt + completion,
      prompt_tokens_details: { cached_tokens: cached },
    },
  };
}
