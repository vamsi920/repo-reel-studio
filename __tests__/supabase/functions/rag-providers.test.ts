import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * BF-22: the `rag` function must work without Gemini. It is a
 * Deno file with a `jsr:` import that Vite cannot resolve, so it is compiled
 * here, given a stubbed `Deno` and Supabase client, and driven
 * through its own HTTP handler; only the database and the network are fake.
 */
type Row = Record<string, unknown>;
const db = {
  rows: {} as Record<string, unknown>,
  inserted: {} as Record<string, unknown[]>,
  hits: [] as unknown[],
};

const fakeSupabase = () => {
  const from = (table: string) => {
    const result = { data: db.rows[table] ?? null, error: null };
    const write = (value: unknown) => {
      (db.inserted[table] ??= []).push(value);
      return chain;
    };
    const one = () =>
      Promise.resolve({
        ...result,
        data: Array.isArray(result.data) ? result.data[0] : result.data,
      });
    const chain: Record<string, unknown> = {
      insert: write,
      upsert: write,
      maybeSingle: one,
      single: one,
      then: (resolve: (value: unknown) => unknown) => resolve(result),
    };
    for (const method of ["select", "eq", "in", "gte", "lte", "order"])
      chain[method] = () => chain;
    chain.update = () => chain;
    chain.delete = () => chain;
    return chain;
  };
  return {
    createClient: () => ({
      from,
      rpc: () => Promise.resolve({ data: db.hits, error: null }),
      auth: {
        getUser: () => Promise.resolve({ data: { user: { id: "user-1" } } }),
      },
    }),
  };
};

const compile = (file: string) =>
  ts.transpileModule(
    readFileSync(join(process.cwd(), "supabase/functions", file), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText;
const compiled = compile("rag/index.ts");
const keysModule = {};
// eslint-disable-next-line no-new-func, @typescript-eslint/no-implied-eval
new Function("exports", compile("_shared/supabase-keys.ts"))(keysModule);
const env: Record<string, string> = {};
let handler: (req: Request) => Promise<Response>;

const call = async (body: Row) => {
  const response = await handler(
    new Request("https://x.supabase.co/functions/v1/rag", {
      method: "POST",
      headers: { Authorization: "Bearer session" },
      body: JSON.stringify(body),
    }),
  );
  return { status: response.status, body: await response.json() };
};

const hit = (n: number) => ({
  chunk_id: `c${n}`,
  document_id: `d${n}`,
  source_id: "s1",
  collection_id: "col",
  ordinal: 0,
  content: `Passage ${n}`,
  heading_path: "",
  tokens: 3,
  title: `Doc ${n}`,
  uri: null,
  source_kind: "text",
  source_name: "Notes",
  vector_rank: null,
  text_rank: n,
  vector_similarity: null,
  score: 0.1,
});

beforeEach(() => {
  Object.keys(env).forEach((key) => delete env[key]);
  Object.assign(env, {
    SUPABASE_URL: "https://x.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "service",
    SUPABASE_ANON_KEY: "anon",
    GEMINI_API_KEY: "gemini",
  });
  db.rows = {
    org_members: { role: "member" },
    rag_sources: { id: "s1", collection_id: "col", org_id: "org" },
    rag_collections: [{ id: "col", org_id: "org", name: "Docs" }],
  };
  db.inserted = {};
  db.hits = [hit(1), hit(2)];
  vi.stubGlobal("Deno", {
    env: { get: (name: string) => env[name] },
    serve: (fn: typeof handler) => {
      handler = fn;
    },
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  // eslint-disable-next-line no-new-func, @typescript-eslint/no-implied-eval
  new Function("require", "exports", compiled)(
    (id: string) =>
      id.includes("supabase-keys") ? keysModule : fakeSupabase(),
    {},
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const outOfCredit = () => new Response("credits depleted", { status: 402 });

describe("rag function without Gemini", () => {
  it("keeps a document searchable by keyword and retries its embeddings later", async () => {
    // Arrange
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => outOfCredit()),
    );
    db.rows.rag_documents = {
      id: "doc-1",
      version_hash: "old",
      chunk_count: 1,
    };

    // Act
    const result = await call({
      action: "ingest",
      source_id: "s1",
      documents: [
        {
          external_id: "a",
          title: "Runbook",
          version_hash: "h1",
          chunks: [{ content: "Roll back with heronctl." }],
        },
      ],
    });

    // Assert
    expect(result).toMatchObject({
      status: 200,
      body: { written: 1, chunks: 1, keyword_only: 1 },
    });
    expect(db.inserted.rag_chunks[0]).toEqual([
      expect.objectContaining({ embedding: null, embed_model: null }),
    ]);
    // A hash the app never sends, so the next sync does not skip it.
    expect((db.inserted.rag_documents[0] as Row).version_hash).not.toBe("h1");
  });

  it("writes answers with Claude when a Claude key is configured", async () => {
    // Arrange
    env.ANTHROPIC_API_KEY = "claude";
    const fetchMock = vi.fn(async (url: string) =>
      url.startsWith("https://api.anthropic.com/")
        ? Response.json({
            stop_reason: "end_turn",
            content: [
              { type: "thinking", thinking: "" },
              { type: "text", text: "Use heronctl [1]." },
            ],
          })
        : outOfCredit(),
    );
    vi.stubGlobal("fetch", fetchMock);

    // Act
    const result = await call({
      action: "answer",
      collection_id: "col",
      query: "How do we roll back?",
      rerank: false,
    });

    // Assert
    expect(result.body).toMatchObject({
      answer: "Use heronctl [1].",
      generated: true,
      cited: [1],
    });
    const [, init] = fetchMock.mock.calls.find(([url]) =>
      url.startsWith("https://api.anthropic.com/"),
    ) as unknown as [string, RequestInit];
    const sent = JSON.parse(String(init.body));
    expect(sent.model).toMatch(/^claude-/);
    // Claude 5.5 models refuse a request that sets a temperature.
    expect(sent).not.toHaveProperty("temperature");
  });

  it("uses the Claude gateway, with its token, when one is configured", async () => {
    // Arrange
    env.NEO_LLM_GATEWAY_URL = "https://gateway.example/llm/anthropic/";
    env.NEO_LLM_GATEWAY_TOKEN = "gateway-token";
    const fetchMock = vi.fn(async () =>
      Response.json({ content: [{ type: "text", text: "Yes [1]." }] }),
    );
    vi.stubGlobal("fetch", fetchMock);

    // Act
    await call({
      action: "answer",
      collection_id: "col",
      query: "Is it up?",
      rerank: false,
    });

    // Assert
    expect(fetchMock).toHaveBeenCalledWith(
      "https://gateway.example/llm/anthropic/v1/messages",
      expect.objectContaining({
        headers: expect.objectContaining({ "x-api-key": "gateway-token" }),
      }),
    );
  });

  it("returns the passages when no model can write the answer", async () => {
    // Arrange
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => outOfCredit()),
    );

    // Act
    const result = await call({
      action: "answer",
      collection_id: "col",
      query: "How do we roll back?",
    });

    // Assert
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ generated: false, found: true });
    expect(result.body.sources).toHaveLength(2);
  });
});
