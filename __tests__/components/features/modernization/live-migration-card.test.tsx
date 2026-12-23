import { screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { renderWithProviders } from "test-utils";
import { LiveMigrationCard } from "#/components/features/modernization/studio/live-migration-card";
import { useModernizationStudioStore } from "#/stores/modernization-studio-store";

vi.mock("#/hooks/use-live-conversation-metrics", () => ({
  useLiveConversationMetrics: () => ({
    cost: 1,
    usage: { prompt_tokens: 1_500_000, completion_tokens: 89_000 },
    max_budget_per_task: null,
  }),
}));

it("shows tokens in millions, like the rest of the app", () => {
  const project = useModernizationStudioStore.getState().createProject({
    name: "app",
    source: { kind: "folder", name: "/work/app" },
  });

  renderWithProviders(<LiveMigrationCard project={project} />);

  expect(screen.getByTestId("neome-stat-tokens")).toHaveTextContent("1.6M");
});

// BF-411: the headline kept "Scaffold · ..." after the project was Done.
it("says the migration is done instead of naming the last active step", () => {
  const store = useModernizationStudioStore.getState();
  const created = store.createProject({
    name: "app",
    source: { kind: "folder", name: "/work/app" },
  });
  store.setPlan(
    created.id,
    [
      {
        id: "s1",
        phase: "scaffold",
        title: "Create the new app",
        status: "done",
      },
    ] as never,
    "s1",
  );
  store.setStatus(created.id, "done");
  const project = useModernizationStudioStore.getState().projects[created.id];

  renderWithProviders(<LiveMigrationCard project={project} />);

  const headline = screen.getByTestId("neome-live-headline");
  expect(headline).toHaveTextContent("NEOME$STATUS_DONE");
  expect(headline).not.toHaveTextContent("Create the new app");
});
