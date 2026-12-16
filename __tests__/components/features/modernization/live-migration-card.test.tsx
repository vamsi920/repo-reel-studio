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
