import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * F40: the `ai-guide` function must work without Gemini while the browser
 * keeps speaking the OpenAI chat format. The Deno files are compiled here and
 * driven through the function's own HTTP handler; only the Supabase client
 * and the network are fake.
 */
type Json = Record<string, unknown>;

const FUNCTIONS = join(process.cwd(), "supabase/functions");
const env: Record<string, string> = {};
let handler: (req: Request) => Promise<Response>;
let user: { id: string; is_anonymous?: boolean } | null;
let userCount = 0;

const load = (file: string): Json => {
  const { outputText } = ts.transpileModule(
    readFileSync(join(FUNCTIONS, file), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  );
  const exports: Json = {};
  const require = (id: string) => {
    if (id.startsWith("jsr:")) {
      return {
        createClient: () => ({
          auth: { getUser: () => Promise.resolve({ data: { user } }) },
        }),
      };
    }
    return load(id.startsWith("../") ? id.slice(3) : `ai-guide/${id.slice(2)}`);
  };

  new Function("require", "exports", outputText)(require, exports);
  return exports;
};

const post = (body: unknown) =>
  handler(
    new Request("https://x.supabase.co/functions/v1/ai-guide", {
      method: "POST",
      headers: { Authorization: "Bearer session" },
      body: JSON.stringify(body),
    }),
  );

const claudeAnswers = (answer: Json) => {
  const fetchMock = vi.fn(
    async (_url: string, _init: RequestInit) =>
      new Response(
        JSON.stringify({ id: "msg_1", model: "claude-haiku-5-5", ...answer }),
      ),
  );
  vi.stubGlobal("fetch", fetchMock);
  return {
    fetchMock,
    sent: () => JSON.parse(String(fetchMock.mock.calls[0][1].body)) as Json,
    target: () => ({
      url: fetchMock.mock.calls[0][0],
      headers: fetchMock.mock.calls[0][1].headers as Record<string, string>,
    }),
  };
};

const text = (value: string) => ({
  content: [
    { type: "thinking", thinking: "", signature: "s" },
    { type: "text", text: value },
  ],
  stop_reason: "end_turn",
  usage: { input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 3 },
});

const TOOL = {
  type: "function",
  function: {
    name: "AgentOutput",
    description: "Next step",
    parameters: {
      type: "object",
      properties: {
        index: { type: "integer", minimum: 0, exclusiveMinimum: true },
      },
    },
  },
};
const ASK = [
  { role: "system", content: "You are a guide." },
  { role: "user", content: "How do I add a bot?" },
];

beforeEach(() => {
  Object.keys(env).forEach((key) => delete env[key]);
  Object.assign(env, {
    SUPABASE_URL: "https://x.supabase.co",
    SUPABASE_ANON_KEY: "anon",
    ANTHROPIC_API_KEY: "claude-key",
  });
  userCount += 1;
  user = { id: `user-${userCount}` };
  vi.stubGlobal("Deno", {
    env: { get: (name: string) => env[name] },
    serve: (fn: typeof handler) => {
      handler = fn;
    },
  });
  load("ai-guide/index.ts");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ai-guide function on Claude", () => {
  it("translates a tool-calling turn both ways", async () => {
    const claude = claudeAnswers({
      content: [
        {
          type: "tool_use",
          id: "t2",
          name: "AgentOutput",
          input: { index: 4 },
        },
      ],
      stop_reason: "tool_use",
      usage: { input_tokens: 10, output_tokens: 3 },
    });

    const response = await post({
      model: "gpt-expensive",
      max_tokens: 99_999,
      messages: [
        ...ASK,
        {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: "t1",
              type: "function",
              function: { name: "AgentOutput", arguments: '{"index":1}' },
            },
          ],
        },
        { role: "tool", tool_call_id: "t1", content: "clicked" },
        { role: "user", content: "What next?" },
      ],
      tools: [TOOL],
      tool_choice: "required",
    });

    expect(claude.target().url).toBe("https://api.anthropic.com/v1/messages");
    expect(claude.target().headers["x-api-key"]).toBe("claude-key");
    expect(claude.sent()).toEqual({
      model: "claude-haiku-5-5",
      max_tokens: 2048,
      output_config: { effort: "low" },
      system: "You are a guide.",
      messages: [
        {
          role: "user",
          content: [{ type: "text", text: "How do I add a bot?" }],
        },
        {
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: "t1",
              name: "AgentOutput",
              input: { index: 1 },
            },
          ],
        },
        {
          role: "user",
          content: [
            { type: "tool_result", tool_use_id: "t1", content: "clicked" },
            { type: "text", text: "What next?" },
          ],
        },
      ],
      tools: [
        {
          name: "AgentOutput",
          description: "Next step",
          input_schema: {
            type: "object",
            properties: { index: { type: "integer", exclusiveMinimum: 0 } },
          },
        },
      ],
      tool_choice: { type: "any", disable_parallel_tool_use: true },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect((await response.json()).choices[0]).toEqual({
      index: 0,
      message: {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "t2",
            type: "function",
            function: { name: "AgentOutput", arguments: '{"index":4}' },
          },
        ],
      },
      finish_reason: "tool_calls",
    });
  });

  it("answers plan_guide with the JSON text and counts its tokens", async () => {
    const claude = claudeAnswers(text('{"steps":[]}'));

    const response = await post({ mode: "plan_guide", messages: ASK });

    const body = await response.json();
    expect(body.choices[0].message.content).toBe('{"steps":[]}');
    expect(body.choices[0].finish_reason).toBe("stop");
    expect(body.usage).toMatchObject({
      prompt_tokens: 15,
      completion_tokens: 3,
      total_tokens: 18,
    });
    expect(claude.sent()).not.toHaveProperty("tools");
  });

  it("classifies only the last user message with its own prompt and a tiny cap", async () => {
    env.AI_GUIDE_MODEL = "claude-opus-5-5";
    const claude = claudeAnswers(text("HEAVY"));

    const response = await post({
      mode: "route_classify",
      messages: [...ASK, { role: "user", content: "x".repeat(5000) }],
    });

    expect((await response.json()).choices[0].message.content).toBe("HEAVY");
    const sent = claude.sent();
    expect(sent).toMatchObject({
      model: "claude-haiku-5-5",
      max_tokens: 16,
      thinking: { type: "disabled" },
      messages: [
        { role: "user", content: [{ type: "text", text: "x".repeat(4000) }] },
      ],
    });
    expect(sent.system).toContain("Reply with exactly one word");
    expect(sent.system).not.toContain("You are a guide.");
  });

  it("prefers the gateway and ignores a leftover Gemini model", async () => {
    env.NEO_LLM_GATEWAY_URL = "https://gateway.example/";
    env.NEO_LLM_GATEWAY_TOKEN = "gateway-token";
    env.AI_GUIDE_MODEL = "gemini-2.5-flash";
    const claude = claudeAnswers(text("{}"));

    await post({ mode: "plan_guide", messages: ASK });

    expect(claude.target().url).toBe("https://gateway.example/v1/messages");
    expect(claude.target().headers["x-api-key"]).toBe("gateway-token");
    expect(claude.sent().model).toBe("claude-haiku-5-5");
  });

  it("asks for the tool in words on a model that refuses a forced call", async () => {
    env.AI_GUIDE_MODEL = "claude-sonnet-5-5";
    const claude = claudeAnswers(text("ok"));

    await post({ messages: ASK, tools: [TOOL], tool_choice: "required" });

    const sent = claude.sent();
    expect(sent.model).toBe("claude-sonnet-5-5");
    expect(sent.tool_choice).toMatchObject({ type: "auto" });
    expect(sent.system).toContain("Always answer by calling one tool");
  });

  it.each([
    ["max_tokens", "length"],
    ["refusal", "content_filter"],
  ])("reports a %s stop as %s", async (stopReason, finishReason) => {
    claudeAnswers({ content: [], stop_reason: stopReason });

    const response = await post({ messages: ASK, tools: [TOOL] });

    expect((await response.json()).choices[0].finish_reason).toBe(finishReason);
  });

  it("answers 503 without Claude credentials, even with a Gemini key", async () => {
    delete env.ANTHROPIC_API_KEY;
    env.GEMINI_API_KEY = "gemini";
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { fetchMock } = claudeAnswers(text("x"));

    expect((await post({ messages: ASK })).status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses signed-out and anonymous callers", async () => {
    const { fetchMock } = claudeAnswers(text("x"));

    user = null;
    expect((await post({ messages: ASK })).status).toBe(401);
    user = { id: "anon", is_anonymous: true };
    expect((await post({ messages: ASK })).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [
      "an error answer",
      async () =>
        new Response(
          JSON.stringify({
            error: {
              type: "invalid_request_error",
              message: "bad prompt: How do I add a bot? claude-key",
            },
          }),
          { status: 400 },
        ),
    ],
    [
      "a network failure",
      async () => {
        throw new Error("failed: claude-key How do I add a bot?");
      },
    ],
  ])("answers 502 on %s without logging the prompt or key", async (_, fail) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(fail));

    const response = await post({ messages: ASK });

    expect(response.status).toBe(502);
    const seen = JSON.stringify(log.mock.calls) + (await response.text());
    expect(seen).not.toContain("add a bot");
    expect(seen).not.toContain("claude-key");
  });

  it("limits a runaway caller, with a separate bucket for routing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(text("LIGHT")))),
    );
    const classify = { mode: "route_classify", messages: ASK };

    const statuses: number[] = [];
    for (let i = 0; i < 31; i += 1) {
      statuses.push((await post(classify)).status);
    }

    expect(statuses.filter((status) => status === 200)).toHaveLength(30);
    expect(statuses.at(-1)).toBe(429);
    expect((await post({ mode: "plan_guide", messages: ASK })).status).toBe(
      200,
    );
  });
});
