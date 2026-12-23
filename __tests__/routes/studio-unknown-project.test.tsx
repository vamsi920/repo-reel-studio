import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRoutesStub } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders, useParamsMock } from "test-utils";
import ModernizeScreen from "#/routes/modernize";
import SynthScreen from "#/routes/synth";
import TestingScreen from "#/routes/testing";
import { useModernizationStudioStore } from "#/stores/modernization-studio-store";
import {
  useSynthStudioStore,
  type SynthRun,
} from "#/stores/synth-studio-store";
import { useTestStudioStore } from "#/stores/test-studio-store";
import { TEST_CONTROL_TOOL_NAME } from "#/constants/test-control";
import * as conversationMutations from "#/hooks/mutation/conversation-mutation-utils";

// Like the global mock, but interpolation values are shown so counts on the
// project cards can be asserted.
vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en", exists: () => false },
  }),
}));

describe("studio route with an unknown project id", () => {
  it.each([
    { base: "/modernize", Screen: ModernizeScreen, testId: "neome-missing" },
    { base: "/synth", Screen: SynthScreen, testId: "synth-missing" },
    { base: "/testing", Screen: TestingScreen, testId: "testing-missing" },
  ])(
    "$base/<unknown> shows a not-found panel that leads back to the list",
    async ({ base, Screen, testId }) => {
      // Arrange
      const user = userEvent.setup();
      useParamsMock.mockReturnValue({
        projectId: "does-not-exist",
      } as unknown as { conversationId: string });
      const Stub = createRoutesStub([
        { path: `${base}/:projectId`, Component: Screen },
        { path: base, Component: () => <div data-testid="studio-list" /> },
      ]);
      renderWithProviders(<Stub initialEntries={[`${base}/does-not-exist`]} />);

      // Act
      const missing = await screen.findByTestId(testId);
      await user.click(within(missing).getByTestId("module-error-list"));

      // Assert
      expect(await screen.findByTestId("studio-list")).toBeInTheDocument();
    },
  );
});

