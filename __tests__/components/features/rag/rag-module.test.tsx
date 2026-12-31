// @spec RAG-001 — the Neo RAG module: collections and the Ask playground
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test-utils";

import { RagHome } from "#/components/features/rag/rag-home";
import { RagAskTab } from "#/components/features/rag/rag-ask-tab";
import { RagSourcesTab } from "#/components/features/rag/rag-sources-tab";
import { RagConnectTab } from "#/components/features/rag/rag-connect-tab";
import { RagQualityTab } from "#/components/features/rag/rag-quality-tab";
import { RagCollectionPage } from "#/components/features/rag/rag-collection-page";
import {
  RagServiceError,
  type RagCollection,
  type RagSource,
} from "#/api/rag/rag-service.api";

const ragService = vi.hoisted(() => ({
  listCollections: vi.fn(),
  answer: vi.fn(),
  search: vi.fn(),
  listSources: vi.fn(),
  deleteCollection: vi.fn(),
  createCollection: vi.fn(),
  listEvalCases: vi.fn(),
  listEvalRuns: vi.fn(),
  addEvalCase: vi.fn(),
  saveEvalRun: vi.fn(),
  listApiKeys: vi.fn(),
  createApiKey: vi.fn(),
}));
vi.mock("#/services/rag-agents", () => ({
  isRagConnectedToAgents: async () => false,
  connectRagToAgents: vi.fn(),
  disconnectRagFromAgents: vi.fn(),
}));
const addAndSyncSource = vi.hoisted(() => vi.fn());

vi.mock("#/services/rag-sync", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  addAndSyncSource,
}));

vi.mock("#/api/rag/rag-service.api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isRagAvailable: () => true,
  RagService: ragService,
}));

const COLLECTION: RagCollection = {
  id: "col-1",
  org_id: "org-1",
  name: "Payments platform",
  description: "Runbooks and decisions",
  created_at: "2026-11-25T00:00:00Z",
  updated_at: "2026-11-25T00:00:00Z",
  source_count: 2,
  document_count: 5,
  chunk_count: 40,
  last_synced_at: "2026-11-25T01:00:00Z",
};

const HIT = {
  chunk_id: "ch-1",
  document_id: "d-1",
  source_id: "s-1",
  collection_id: "col-1",
  title: "Runbook",
  uri: "https://docs.example.com/runbook",
  heading_path: "Deploy",
  source_kind: "url" as const,
  source_name: "docs",
  content: "Deploys need two approvals.",
  score: 0.03,
  vector_rank: 1,
  text_rank: 2,
  vector_similarity: 0.81,
  rerank_score: 3,
};

beforeEach(() => {
  vi.clearAllMocks();
});

/** Two submits in one React batch, as a double click is. */
function submitTwice(form: HTMLElement) {
  act(() => {
    for (let i = 0; i < 2; i += 1) {
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    }
  });
}

describe("RagHome", () => {
  it("lists the team's collections with their size", async () => {
    ragService.listCollections.mockResolvedValue([COLLECTION]);

    renderWithProviders(<RagHome />);

    const card = await screen.findByTestId("rag-collection-card");
    expect(within(card).getByText("Payments platform")).toBeInTheDocument();
    expect(
      within(card).getByText("Runbooks and decisions"),
    ).toBeInTheDocument();
    expect(ragService.listCollections).toHaveBeenCalledTimes(1);
  });

  it("creates one collection however often Create is clicked", async () => {
    ragService.listCollections.mockResolvedValue([COLLECTION]);
    ragService.createCollection.mockReturnValue(new Promise(() => {}));
    renderWithProviders(<RagHome />);
    fireEvent.click(await screen.findByTestId("rag-new-collection"));
    fireEvent.change(screen.getByTestId("rag-collection-name"), {
      target: { value: "Docs" },
    });

    const form = screen.getByTestId("rag-new-collection-form");
    act(() => {
      // One React batch, as three clicks within a tick are.
      for (let i = 0; i < 3; i += 1) {
        form.dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
      }
    });

    expect(ragService.createCollection).toHaveBeenCalledTimes(1);
  });
});

