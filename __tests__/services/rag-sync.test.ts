// @spec RAG-003 — ingest: build documents, batch, prune on full re-sync
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  IngestDocumentPayload,
  RagSource,
} from "#/api/rag/rag-service.api";
import { RagServiceError } from "#/api/rag/rag-service.api";
import {
  resetWorkspaceMemoryStorage,
  writeRecords,
} from "#/api/workspace-memory/workspace-memory-store.api";
import {
  addAndSyncSource,
  batchDocuments,
  buildSource,
  inputFromSource,
  sourceConfigFor,
  syncLiveness,
  syncSource,
  SYNC_HEARTBEAT_MS,
} from "#/services/rag-sync";
import { versionHash } from "#/lib/rag/text";

const ragService = vi.hoisted(() => ({
  createSource: vi.fn(),
  markSourceSyncing: vi.fn(),
  heartbeatSource: vi.fn(),
  ingest: vi.fn(),
  finishSync: vi.fn(),
  fetchUrl: vi.fn(),
  githubFiles: vi.fn(),
  deleteSource: vi.fn(),
}));

vi.mock("#/api/rag/rag-service.api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  RagService: ragService,
}));

const SOURCE: RagSource = {
  id: "src-1",
  collection_id: "col-1",
  org_id: "org-1",
  kind: "github",
  name: "acme/api",
  config: { repository: "acme/api" },
  status: "ready",
  error: null,
  document_count: 0,
  chunk_count: 0,
  last_synced_at: null,
  created_at: "2026-11-25T00:00:00Z",
};

function doc(id: string, chunks: number): IngestDocumentPayload {
  return {
    external_id: id,
    title: id,
    version_hash: id,
    chunks: Array.from({ length: chunks }, (_, i) => ({
      content: `c${i}`,
      heading_path: "",
      tokens: 1,
    })),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  resetWorkspaceMemoryStorage();
  ragService.ingest.mockResolvedValue({ written: 1, skipped: 0, chunks: 1 });
  ragService.finishSync.mockResolvedValue({
    removed: 1,
    documents: 2,
    chunks: 9,
  });
});

describe("buildSource", () => {
  it("indexes a repository file by file with links, and redacts secrets before upload", async () => {
    ragService.githubFiles.mockResolvedValue({
      repository: "acme/api",
      ref: null,
      skipped: 0,
      private_access: false,
      files: [
        {
          path: "README.md",
          sha: "s1",
          content: "# API\n\nSet token=sk-abcdefghijklmnopqrstu to call it.",
        },
        {
          path: "src/app.ts",
          sha: "s2",
          content:
            "export function start() {\n  return 'listening on 3000';\n}\n",
        },
      ],
    });

    const built = await buildSource({ kind: "github", repository: "acme/api" });

    expect(built.complete).toBe(true);
    expect(built.documents.map((d) => d.uri)).toEqual([
      "https://github.com/acme/api/blob/HEAD/README.md",
      "https://github.com/acme/api/blob/HEAD/src/app.ts",
    ]);
    expect(JSON.stringify(built.documents)).not.toContain("sk-abcdef");
    expect(built.redacted).toBe(1);
    expect(built.documents[1].chunks[0].heading_path).toMatch(
      /^src\/app\.ts:1-/,
    );
  });

  describe("secrets", () => {
    // Made-up key, joined so secret scanners stay quiet.
    const BEGIN = ["-----BEGIN", "PRIVATE", "KEY-----"].join(" ");
    const END = ["-----END", "PRIVATE", "KEY-----"].join(" ");
    const KEY = [
      BEGIN,
      ...Array.from(
        { length: 50 },
        (_, i) =>
          `MIIFAKE${String(i).padStart(3, "0")}${"fakeFAKE12".repeat(5)}`,
      ),
      END,
    ].join("\n");

    it("removes a pasted private key that is longer than one passage", async () => {
      const built = await buildSource({
        kind: "text",
        title: "Runbook",
        text: `# Deploy\n\nUse this key.\n\n${KEY}\n\nThen deploy.`,
      });

      const sent = JSON.stringify(built.documents);
      expect(sent).not.toMatch(/FAKE|PRIVATE KEY/);
      expect(sent).toContain("Then deploy.");
      expect(built.redacted).toBe(1);
    });

    it("keeps line numbers of code after a removed key", async () => {
      const content = `const key = \`${KEY}\`;\n\nexport function start() {\n${"  work();\n".repeat(400)}}\n`;
      ragService.githubFiles.mockResolvedValue({
        repository: "acme/api",
        files: [{ path: "src/key.ts", sha: "s1", content }],
      });

      const built = await buildSource({
        kind: "github",
        repository: "acme/api",
      });

      const line = content.split("\n").indexOf("export function start() {") + 1;
      const start = built.documents[0].chunks.find((c) =>
        c.content.startsWith("export function start"),
      );
      expect(start?.heading_path).toMatch(new RegExp(`^src/key\\.ts:${line}-`));
      expect(JSON.stringify(built.documents)).not.toContain("FAKE");
    });

    it("keeps secrets out of titles, headings, links and the saved source", async () => {
      const secret = "hunter2hunter2";
      const input = {
        kind: "text" as const,
        title: `password: ${secret}`,
        text: `# Token: ${secret}\n\nBody text.`,
      };
      ragService.fetchUrl.mockResolvedValue({
        url: `https://example.com/a?token=${secret}`,
        title: "",
        mime: "text/html",
        text: "Page text.",
      });

      const pasted = await buildSource(input);
      const page = await buildSource({
        kind: "url",
        url: "https://example.com/a",
      });

      expect(
        JSON.stringify([pasted, page, sourceConfigFor(input)]),
      ).not.toContain(secret);
      expect(pasted.redacted).toBe(1);
    });

    it("re-indexes documents an older redaction already stored", async () => {
      const text = "Nothing secret here.";
      const built = await buildSource({ kind: "text", title: "A", text });

      expect(built.documents[0].version_hash).not.toBe(
        versionHash(`3:${text}`),
      );
    });
  });

  it("turns active workspace memory into one document per record", async () => {
    writeRecords("ws-1", [
      {
        id: "r1",
        workspaceId: "ws-1",
        kind: "decision",
        subject: "money",
        statement: "Prices are integer cents.",
        tags: [],
        provenance: {
          source: "user-decision",
          sourceId: "x",
          observedAt: "2026-11-24T00:00:00Z",
        },
        status: "active",
        confidence: 0.9,
        createdAt: "2026-11-24T00:00:00Z",
        supersededAt: null,
        supersededById: null,
        conflictsWith: [],
        pinned: false,
        tokenCost: 5,
      },
      {
        id: "r2",
        workspaceId: "ws-1",
        kind: "decision",
        subject: "money",
        statement: "Prices are floats.",
        tags: [],
        provenance: {
          source: "user-decision",
          sourceId: "x",
          observedAt: "2026-11-01T00:00:00Z",
        },
        status: "superseded",
        confidence: 0.9,
        createdAt: "2026-11-01T00:00:00Z",
        supersededAt: "2026-11-24T00:00:00Z",
        supersededById: "r1",
        conflictsWith: [],
        pinned: false,
        tokenCost: 5,
      },
    ] as never);

    const built = await buildSource({
      kind: "memory",
      workspaceId: "ws-1",
      label: "shop",
    });

    expect(built.documents.map((d) => d.external_id)).toEqual(["r1"]);
    expect(built.documents[0].chunks[0].content).toContain(
      "Prices are integer cents.",
    );
  });
});

