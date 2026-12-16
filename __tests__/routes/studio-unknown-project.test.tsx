import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRoutesStub } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";
import { renderWithProviders, useParamsMock } from "test-utils";
import ModernizeScreen from "#/routes/modernize";
import SynthScreen from "#/routes/synth";
import TestingScreen from "#/routes/testing";
import { useModernizationStudioStore } from "#/stores/modernization-studio-store";
import { useSynthStudioStore } from "#/stores/synth-studio-store";
import { useTestStudioStore } from "#/stores/test-studio-store";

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

    expect(await screen.findByText(/^1\/2 · /)).toBeInTheDocument();
  });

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
});