describe("RagCollectionPage", () => {
  it("keeps the tab bar from shrinking inside the scrolling column", async () => {
    ragService.listCollections.mockResolvedValue([COLLECTION]);

    renderWithProviders(<RagCollectionPage collectionId="col-1" />);

    // A tall Add source form used to squeeze the tab bar to 1px (BF-33).
    expect(await screen.findByRole("tablist")).toHaveClass("shrink-0");
  });

  it("deletes a collection only after its own dialog is confirmed", async () => {
    ragService.listCollections.mockResolvedValue([COLLECTION]);
    ragService.deleteCollection.mockResolvedValue(undefined);
    renderWithProviders(<RagCollectionPage collectionId="col-1" />);
    const remove = await screen.findByTestId("rag-delete-collection");

    fireEvent.click(remove);
    fireEvent.click(screen.getByTestId("project-delete-cancel"));
    expect(ragService.deleteCollection).not.toHaveBeenCalled();

    fireEvent.click(remove);
    fireEvent.click(screen.getByTestId("project-delete-confirm-button"));
    expect(ragService.deleteCollection).toHaveBeenCalledWith("col-1");
  });
});

describe("RagSourcesTab", () => {
  async function openForm(kind: string) {
    ragService.listSources.mockResolvedValue([]);
    renderWithProviders(<RagSourcesTab collection={COLLECTION} />);
    fireEvent.click(await screen.findByTestId("rag-add-source"));
    fireEvent.click(screen.getByTestId(`rag-kind-${kind}`));
  }

  it.each(["javascript:alert(1)", "docs.example.com", "https://"])(
    "says why %s cannot be added instead of doing nothing",
    async (address) => {
      await openForm("url");
      fireEvent.change(screen.getByTestId("rag-url"), {
        target: { value: address },
      });

      fireEvent.click(screen.getByTestId("rag-add-and-index"));

      expect(screen.getByRole("alert")).toHaveTextContent(
        "RAG$ERR_INVALID_URL",
      );
      expect(addAndSyncSource).not.toHaveBeenCalled();
    },
  );

  it("adds a source once on a double click", async () => {
    addAndSyncSource.mockReturnValue(new Promise(() => {}));
    await openForm("text");
    fireEvent.change(screen.getByTestId("rag-text-title"), {
      target: { value: "Runbook" },
    });
    fireEvent.change(screen.getByTestId("rag-text-body"), {
      target: { value: "Deploys need two approvals." },
    });

    submitTwice(screen.getByTestId("rag-add-source-form"));

    expect(addAndSyncSource).toHaveBeenCalledTimes(1);
  });

  const SYNCED = {
    documents: 1,
    chunks: 1,
    skipped: 0,
    removed: 0,
    redacted: 0,
    truncated: [],
    unreadable: [],
    keywordOnly: 0,
  };

  async function indexText(result: typeof SYNCED) {
    addAndSyncSource.mockResolvedValue({ source: {}, result });
    await openForm("text");
    fireEvent.change(screen.getByTestId("rag-text-title"), {
      target: { value: "Runbook" },
    });
    fireEvent.change(screen.getByTestId("rag-text-body"), {
      target: { value: "---" },
    });
    fireEvent.submit(screen.getByTestId("rag-add-source-form"));
    return screen.findByTestId("rag-sync-result");
  }

  it("says nothing was indexed and keeps the text in the form", async () => {
    const line = await indexText({ ...SYNCED, documents: 0, chunks: 0 });

    expect(line).toHaveTextContent("RAG$SYNC_NOTHING");
    expect(line).not.toHaveTextContent("RAG$SYNC_DONE");
    expect(screen.getByTestId("rag-text-body")).toHaveValue("---");
  });

  it("says when passages were saved for keyword search only", async () => {
    const line = await indexText({ ...SYNCED, keywordOnly: 1 });

    expect(line).toHaveTextContent("RAG$SYNC_DONE");
    expect(line).toHaveTextContent("RAG$KEYWORD_ONLY_INDEXED");
    expect(screen.getByTestId("rag-text-body")).toHaveValue("");
  });

  it("does not call a source without documents ready", async () => {
    ragService.listSources.mockResolvedValue([
      {
        id: "src-1",
        kind: "text",
        name: "Runbook",
        config: {},
        status: "ready",
        error: null,
        document_count: 0,
        chunk_count: 0,
        last_synced_at: "2026-12-15T12:00:00Z",
      },
    ]);
    renderWithProviders(<RagSourcesTab collection={COLLECTION} />);

    const row = await screen.findByTestId("rag-source-row");

    expect(row).toHaveTextContent("RAG$STATUS_EMPTY");
    expect(row).not.toHaveTextContent("RAG$STATUS_READY");
  });

  it("offers a translated file button and names the chosen files", async () => {
    await openForm("upload");

    expect(
      screen.getByRole("button", { name: "RAG$PICK_FILES" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("rag-files-input")).not.toBeVisible();
    fireEvent.change(screen.getByTestId("rag-files-input"), {
      target: { files: [new File(["x"], "runbook.md")] },
    });
    expect(screen.getByText("runbook.md")).toBeInTheDocument();
  });

  it("drops a failed source's error when another kind of source is chosen", async () => {
    ragService.listSources.mockResolvedValue([]);
    addAndSyncSource.mockRejectedValue(
      new RagServiceError("blocked_host", 400),
    );
    renderWithProviders(<RagSourcesTab collection={COLLECTION} />);

    fireEvent.click(await screen.findByTestId("rag-add-source"));
    fireEvent.click(screen.getByTestId("rag-kind-url"));
    fireEvent.change(screen.getByTestId("rag-url"), {
      target: { value: "http://169.254.169.254/" },
    });
    fireEvent.submit(screen.getByTestId("rag-add-source-form"));
    const form = within(screen.getByTestId("rag-add-source-form"));
    expect(await form.findByRole("alert")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("rag-kind-text"));

    expect(form.queryByRole("alert")).toBeNull();
  });

  it("tries a failed source again on its own row, and does not call it synced", async () => {
    const failed: RagSource = {
      id: "src-1",
      collection_id: "col-1",
      org_id: "org-1",
      kind: "text",
      name: "Runbook",
      config: {},
      status: "error",
      error: "provider_quota",
      document_count: 0,
      chunk_count: 0,
      last_synced_at: "2026-12-15T12:00:00Z",
      created_at: "2026-12-15T12:00:00Z",
    };
    ragService.listSources.mockResolvedValue([]);
    addAndSyncSource.mockImplementation(async (_c, _o, _i, _p, options) => {
      if (!options.retryOf) options.onCreated(failed);
      throw new RagServiceError("provider_quota", 502);
    });
    renderWithProviders(<RagSourcesTab collection={COLLECTION} />);
    fireEvent.click(await screen.findByTestId("rag-add-source"));
    fireEvent.click(screen.getByTestId("rag-kind-text"));
    fireEvent.change(screen.getByTestId("rag-text-title"), {
      target: { value: "Runbook" },
    });
    fireEvent.change(screen.getByTestId("rag-text-body"), {
      target: { value: "Deploys need two approvals." },
    });

    ragService.listSources.mockResolvedValue([failed]);
    fireEvent.submit(screen.getByTestId("rag-add-source-form"));
    const row = await screen.findByTestId("rag-source-row");
    fireEvent.submit(screen.getByTestId("rag-add-source-form"));

    await waitFor(() => expect(addAndSyncSource).toHaveBeenCalledTimes(2));
    expect(addAndSyncSource.mock.calls[1][4].retryOf).toEqual(failed);
    expect(row).toHaveTextContent("RAG$NEVER_SYNCED");
    expect(row).not.toHaveTextContent("RAG$LAST_SYNCED");
  });

  // A reload or a closed tab ends the sync (the browser does the work); the
  // row must not say "Indexing" forever.
  const syncingRow = (heartbeat: string | null): RagSource => ({
    id: "src-2",
    collection_id: "col-1",
    org_id: "org-1",
    kind: "github",
    name: "acme/api",
    config: {
      repository: "acme/api",
      ...(heartbeat ? { sync_heartbeat_at: heartbeat } : {}),
    },
    status: "syncing",
    error: null,
    document_count: 0,
    chunk_count: 0,
    last_synced_at: null,
    created_at: "2026-12-15T12:00:00Z",
  });

  it("says a sync left behind by a closed page stopped, and lets it start again", async () => {
    ragService.listSources.mockResolvedValue([
      syncingRow(new Date(Date.now() - 10 * 60_000).toISOString()),
    ]);

    renderWithProviders(<RagSourcesTab collection={COLLECTION} />);

    expect(
      await screen.findByTestId("rag-source-status-interrupted"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("rag-sync-interrupted")).toHaveTextContent(
      "RAG$SYNC_INTERRUPTED",
    );
    expect(screen.getByTestId("rag-resync")).toBeEnabled();
  });

  it("follows a sync another tab is running instead of starting a second one", async () => {
    ragService.listSources.mockResolvedValue([
      syncingRow(new Date().toISOString()),
    ]);

    renderWithProviders(<RagSourcesTab collection={COLLECTION} />);

    expect(await screen.findByTestId("rag-sync-elsewhere")).toBeInTheDocument();
    expect(screen.getByTestId("rag-source-status-syncing")).toBeInTheDocument();
    expect(screen.getByTestId("rag-resync")).toBeDisabled();
  });
});

const KEYWORD_HIT = { ...HIT, vector_rank: null, vector_similarity: null };

describe("RagQualityTab", () => {
  const CASE = {
    id: "case-1",
    collection_id: "col-1",
    question: "Who approves deploys?",
    expected: "two approvals",
    created_at: "2026-11-25T00:00:00Z",
  };

  beforeEach(() => {
    ragService.listEvalCases.mockResolvedValue([CASE]);
    ragService.listEvalRuns.mockResolvedValue([]);
    ragService.saveEvalRun.mockResolvedValue(undefined);
  });

  it("adds a test once on a double click", async () => {
    ragService.addEvalCase.mockReturnValue(new Promise(() => {}));
    renderWithProviders(<RagQualityTab collection={COLLECTION} />);
    const question = await screen.findByTestId("rag-eval-question");
    fireEvent.change(question, { target: { value: "Who approves?" } });
    fireEvent.change(screen.getByTestId("rag-eval-expected"), {
      target: { value: "two" },
    });

    submitTwice(question.closest("form")!);

    expect(ragService.addEvalCase).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["keyword matches", [KEYWORD_HIT], true],
    ["no match at all in a filled collection", [], true],
    ["a match by meaning", [HIT], false],
  ])("explains the scores after %s", async (_, results, explained) => {
    ragService.search.mockResolvedValue({ query: "", results, timings: {} });
    renderWithProviders(<RagQualityTab collection={COLLECTION} />);
    await screen.findByTestId("rag-eval-case");

    fireEvent.click(screen.getByTestId("rag-eval-run"));

    await screen.findByTestId("rag-metrics");
    expect(Boolean(screen.queryByTestId("rag-keyword-only"))).toBe(explained);
  });
});

describe("RagConnectTab", () => {
  it("creates one key on a double click", async () => {
    ragService.listApiKeys.mockResolvedValue([]);
    ragService.createApiKey.mockReturnValue(new Promise(() => {}));
    renderWithProviders(<RagConnectTab collection={COLLECTION} />);
    const name = await screen.findByTestId("rag-key-name");

    submitTwice(name.closest("form")!);

    expect(ragService.createApiKey).toHaveBeenCalledTimes(1);
  });
});

describe("RagAskTab", () => {
  async function searchFor(results: object[]) {
    ragService.search.mockResolvedValue({ query: "", results, timings: {} });
    renderWithProviders(<RagAskTab collection={COLLECTION} />);
    fireEvent.click(screen.getByTestId("rag-mode-search"));
    fireEvent.change(screen.getByTestId("rag-question"), {
      target: { value: "deploy" },
    });
    fireEvent.click(screen.getByTestId("rag-ask"));
    return (await screen.findAllByTestId("rag-why"))[0];
  }

  it("leaves out the ranks a keyword-only result does not have, and says why", async () => {
    const why = await searchFor([KEYWORD_HIT]);

    expect(why.textContent).toBe("RAG$WHY_KEYWORDS");
    expect(screen.getByTestId("rag-keyword-only")).toBeInTheDocument();
  });

  it("says an answer found nothing by keywords alone", async () => {
    ragService.answer.mockResolvedValue({
      query: "",
      answer: "",
      generated: true,
      found: false,
      cited: [],
      invalid_citations: [],
      sources: [],
      timings: {},
    });
    renderWithProviders(<RagAskTab collection={COLLECTION} />);
    fireEvent.change(screen.getByTestId("rag-question"), {
      target: { value: "deploy" },
    });

    fireEvent.click(screen.getByTestId("rag-ask"));

    await screen.findByTestId("rag-not-found");
    expect(screen.getByTestId("rag-keyword-only")).toBeInTheDocument();
  });

  it("shows every rank of a result found both ways", async () => {
    const why = await searchFor([HIT, { ...KEYWORD_HIT, chunk_id: "ch-2" }]);

    expect(why.textContent).toBe(
      "RAG$WHY_MEANING · RAG$WHY_KEYWORDS · RAG$WHY_SIMILARITY",
    );
    expect(screen.queryByTestId("rag-keyword-only")).not.toBeInTheDocument();
  });

  it("asks once on a double click", async () => {
    ragService.answer.mockReturnValue(new Promise(() => {}));
    renderWithProviders(<RagAskTab collection={COLLECTION} />);
    const question = screen.getByTestId("rag-question");
    fireEvent.change(question, { target: { value: "How do we deploy?" } });

    submitTwice(question.closest("form")!);

    expect(ragService.answer).toHaveBeenCalledTimes(1);
  });

  it("shows a grounded answer whose citations point at the retrieved passage", async () => {
    ragService.answer.mockResolvedValue({
      query: "How do we deploy?",
      answer: "Deploys need two approvals [1]. Rollbacks are automatic [3].",
      found: true,
      cited: [1],
      invalid_citations: [3],
      sources: [{ ...HIT, n: 1 }],
      timings: { total_ms: 1200 },
    });
    renderWithProviders(<RagAskTab collection={COLLECTION} />);

    fireEvent.change(screen.getByTestId("rag-question"), {
      target: { value: "How do we deploy?" },
    });
    fireEvent.click(screen.getByTestId("rag-ask"));

    expect(await screen.findByTestId("rag-answer")).toHaveTextContent(
      "Deploys need two approvals",
    );
    expect(ragService.answer).toHaveBeenCalledWith(
      ["col-1"],
      "How do we deploy?",
      { rerank: true, expand: false },
    );
    const citations = screen.getAllByTestId("rag-citation");
    expect(citations.map((c) => c.textContent)).toEqual(["1", "3"]);
    // The test i18n renders keys: the warning about citation [3] is shown.
    expect(screen.getByText("RAG$INVALID_CITATIONS")).toBeInTheDocument();
    expect(
      within(screen.getByTestId("rag-hit")).getByText("Runbook"),
    ).toBeInTheDocument();
  });

  it("shows the passages with a note when no model could write an answer", async () => {
    ragService.answer.mockResolvedValue({
      query: "Who owns billing?",
      answer: "No written answer is available right now.",
      generated: false,
      found: true,
      cited: [],
      invalid_citations: [],
      sources: [],
      timings: {},
    });
    renderWithProviders(<RagAskTab collection={COLLECTION} />);

    fireEvent.change(screen.getByTestId("rag-question"), {
      target: { value: "Who owns billing?" },
    });
    fireEvent.click(screen.getByTestId("rag-ask"));

    expect(await screen.findByTestId("rag-passages-only")).toBeInTheDocument();
  });

  it("says plainly when the sources do not contain the answer", async () => {
    ragService.answer.mockResolvedValue({
      query: "Who owns billing?",
      answer: "I could not find this in the connected sources.",
      found: false,
      cited: [],
      invalid_citations: [],
      sources: [],
      timings: {},
    });
    renderWithProviders(<RagAskTab collection={COLLECTION} />);

    fireEvent.change(screen.getByTestId("rag-question"), {
      target: { value: "Who owns billing?" },
    });
    fireEvent.click(screen.getByTestId("rag-ask"));

    expect(await screen.findByTestId("rag-not-found")).toBeInTheDocument();
  });

  it.each([
    ["provider_quota", "RAG$ERR_PROVIDER_UNAVAILABLE"],
    ["embedding_failed", "RAG$ERR_PROVIDER_UNAVAILABLE"],
    ["generation_failed", "RAG$ERR_PROVIDER_UNAVAILABLE"],
    ["rate_limited", "RAG$ERR_RATE_LIMITED"],
    ["not_configured", "RAG$ERR_NOT_CONFIGURED"],
    ["search_failed", "RAG$ERR_SEARCH_FAILED"],
  ])(
    "explains a %s failure in plain language instead of the raw code",
    async (code, key) => {
      ragService.answer.mockRejectedValue(new RagServiceError(code, 503));
      renderWithProviders(<RagAskTab collection={COLLECTION} />);

      fireEvent.change(screen.getByTestId("rag-question"), {
        target: { value: "How do we deploy?" },
      });
      fireEvent.click(screen.getByTestId("rag-ask"));

      expect(await screen.findByRole("alert")).toHaveTextContent(key);
    },
  );
});