describe("syncSource", () => {
  it("sends batches of at most 200 chunks and prunes documents missing from a complete listing", async () => {
    expect(
      batchDocuments([doc("a", 150), doc("b", 100), doc("c", 10)]).map((b) =>
        b.map((d) => d.external_id),
      ),
    ).toEqual([["a"], ["b", "c"]]);
    ragService.githubFiles.mockResolvedValue({
      repository: "acme/api",
      ref: null,
      skipped: 0,
      private_access: false,
      files: [
        {
          path: "a.md",
          sha: "1",
          content: "# A\n\nAlpha section with enough words.",
        },
      ],
    });

    const result = await syncSource(SOURCE, {
      kind: "github",
      repository: "acme/api",
    });

    expect(ragService.ingest).toHaveBeenCalledTimes(1);
    expect(ragService.finishSync).toHaveBeenCalledWith("src-1", ["a.md"]);
    expect(result).toMatchObject({ documents: 2, chunks: 9, removed: 1 });
  });

  it("reports how many documents were saved for keyword search only", async () => {
    ragService.ingest.mockResolvedValue({
      written: 1,
      skipped: 0,
      chunks: 1,
      keyword_only: 1,
    });

    const result = await syncSource(SOURCE, {
      kind: "text",
      title: "Wifi",
      text: "Wifi: quokka9",
    });

    expect(result.keywordOnly).toBe(1);
  });

  it("records the failure on the source when indexing fails", async () => {
    ragService.githubFiles.mockRejectedValue(new Error("repository_not_found"));

    await expect(
      syncSource(SOURCE, { kind: "github", repository: "acme/api" }),
    ).rejects.toThrow("repository_not_found");
    expect(ragService.finishSync).toHaveBeenCalledWith(
      "src-1",
      null,
      "repository_not_found",
    );
  });

  it("drops the old passages of a document that is empty now", async () => {
    ragService.githubFiles.mockResolvedValue({
      repository: "acme/api",
      ref: null,
      truncated: false,
      files: [
        {
          path: "a.md",
          content: "# A\n\nThis page still has its text.",
          sha: "1",
        },
        { path: "b.md", content: "", sha: "2" },
      ],
    });

    await syncSource(SOURCE, { kind: "github", repository: "acme/api" });

    expect(ragService.finishSync).toHaveBeenCalledWith("src-1", ["a.md"]);
  });
});