// BF-34: the trash icon sat next to Open and deleted a project on one click.
describe("studio project list delete", () => {
  const STUDIOS = [
    {
      base: "/modernize",
      Screen: ModernizeScreen,
      store: useModernizationStudioStore,
      removeId: "neome-remove",
    },
    {
      base: "/synth",
      Screen: SynthScreen,
      store: useSynthStudioStore,
      removeId: "synth-remove",
    },
    {
      base: "/testing",
      Screen: TestingScreen,
      store: useTestStudioStore,
      removeId: "testing-remove",
    },
  ];

  beforeEach(() => {
    useModernizationStudioStore.getState().reset();
    useSynthStudioStore.getState().reset();
    useTestStudioStore.getState().reset();
  });

  const renderList = (
    base: string,
    Screen: (typeof STUDIOS)[number]["Screen"],
  ) => {
    useParamsMock.mockReturnValue({} as unknown as { conversationId: string });
    const Stub = createRoutesStub([{ path: base, Component: Screen }]);
    renderWithProviders(<Stub initialEntries={[base]} />);
  };

  it("counts a project's steps without the skipped ones, as its live card does", async () => {
    const store = useModernizationStudioStore.getState();
    const { id } = store.createProject({
      name: "shop",
      source: { kind: "folder", name: "/work/shop" },
    });
    store.setPlan(
      id,
      [
        { id: "a", phase: "specify", title: "Spec", status: "done" },
        { id: "b", phase: "migrate", title: "Port", status: "pending" },
        { id: "c", phase: "data", title: "Data", status: "skipped" },
      ],
      null,
    );

    renderList("/modernize", ModernizeScreen);

    expect(await screen.findByText("1/2")).toBeInTheDocument();
  });

  // BF-237: a project nobody had looked into yet read "0/0 · 0 discovered
  // stack".
  it("counts a modernization project's stack only once one was discovered", async () => {
    const store = useModernizationStudioStore.getState();
    const source = { kind: "folder", name: "/work/shop" } as const;
    const fresh = store.createProject({ name: "fresh", source });
    const known = store.createProject({ name: "known", source });
    store.upsertComponents(known.id, [
      {
        id: "web",
        name: "Flask",
        kind: "backend",
        evidence: ["app.py"],
        at: "2026-12-17T00:00:00.000Z",
      },
    ]);

    renderList("/modernize", ModernizeScreen);

    expect(
      await screen.findByTestId(`neome-project-${known.id}`),
    ).toHaveTextContent("NEOME$STACK_TITLE: 1");
    const card = screen.getByTestId(`neome-project-${fresh.id}`);
    expect(card).not.toHaveTextContent(/STACK_TITLE/i);
    expect(card).not.toHaveTextContent("0");
  });

  // BF-281: the card counted the studio-run mutation proof as a suite, so it
  // said 4 where the workbench's Suites tile said 3.
  it("counts a test project's suites the way its workbench does", async () => {
    // Arrange
    const store = useTestStudioStore.getState();
    const { id } = store.createProject({
      name: "shop",
      source: { kind: "folder", name: "/work/shop" },
    });
    const suite = (suiteId: string, command: string) => ({
      id: suiteId,
      kind: "unit" as const,
      name: suiteId,
      command,
      results: [],
      origin: "agent" as const,
    });
    store.upsertSuites(id, [
      suite("unit", "node --test"),
      suite("api", "node api.test.mjs"),
      suite("prove", `${TEST_CONTROL_TOOL_NAME} prove`),
    ]);

    // Act
    renderList("/testing", TestingScreen);

    // Assert
    expect(
      await screen.findByTestId(`testing-project-${id}`),
    ).toHaveTextContent(/"suites":2/);
  });

  // BF-241: the card said "Ready" although the newest run failed its checks.
  it.each([
    { ok: false, label: "SYNTH$INVALID" },
    { ok: true, label: "SYNTH$STATUS_READY" },
  ])(
    "labels a synth project $label when its newest run's checks passed: $ok",
    async ({ ok, label }) => {
      const store = useSynthStudioStore.getState();
      const { id } = store.createProject({
        name: "shop",
        source: { kind: "folder", name: "/work/shop" },
      });
      const run = (runId: string, passed: boolean): SynthRun => ({
        id: runId,
        scenarioId: "smoke",
        scenarioName: "Smoke",
        seed: 1,
        modelHash: "hash",
        formats: ["json"],
        startedAt: "2026-12-17T00:00:00.000Z",
        finishedAt: "2026-12-17T00:00:01.000Z",
        rowsTotal: 5,
        rowsPerEntity: {},
        edgeRowsPerEntity: {},
        validation: {
          ok: passed,
          checksTotal: 4,
          checksPassed: passed ? 4 : 3,
          failed: [],
        },
        warnings: [],
        writtenFiles: [],
        preview: {},
        triggeredBy: "user",
      });
      store.addRun(id, run("older", !ok));
      store.addRun(id, run("newest", ok));
      store.setStatus(id, "ready");

      renderList("/synth", SynthScreen);

      expect(
        await screen.findByTestId(`synth-project-${id}`),
      ).toHaveTextContent(label);
    },
  );

  it.each(STUDIOS)(
    "$base keeps the project when the confirm step is cancelled or dismissed",
    async ({ base, Screen, store, removeId }) => {
      // Arrange
      const user = userEvent.setup();
      const { id } = store.getState().createProject({
        name: "shop",
        source: { kind: "folder", name: "/work/shop" },
      });
      renderList(base, Screen);

      // Act + Assert: the trash only asks
      await user.click(await screen.findByTestId(`${removeId}-${id}`));
      expect(screen.getByTestId("project-delete-confirm")).toBeInTheDocument();
      expect(store.getState().projects[id]).toBeDefined();

      await user.click(screen.getByTestId("project-delete-cancel"));
      expect(screen.queryByTestId("project-delete-confirm")).toBeNull();

      await user.click(screen.getByTestId(`${removeId}-${id}`));
      await user.keyboard("{Escape}");
      expect(screen.queryByTestId("project-delete-confirm")).toBeNull();
      expect(store.getState().projects[id]).toBeDefined();
    },
  );

  it.each(STUDIOS)(
    "$base deletes the project once the user confirms",
    async ({ base, Screen, store, removeId }) => {
      // Arrange
      const user = userEvent.setup();
      const { id } = store.getState().createProject({
        name: "shop",
        source: { kind: "folder", name: "/work/shop" },
      });
      renderList(base, Screen);

      // Act
      await user.click(await screen.findByTestId(`${removeId}-${id}`));
      await user.click(screen.getByTestId("project-delete-confirm-button"));

      // Assert
      expect(store.getState().projects[id]).toBeUndefined();
    },
  );

  // @spec BF-415: the agent of a deleted project kept running and spending,
  // with no studio page left to stop it.
  it.each(STUDIOS)(
    "$base stops the project's agent when the project is deleted",
    async ({ base, Screen, store, removeId }) => {
      const pause = vi
        .spyOn(conversationMutations, "pauseConversation")
        .mockRejectedValue(new Error("server is restarting"));
      const user = userEvent.setup();
      const { id } = store.getState().createProject({
        name: "shop",
        source: { kind: "folder", name: "/work/shop" },
      });
      store.getState().setConversationId(id, "conv-1");
      renderList(base, Screen);

      await user.click(await screen.findByTestId(`${removeId}-${id}`));
      expect(pause).not.toHaveBeenCalled();
      await user.click(screen.getByTestId("project-delete-confirm-button"));

      expect(pause).toHaveBeenCalledExactlyOnceWith("conv-1");
      // A stop that fails never brings the project back.
      expect(store.getState().projects[id]).toBeUndefined();
      pause.mockRestore();
    },
  );
});
