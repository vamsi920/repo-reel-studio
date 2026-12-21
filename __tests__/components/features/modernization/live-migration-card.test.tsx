import { act, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithProviders } from "test-utils";
import { LiveMigrationCard } from "#/components/features/modernization/studio/live-migration-card";
import { useConversationStateStore } from "#/stores/conversation-state-store";
import { ExecutionStatus } from "#/types/agent-server/core/base/common";
import { useModernizationStudioStore } from "#/stores/modernization-studio-store";

vi.mock("#/hooks/use-live-conversation-metrics", () => ({
  useLiveConversationMetrics: () => ({
    cost: 1,
    usage: { prompt_tokens: 1_500_000, completion_tokens: 89_000 },
    max_budget_per_task: null,
  }),
}));

const stream = vi.hoisted(() => ({ connectionState: "OPEN" }));
vi.mock("#/contexts/conversation-websocket-context", () => ({
  useConversationWebSocket: () => stream,
}));

afterEach(() => {
  stream.connectionState = "OPEN";
  vi.useRealTimers();
});

it("shows tokens in millions, like the rest of the app", () => {
  const project = useModernizationStudioStore.getState().createProject({
    name: "app",
    source: { kind: "folder", name: "/work/app" },
  });

  renderWithProviders(<LiveMigrationCard project={project} />);

  expect(screen.getByTestId("neome-stat-tokens")).toHaveTextContent("1.6M");
});

it("says when the page is cut off, and how long a running agent has been quiet", () => {
  vi.useFakeTimers();
  useConversationStateStore.setState({
    execution_status: ExecutionStatus.RUNNING,
  });
  const project = useModernizationStudioStore.getState().createProject({
    name: "app",
    source: { kind: "folder", name: "/work/app" },
  });

  const { rerender } = renderWithProviders(
    <LiveMigrationCard project={project} />,
  );
  expect(screen.queryByTestId("neome-disconnected-notice")).toBeNull();
  expect(screen.queryByTestId("neome-quiet-notice")).toBeNull();

  act(() => void vi.advanceTimersByTime(3 * 60_000));
  expect(screen.getByTestId("neome-quiet-notice")).toBeInTheDocument();

  stream.connectionState = "CLOSED";
  rerender(<LiveMigrationCard project={{ ...project }} />);
  expect(screen.getByTestId("neome-disconnected-notice")).toBeInTheDocument();
});
