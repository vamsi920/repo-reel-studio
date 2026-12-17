import { beforeEach, describe, expect, it, vi } from "vitest";
import { RagService } from "#/api/rag/rag-service.api";

const db = vi.hoisted(() => ({
  rows: {} as Record<string, unknown[]>,
  inserted: [] as Record<string, unknown>[],
}));

vi.mock("#/lib/data-platform/repositories/repository-identity", () => ({
  resolveOrgId: async () => "org-1",
}));

vi.mock("#/lib/data-platform/client", () => ({
  isSupabaseConfigured: true,
  supabase: {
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
