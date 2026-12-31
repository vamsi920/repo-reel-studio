import { beforeEach, describe, expect, it, vi } from "vitest";
import { RagService } from "#/api/rag/rag-service.api";

const db = vi.hoisted(() => ({
  rows: {} as Record<string, unknown[]>,
  inserted: [] as Record<string, unknown>[],
}));

const auth = vi.hoisted(() => ({
  getSession: vi.fn(),
  refreshSession: vi.fn(),
}));

vi.mock("#/lib/data-platform/repositories/repository-identity", () => ({
  resolveOrgId: async () => "org-1",
}));

vi.mock("#/lib/data-platform/client", () => ({
  isSupabaseConfigured: true,
  supabase: {
    auth,
    rpc: async () => ({ data: [], error: null }),
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          order: async () => ({ data: db.rows[table] ?? [], error: null }),
        }),
      }),
      insert: (row: Record<string, unknown>) => {
        db.inserted.push(row);
        return {
          select: () => ({
            single: async () => ({ data: { id: "new", ...row }, error: null }),
          }),
        };
      },
    }),
  },
}));

// BF-231: one of these in a name reversed the text shown after it.
describe("names with direction overrides", () => {
  beforeEach(() => {
    db.rows = {};
    db.inserted = [];
  });

  it("are saved without them", async () => {
    await RagService.createCollection("‮Payments", "Run⁦books");
    await RagService.createSource("c", "o", "text", "‮Runbook‬", {});

    expect(db.inserted).toMatchObject([
      { name: "Payments", description: "Runbooks" },
      { name: "Runbook" },
    ]);
  });

  it("are shown without them when saved before this was cleaned", async () => {
    db.rows = {
      rag_collections: [{ id: "c", name: "Pay‮ments", description: "" }],
      rag_sources: [{ id: "s", name: "‮Runbook" }],
    };

    expect((await RagService.listCollections())[0].name).toBe("Payments");
    expect((await RagService.listSources("c"))[0].name).toBe("Runbook");
  });
});

describe("service calls after the laptop slept", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    auth.getSession.mockResolvedValue({
      data: { session: { access_token: "stale" } },
    });
    auth.refreshSession.mockResolvedValue({
      data: { session: { access_token: "fresh" } },
    });
  });

  it("refresh an expired token once instead of asking a signed-in user to sign in", async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const ok =
        (init.headers as Record<string, string>).authorization ===
        "Bearer fresh";
      return new Response(
        JSON.stringify(ok ? { results: [] } : { error: "unauthorized" }),
        { status: ok ? 200 : 401 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(RagService.search(["c"], "q")).resolves.toMatchObject({
      results: [],
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("still say sign in when the session is really gone", async () => {
    auth.refreshSession.mockResolvedValue({ data: { session: null } });
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: "unauthorized" }), {
            status: 401,
          }),
      ),
    );

    await expect(RagService.search(["c"], "q")).rejects.toMatchObject({
      code: "unauthorized",
    });
  });

  it("say the network failed, not sign in, when the renewal cannot reach the server", async () => {
    const { AuthRetryableFetchError } = await import("@supabase/supabase-js");
    auth.getSession.mockResolvedValue({
      data: { session: null },
      error: new AuthRetryableFetchError("Failed to fetch", 0),
    });
    auth.refreshSession.mockResolvedValue({
      data: { session: null },
      error: new AuthRetryableFetchError("Failed to fetch", 0),
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(RagService.search(["c"], "q")).rejects.toMatchObject({
      code: "network_error",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
