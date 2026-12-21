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
  deleted: {} as Record<string, unknown[]>,
  /** Tables whose next insert the database refuses. */
  failing: new Set<string>(),
  hits: [] as unknown[],
};

const fakeSupabase = () => {
  const from = (table: string) => {
    const stored = db.rows[table] ?? null;
    const result: { data: unknown; error: { message: string } | null } = {
      // PostgREST never returns more than this many rows at once.
      data: Array.isArray(stored) ? stored.slice(0, 1000) : stored,
      error: null,
    };
    let deleting = false;
    const write = (value: unknown) => {
      if (db.failing.delete(table)) {
        result.error = { message: "connection lost" };
        return chain;
      }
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
    for (const method of ["select", "eq", "gte", "lte", "order"])
      chain[method] = () => chain;
    chain.update = () => chain;
    chain.delete = () => {
      deleting = true;
      return chain;
    };
    chain.in = (_column: string, values: unknown[]) => {
      if (deleting) (db.deleted[table] ??= []).push(...values);
      return chain;
    };
    chain.range = (from: number, to: number) => {
      if (Array.isArray(stored)) result.data = stored.slice(from, to + 1);
      return chain;
    };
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
  db.deleted = {};
  db.failing.clear();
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

describe("rag function bookkeeping", () => {
  it("indexes a document again after its passages could not be saved", async () => {
    // Arrange: the first sync loses the database after the document row.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ embeddings: [{ values: [1] }] })),
    );
    const sync = {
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
    };
    db.rows.rag_documents = { id: "doc-1" };
    db.failing.add("rag_chunks");
    const first = await call(sync);
    db.rows.rag_documents = {
      id: "doc-1",
      ...(db.inserted.rag_documents[0] as Row),
    };

    // Act
    const second = await call(sync);

    // Assert
    expect(first.status).toBe(500);
    expect(second.body).toMatchObject({ written: 1, skipped: 0 });
  });

  it("removes vanished documents past the first thousand", async () => {
    // Arrange
    db.rows.rag_documents = Array.from({ length: 1200 }, (_, i) => ({
      id: `doc-${i}`,
      external_id: `file-${i}`,
    }));
    const keep = Array.from({ length: 1100 }, (_, i) => `file-${i}`);

    // Act
    const result = await call({
      action: "finish_sync",
      source_id: "s1",
      keep_external_ids: keep,
    });

    // Assert
    expect(result.body.removed).toBe(100);
    expect(db.deleted.rag_documents).toHaveLength(100);
  });

  it("never sends a GitHub Enterprise login to github.com", async () => {
    // Arrange
    env.GITHUB_TOKEN_ENCRYPTION_KEY = "key";
    db.rows.github_connections = {
      encrypted_access_token: "cipher",
      enterprise_host: "github.acme.com",
    };
    db.hits = "enterprise-token" as unknown as unknown[];
    const sent: (string | undefined)[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { headers: Record<string, string> }) => {
        sent.push(init.headers.authorization);
        return new Response("no", { status: 404 });
      }),
    );

    // Act
    await call({ action: "github_files", repository: "acme/app" });

    // Assert
    expect(sent).toEqual([undefined]);
  });

  it("tells a caller which API keys are their own", async () => {
    db.rows.rag_api_keys = [
      { id: "k1", name: "Neo agents", created_by: "user-1" },
      { id: "k2", name: "Neo agents", created_by: "user-2" },
    ];

    const result = await call({ action: "list_keys", org_id: "org" });

    expect(result.body.keys).toEqual([
      { id: "k1", name: "Neo agents", mine: true },
      { id: "k2", name: "Neo agents", mine: false },
    ]);
  });

  it("refuses a private page address written with a final dot", async () => {
    const send = vi.fn(async () => new Response("secret"));
    vi.stubGlobal("fetch", send);

    const result = await call({
      action: "fetch_url",
      url: "http://localhost./admin",
    });

    expect(result.body.error).toBe("blocked_host");
    expect(send).not.toHaveBeenCalled();
  });
});
