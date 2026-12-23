import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test-utils";
import { ExecutionStatus } from "#/types/agent-server/core/base/common";
import { useConversationStateStore } from "#/stores/conversation-state-store";
import { SynthWorkbench } from "#/components/features/synth/studio/synth-workbench";
import { useSynthStudioStore } from "#/stores/synth-studio-store";
import { runGeneration, type GenerateRequest } from "#/services/synth-control";
import { parseSchemaFile } from "#/lib/synth/parsers";
import { PRISMA_SHOP } from "../../../lib/synth/fixtures";
import { useEventStore } from "#/stores/use-event-store";
import type { OHEvent } from "#/stores/use-event-store";
import {
  __resetActiveStoreForTests,
  setActiveSelection,
  setRegisteredBackends,
} from "#/api/backend-registry/active-store";

// The live box reads conversation metrics through the websocket/query stack.
vi.mock("#/hooks/use-live-conversation-metrics", () => ({
  useLiveConversationMetrics: () => ({
    cost: null,
    usage: null,
    max_budget_per_task: null,
  }),
}));
vi.mock(
  "#/api/conversation-service/agent-server-conversation-service.api",
  () => ({ default: { sendMessage: vi.fn().mockResolvedValue(undefined) } }),
);

describe("SynthWorkbench", () => {
  let projectId: string;
  beforeEach(() => {
    const store = useSynthStudioStore.getState();
    store.reset();
    projectId = store.createProject({
      name: "shop",
      source: { kind: "folder", name: "/work/shop" },
    }).id;
  });

  function render(onGenerate: (r: GenerateRequest) => void = vi.fn()) {
    return renderWithProviders(
      <SynthWorkbench
        projectId={projectId}
        postResult={vi.fn()}
        onGenerate={onGenerate}
        busy={false}
      />,
    );
  }

  it("shows the empty model with an import affordance and no generate controls", () => {
    render();
    expect(screen.getByTestId("synth-model")).toBeInTheDocument();
    expect(screen.getByTestId("synth-import-button")).toBeInTheDocument();
    expect(screen.queryByTestId("synth-generate")).not.toBeInTheDocument();
    expect(screen.getByTestId("synth-status")).toHaveAttribute(
      "data-status",
      "intake",
    );
  });

  it("renders the model, lets the user change a field's meaning, and a run with its preview after Generate", async () => {
    useSynthStudioStore
      .getState()
      .upsertEntities(
        projectId,
        parseSchemaFile("schema.prisma", PRISMA_SHOP).entities,
      );
    const onGenerate = vi.fn(async (request: GenerateRequest) => {
      await runGeneration(
        projectId,
        { ...request, seed: 5 },
        { triggeredBy: "user" },
      );
    });
    render(onGenerate);

    expect(screen.getByTestId("synth-stat-entities")).toHaveTextContent("6");
    expect(screen.getByTestId("synth-stat-relations")).toHaveTextContent("6");
    fireEvent.click(screen.getByTestId("synth-entity-toggle-user"));
    const semantic = screen.getByTestId(
      "synth-semantic-user-phone",
    ) as HTMLSelectElement;
    expect(semantic.value).toBe("phone");
    fireEvent.change(semantic, { target: { value: "generic" } });
    expect(
      useSynthStudioStore
        .getState()
        .projects[projectId].model.entities.find((e) => e.id === "user")
        ?.fields.find((f) => f.name === "phone")?.semantic,
    ).toBe("generic");

    // Pick the edge-case scenario and generate.
    fireEvent.click(screen.getByTestId("synth-scenario-edge_cases"));
    fireEvent.click(screen.getByTestId("synth-format-csv"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("synth-generate-button"));
    });
    expect(onGenerate).toHaveBeenCalledWith(
      expect.objectContaining({ scenarioId: "edge_cases" }),
    );

    await waitFor(() =>
      expect(screen.getByTestId("synth-runs")).toBeInTheDocument(),
    );
    const project = useSynthStudioStore.getState().projects[projectId];
    const run = project.runs[0];
    expect(run.validation.ok).toBe(true);
    const runNode = screen.getByTestId(`synth-run-${run.id}`);
    expect(runNode).toHaveAttribute("data-valid", "true");
    expect(
      within(runNode).getByTestId("synth-preview-table"),
    ).toBeInTheDocument();
    expect(
      within(runNode).getByTestId(`synth-download-all-${run.id}`),
    ).toBeInTheDocument();
    expect(screen.getByTestId("synth-stat-rows")).toHaveTextContent(
      run.rowsTotal.toLocaleString(),
    );
    expect(screen.getByTestId("synth-privacy")).toBeInTheDocument();
  });

  it("shows the latest run's row count, not the sum of every run", async () => {
    useSynthStudioStore
      .getState()
      .upsertEntities(
        projectId,
        parseSchemaFile("schema.prisma", PRISMA_SHOP).entities,
      );
    await runGeneration(
      projectId,
      { scenarioId: "smoke", totalRows: 60, seed: 1, write: false },
      { triggeredBy: "user" },
    );
    await runGeneration(
      projectId,
      { scenarioId: "smoke", totalRows: 30, seed: 2, write: false },
      { triggeredBy: "user" },
    );
    const { runs } = useSynthStudioStore.getState().projects[projectId];

    render();

    expect(runs).toHaveLength(2);
    expect(screen.getByTestId("synth-stat-rows")).toHaveTextContent(
      runs[1].rowsTotal.toLocaleString(),
    );
  });

  it("surfaces an open question above the generate controls and marks it answered on confirm", () => {
    const store = useSynthStudioStore.getState();
    store.upsertEntities(
      projectId,
      parseSchemaFile("schema.prisma", PRISMA_SHOP).entities,
    );
    store.askQuestion(projectId, {
      id: "purpose",
      title: "What is the data for?",
      kind: "single",
      options: [
        { id: "tests", label: "Tests", recommended: true },
        { id: "demo", label: "Demo" },
      ],
      allowOther: true,
      status: "open",
      selected: [],
      at: "2026-10-21T12:00:00Z",
    });
    const postResult = vi.fn();
    renderWithProviders(
      <SynthWorkbench
        projectId={projectId}
        postResult={postResult}
        onGenerate={vi.fn()}
        busy={false}
      />,
    );
    const keys = Array.from(document.querySelectorAll("[data-card-key]")).map(
      (el) => el.getAttribute("data-card-key"),
    );
    expect(keys.indexOf("question-purpose")).toBeLessThan(
      keys.indexOf("generate"),
    );
    expect(screen.getByTestId("synth-status")).toHaveAttribute(
      "data-status",
      "intake",
    );
    fireEvent.click(screen.getByTestId("synth-option-purpose-other"));
    expect(screen.getByTestId("synth-other-purpose")).toHaveFocus();
    fireEvent.click(screen.getByTestId("synth-option-purpose-tests"));
    fireEvent.click(screen.getByTestId("synth-confirm-purpose"));
    expect(
      screen.getByTestId("synth-option-purpose-other").parentElement,
    ).toHaveClass("opacity-50");
    expect(screen.getByTestId("synth-question-purpose")).toHaveAttribute(
      "data-status",
      "answered",
    );
    expect(postResult).toHaveBeenCalledTimes(1);
    expect(postResult.mock.calls[0][0]).toContain('"question_id":"purpose"');
    expect(postResult.mock.calls[0][0]).toContain('"selected":["tests"]');
  });

  it("disables Generate while the model has a broken reference and lists the problem", () => {
    useSynthStudioStore.getState().upsertEntities(projectId, [
      {
        id: "order",
        name: "Order",
        evidence: [],
        fields: [
          { name: "id", type: "integer", primaryKey: true },
          {
            name: "user_id",
            type: "integer",
            references: { entity: "user", field: "id" },
          },
        ],
      },
    ]);
    render();
    expect(screen.getByTestId("synth-model-problems")).toHaveTextContent(
      "order.user_id: references unknown entity user",
    );
    expect(screen.getByTestId("synth-generate-button")).toBeDisabled();
  });

  it("lets the user mark a column personal and choose masking, and edit its context", () => {
    useSynthStudioStore
      .getState()
      .upsertEntities(
        projectId,
        parseSchemaFile("schema.prisma", PRISMA_SHOP).entities,
      );
    render();
    fireEvent.click(screen.getByTestId("synth-entity-toggle-product"));
    // sku is not personal: no treatment to pick until the user says it is.
    expect(
      screen.queryByTestId("synth-treatment-product-sku"),
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByTestId("synth-pii-product-sku"), {
      target: { value: "direct" },
    });
    fireEvent.change(screen.getByTestId("synth-treatment-product-sku"), {
      target: { value: "mask" },
    });
    const sku = () =>
      useSynthStudioStore
        .getState()
        .projects[projectId].model.entities.find((e) => e.id === "product")!
        .fields.find((f) => f.name === "sku")!;
    expect(sku()).toMatchObject({ pii: "direct", treatment: "mask" });

    fireEvent.click(screen.getByTestId("synth-field-edit-product-title"));
    fireEvent.change(screen.getByTestId("synth-field-examples-product-title"), {
      target: { value: "Lamp, Desk" },
    });
    fireEvent.blur(screen.getByTestId("synth-field-examples-product-title"));
    expect(
      useSynthStudioStore
        .getState()
        .projects[projectId].model.entities.find((e) => e.id === "product")!
        .fields.find((f) => f.name === "title")!.examples,
    ).toEqual(["Lamp", "Desk"]);
  });

  it("spreads a typed total over the tables and says when it is capped", async () => {
    useSynthStudioStore
      .getState()
      .upsertEntities(
        projectId,
        parseSchemaFile("schema.prisma", PRISMA_SHOP).entities,
      );
    const onGenerate = vi.fn();
    render(onGenerate);
    fireEvent.change(screen.getByTestId("synth-total-rows"), {
      target: { value: "1,000" },
    });
    expect(screen.getByTestId("synth-total-rows-hint")).toHaveAttribute(
      "data-state",
      "ok",
    );
    fireEvent.click(screen.getByTestId("synth-generate-button"));
    expect(onGenerate).toHaveBeenCalledWith(
      expect.objectContaining({ totalRows: 1000 }),
    );
    fireEvent.change(screen.getByTestId("synth-total-rows"), {
      target: { value: "10000000" },
    });
    expect(screen.getByTestId("synth-total-rows-hint")).toHaveAttribute(
      "data-state",
      "reduced",
    );
  });

  it("says what a total really produces when limits reduce it, and refuses input that is not a row count", () => {
    const id = (name: string) => ({
      name,
      type: "integer" as const,
      primaryKey: true,
      unique: true,
    });
    useSynthStudioStore.getState().upsertEntities(projectId, [
      {
        id: "customer",
        name: "customer",
        fields: [id("id")],
        evidence: [],
        source: "agent",
      },
      {
        id: "invoice",
        name: "invoice",
        fields: [id("id")],
        evidence: [],
        source: "agent",
      },
    ]);
    const onGenerate = vi.fn();
    render(onGenerate);
    const input = screen.getByTestId("synth-total-rows");
    const hint = screen.getByTestId("synth-total-rows-hint");
    const button = screen.getByTestId("synth-generate-button");

    fireEvent.change(input, { target: { value: "999999999" } });
    expect(hint).toHaveAttribute("data-state", "reduced");
    expect(hint).toHaveAttribute("data-planned", "200000");
    // The smaller table hits nothing here, so the total is what was asked.
    fireEvent.change(input, { target: { value: "150000" } });
    expect(hint).toHaveAttribute("data-state", "ok");

    for (const value of ["-5", "12.7abc", "0"]) {
      fireEvent.change(input, { target: { value } });
      expect(hint).toHaveAttribute("data-state", "invalid");
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(button).toBeDisabled();
    }
    fireEvent.change(input, { target: { value: "" } });
    expect(hint).toHaveAttribute("data-state", "ok");
    expect(button).toBeEnabled();
    expect(onGenerate).not.toHaveBeenCalled();
  });

  it("says so when the per-table limit reduces a total below the run limit", () => {
    useSynthStudioStore
      .getState()
      .upsertEntities(
        projectId,
        parseSchemaFile(
          "schema.sql",
          "CREATE TABLE customers (id INTEGER PRIMARY KEY); CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id));",
        ).entities,
      );
    render();
    fireEvent.change(screen.getByTestId("synth-total-rows"), {
      target: { value: "150000" },
    });
    const hint = screen.getByTestId("synth-total-rows-hint");
    expect(hint).toHaveAttribute("data-state", "reduced");
    expect(Number(hint.getAttribute("data-planned"))).toBeLessThan(150_000);
  });

  it("makes one run from a burst of clicks, and allows the next run afterwards", async () => {
    useSynthStudioStore
      .getState()
      .upsertEntities(
        projectId,
        parseSchemaFile("schema.prisma", PRISMA_SHOP).entities,
      );
    // Finishes before the second click is delivered, as a small run does.
    const onGenerate = vi.fn().mockResolvedValue(undefined);
    vi.useFakeTimers();
    try {
      render(onGenerate);
      const button = screen.getByTestId("synth-generate-button");
      for (let i = 0; i < 3; i += 1) {
        fireEvent.click(button);
        await act(async () => {
          await vi.advanceTimersByTimeAsync(100);
        });
      }
      expect(onGenerate).toHaveBeenCalledTimes(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      fireEvent.click(button);
      expect(onGenerate).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers an expand toggle when the layout allows it, and opens a run in a full-screen view", async () => {
    useSynthStudioStore
      .getState()
      .upsertEntities(
        projectId,
        parseSchemaFile("schema.prisma", PRISMA_SHOP).entities,
      );
    await runGeneration(
      projectId,
      { scenarioId: "smoke", seed: 2 },
      { triggeredBy: "user" },
    );
    const onToggleExpand = vi.fn();
    renderWithProviders(
      <SynthWorkbench
        projectId={projectId}
        postResult={vi.fn()}
        onGenerate={vi.fn()}
        busy={false}
        onToggleExpand={onToggleExpand}
      />,
    );
    fireEvent.click(screen.getByTestId("synth-expand-toggle"));
    expect(onToggleExpand).toHaveBeenCalledTimes(1);

    const run = useSynthStudioStore.getState().projects[projectId].runs[0];
    fireEvent.click(screen.getByTestId(`synth-full-view-${run.id}`));
    const viewer = await screen.findByTestId("synth-data-viewer");
    expect(
      within(viewer).getByTestId("synth-data-viewer-table"),
    ).toBeInTheDocument();
    expect(
      within(viewer).queryByTestId("synth-data-viewer-preview-only"),
    ).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByTestId("synth-data-viewer")).not.toBeInTheDocument(),
    );
  });

  it("keeps keyboard focus inside the full view and returns it to the opener on close", async () => {
    const user = userEvent.setup();
    useSynthStudioStore
      .getState()
      .upsertEntities(
        projectId,
        parseSchemaFile("schema.prisma", PRISMA_SHOP).entities,
      );
    await runGeneration(
      projectId,
      { scenarioId: "smoke", seed: 3, write: false },
      { triggeredBy: "user" },
    );
    render();
    const run = useSynthStudioStore.getState().projects[projectId].runs[0];
    const opener = screen.getByTestId(`synth-full-view-${run.id}`);

    await user.click(opener);
    const viewer = await screen.findByTestId("synth-data-viewer");
    expect(screen.getByTestId("synth-data-viewer-close")).toHaveFocus();
    for (let i = 0; i < 12; i += 1) {
      await user.tab();
      expect(viewer).toContainElement(document.activeElement as HTMLElement);
    }
    for (let i = 0; i < 12; i += 1) {
      await user.tab({ shift: true });
      expect(viewer).toContainElement(document.activeElement as HTMLElement);
    }
    await user.click(screen.getByTestId("synth-data-viewer-close"));

    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("masks a loaded CSV export in the browser using the model's choices", async () => {
    useSynthStudioStore
      .getState()
      .upsertEntities(
        projectId,
        parseSchemaFile("schema.prisma", PRISMA_SHOP).entities,
      );
    render();
    fireEvent.change(screen.getByTestId("synth-mask-entity"), {
      target: { value: "user" },
    });
    const file = new File(
      ["id,email,phone\n1,real.person@corp.com,+15551234567\n"],
      "users.csv",
      { type: "text/csv" },
    );
    fireEvent.change(screen.getByTestId("synth-mask-input"), {
      target: { files: [file] },
    });
    const result = await screen.findByTestId("synth-mask-result");
    expect(
      within(result).queryByText("real.person@corp.com"),
    ).not.toBeInTheDocument();
    expect(
      within(result).getByTestId("synth-preview-table"),
    ).toBeInTheDocument();
    expect(
      within(result).getByTestId("synth-mask-download-csv"),
    ).toBeInTheDocument();
  });

  it("imports sample rows from disk, learns the table without keeping personal values, and tells the agent", async () => {
    const postResult = vi.fn();
    renderWithProviders(
      <SynthWorkbench
        projectId={projectId}
        postResult={postResult}
        onGenerate={vi.fn()}
        busy={false}
      />,
    );
    const csv =
      "id,contact,plan\n1,ann@corp.com,gold\n2,bob@corp.com,free\n3,cy@corp.com,gold\n4,dee@corp.com,free\n5,eve@corp.com,gold\n";
    fireEvent.change(screen.getByTestId("synth-import-input"), {
      target: { files: [new File([csv], "members.csv", { type: "text/csv" })] },
    });
    await waitFor(() =>
      expect(
        useSynthStudioStore.getState().projects[projectId].model.entities,
      ).toHaveLength(1),
    );
    expect(screen.getByTestId("synth-import-note")).toBeInTheDocument();
    const entity =
      useSynthStudioStore.getState().projects[projectId].model.entities[0];
    expect(entity.fields.find((f) => f.name === "contact")?.semantic).toBe(
      "email",
    );
    expect(JSON.stringify(entity)).not.toContain("ann@corp.com");
    expect(postResult).toHaveBeenCalledTimes(1);
    expect(postResult.mock.calls[0][0]).toContain(
      '"status":"imported_by_user"',
    );
  });

  it("adds a requirements document: the model, the coverage and a receipt for the agent", async () => {
    const postResult = vi.fn();
    renderWithProviders(
      <SynthWorkbench
        projectId={projectId}
        postResult={postResult}
        onGenerate={vi.fn()}
        busy={false}
      />,
    );
    expect(screen.getByTestId("synth-documents")).toBeInTheDocument();
    const brd = [
      "BR-1: Each customer can have many orders.",
      "BR-2: The order total must be between 1 and 999.",
      "BR-3: Orders are archived after a year.",
    ].join("\n");
    const file = new File([brd], "orders-brd.md", { type: "text/markdown" });
    await act(async () => {
      fireEvent.change(screen.getByTestId("synth-documents-input"), {
        target: { files: [file] },
      });
    });
    await waitFor(() =>
      expect(
        screen.getByTestId("synth-document-orders_brd"),
      ).toBeInTheDocument(),
    );
    const project = useSynthStudioStore.getState().projects[projectId];
    expect(project.model.entities.map((e) => e.id).sort()).toEqual([
      "customer",
      "order",
    ]);
    // Two of three requirements are in the model; BR-3 is the gap.
    expect(
      within(screen.getByTestId("synth-coverage")).getByRole("progressbar"),
    ).toHaveAttribute("aria-valuenow", "67");
    const gaps = within(
      screen.getByTestId("synth-coverage-list"),
    ).getAllByTestId("synth-requirement");
    expect(gaps.map((g) => g.getAttribute("data-covered"))).toEqual(["false"]);
    expect(String(postResult.mock.calls[0][0])).toContain(
      "document_added_by_user",
    );
  });

  describe("live log clock", () => {
    const originalTz = process.env.TZ;
    afterEach(() => {
      process.env.TZ = originalTz;
      __resetActiveStoreForTests();
      useEventStore.getState().clearEvents();
    });

    it("shows studio entries and a hosted agent-server's naive event timestamps on one clock", () => {
      // Arrange: a viewer outside UTC, a hosted (UTC) agent-server, one studio
      // log entry (zoned ISO) and one tool event four seconds later (naive).
      process.env.TZ = "America/Chicago";
      setRegisteredBackends([
        {
          id: "hosted",
          name: "Hosted",
          host: "https://neo-agent-server.fly.dev",
          apiKey: "",
          kind: "local",
        },
      ]);
      setActiveSelection({ backendId: "hosted" });
      useSynthStudioStore.getState().appendLog(projectId, {
        id: "log-1",
        level: "info",
        text: "Read pasted-requirements.md",
        at: "2026-12-14T21:16:27.000Z",
      });
      useEventStore.getState().addEvent({
        id: "ev-describe",
        timestamp: "2026-12-14T21:16:31.000000",
        source: "agent",
        tool_name: "synth_control",
        tool_call_id: "call-1",
        thought: [],
        action: { kind: "SynthControlAction", command: "describe" },
      } as unknown as OHEvent);

      // Act
      render();

      // Assert: both lines read 15:16 local, in order.
      const lines = within(screen.getByTestId("synth-live-log"))
        .getAllByRole("listitem")
        .map((li) => li.textContent);
      expect(lines).toEqual([
        "15:16:27Read pasted-requirements.md",
        "15:16:31synth describe",
      ]);
    });
  });

  // BF-413 (same blind spot as Neo ME): a model call that never answers left
  // only the rotating "thinking" phrase on screen for up to half an hour.
  it("says what the agent waits on after five quiet minutes of thinking", () => {
    vi.useFakeTimers();
    useConversationStateStore.setState({
      execution_status: ExecutionStatus.RUNNING,
    });
    try {
      render();
      expect(
        screen.queryByTestId("synth-quiet-notice"),
      ).not.toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(5 * 60_000 + 1_000);
      });

      expect(screen.getByTestId("synth-quiet-notice")).toHaveAttribute(
        "data-waiting-on",
        "model",
      );
    } finally {
      useConversationStateStore.setState({ execution_status: null });
      vi.useRealTimers();
    }
  });
});