describe("addAndSyncSource", () => {
  const TOKEN = `ghp_${"a1B2".repeat(9)}`;
  const PASTED = {
    kind: "text" as const,
    title: "Runbook",
    text: `# Deploy\n\nUse ${TOKEN} to deploy.`,
  };

  it("saves pasted text without its secrets, and a re-sync of it changes nothing", async () => {
    ragService.createSource.mockImplementation(
      async (_c, _o, kind, name, config) => ({ ...SOURCE, kind, name, config }),
    );

    const { source, result } = await addAndSyncSource("col-1", "org-1", PASTED);
    await syncSource(source, inputFromSource(source)!);

    expect(JSON.stringify(ragService.createSource.mock.calls)).not.toContain(
      TOKEN,
    );
    expect(result.redacted).toBe(1);
    const hashes = ragService.ingest.mock.calls.map(
      ([, documents]) => documents[0].version_hash,
    );
    expect(hashes[1]).toBe(hashes[0]);
  });

  it.each([
    "http://169.254.169.254/latest",
    "http://localhost:8000",
    "http://2130706433/",
    "http://[::1]/",
    "https://wiki.internal/page",
  ])("refuses %s before a source row exists", async (url) => {
    await expect(
      addAndSyncSource("col-1", "org-1", { kind: "url", url }),
    ).rejects.toMatchObject({ code: "blocked_host" });

    expect(ragService.createSource).not.toHaveBeenCalled();
  });

  it("removes the row of a page the server refused as private", async () => {
    ragService.createSource.mockResolvedValue({ ...SOURCE, kind: "url" });
    ragService.deleteSource.mockResolvedValue(undefined);
    ragService.fetchUrl.mockRejectedValue(
      new RagServiceError("blocked_host", 400),
    );

    await expect(
      addAndSyncSource("col-1", "org-1", {
        kind: "url",
        url: "https://redirects-inside.example.com",
      }),
    ).rejects.toMatchObject({ code: "blocked_host" });

    expect(ragService.deleteSource).toHaveBeenCalledWith("src-1");
  });

  it("syncs the row a failed attempt left instead of adding a second one", async () => {
    await addAndSyncSource("col-1", "org-1", PASTED, undefined, {
      retryOf: SOURCE,
    });

    expect(ragService.createSource).not.toHaveBeenCalled();
    expect(ragService.ingest.mock.calls[0][0]).toBe("src-1");
  });
});

describe("sync heartbeat", () => {
  it("keeps reporting in while a sync runs and stops once it ends", async () => {
    vi.useFakeTimers();
    try {
      ragService.heartbeatSource.mockResolvedValue(undefined);
      ragService.ingest.mockResolvedValue({
        written: 1,
        skipped: 0,
        chunks: 1,
      });
      let release!: () => void;
      ragService.finishSync.mockImplementation(
        () =>
          new Promise((resolve) => {
            release = () => resolve({ documents: 1, chunks: 1, removed: 0 });
          }),
      );
      const source = {
        ...SOURCE,
        config: { repository: "acme/api", sync_heartbeat_at: "old" },
      };

      const running = syncSource(source, {
        kind: "text",
        title: "Wifi",
        text: "Wifi: quokka9",
      });
      await vi.advanceTimersByTimeAsync(SYNC_HEARTBEAT_MS * 3);
      release();
      await running;
      const beats = ragService.heartbeatSource.mock.calls.length;
      await vi.advanceTimersByTimeAsync(SYNC_HEARTBEAT_MS * 3);

      expect(ragService.markSourceSyncing).toHaveBeenCalledWith("src-1", {
        repository: "acme/api",
      });
      expect(beats).toBe(3);
      expect(ragService.heartbeatSource).toHaveBeenCalledTimes(beats);
    } finally {
      vi.useRealTimers();
    }
  });

  it("tells a live sync from one a closed page left behind", () => {
    const now = Date.parse("2026-12-30T12:00:00Z");
    const syncing = (beat?: string) => ({
      ...SOURCE,
      status: "syncing" as const,
      config: beat ? { sync_heartbeat_at: beat } : {},
    });

    expect(syncLiveness(syncing("2026-12-30T11:59:30Z"), now)).toBe("live");
    expect(syncLiveness(syncing("2026-12-30T11:50:00Z"), now)).toBe(
      "interrupted",
    );
    expect(syncLiveness(syncing(), now)).toBe("interrupted");
    expect(syncLiveness(syncing("2026-12-30T15:00:00Z"), now)).toBe(
      "interrupted",
    );
    expect(
      syncLiveness(
        { ...SOURCE, status: "pending", created_at: "2026-12-30T10:00:00Z" },
        now,
      ),
    ).toBe("interrupted");
    expect(syncLiveness(SOURCE, now)).toBeNull();
  });
});
