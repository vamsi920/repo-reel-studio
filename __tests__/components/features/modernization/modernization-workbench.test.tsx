import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test-utils";
import { ModernizationWorkbench } from "#/components/features/modernization/studio/modernization-workbench";
import {
  useModernizationStudioStore,
  type ChoiceQuestion,
} from "#/stores/modernization-studio-store";
import { useConversationStateStore } from "#/stores/conversation-state-store";
import { ExecutionStatus } from "#/types/agent-server/core/base/common";
import { useEventStore } from "#/stores/use-event-store";

// The live box reads conversation metrics through the websocket/query
// stack; this suite is about ordering, so it renders a stand-in.
vi.mock(
  "#/components/features/modernization/studio/live-migration-card",
  () => ({ LiveMigrationCard: () => <div data-testid="neome-live" /> }),
);

function question(
  id: string,
  at: string,
  status: ChoiceQuestion["status"],
): ChoiceQuestion {
  return {
    id,
    title: id,
    kind: "single",
    options: [
      { id: "fastapi", label: "FastAPI", description: "FastAPI" },
      { id: "flask", label: "Flask", description: "Keep Flask" },
    ],
    allowOther: false,
    status,
    selected: status === "answered" ? ["fastapi"] : [],
    at,
  };
}

describe("ModernizationWorkbench", () => {
  let projectId: string;
  beforeEach(() => {
    const store = useModernizationStudioStore.getState();
    store.reset();
    projectId = store.createProject({
      name: "app",
      source: { kind: "folder", name: "/work/app" },
    }).id;
    store.askQuestion(
      projectId,
      question("backend", "2026-10-20T10:00:00Z", "answered"),
    );
    store.askQuestion(
      projectId,
      question("frontend", "2026-10-20T10:05:00Z", "open"),
    );
    store.askQuestion(
      projectId,
      question("database", "2026-10-20T10:02:00Z", "answered"),
    );
    store.requestApproval(projectId, {
      id: "go",
      what: "Start building",
      status: "approved",
      at: "2026-10-20T10:03:00Z",
    });
  });

  it("puts status first and decisions in the order they were asked, newest open one last", () => {
    renderWithProviders(
      <ModernizationWorkbench
        projectId={projectId}
        postResult={vi.fn()}
        onStart={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onContinue={vi.fn()}
        busy={false}
      />,
    );

    const order = Array.from(
      screen
        .getByTestId("neome-workbench-scroll")
        .querySelectorAll("[data-card-key]"),
    ).map((el) => el.getAttribute("data-card-key"));

    expect(order).toEqual([
      "live",
      "plan",
      "stack",
      "question-backend",
      "question-database",
      "approval-go",
      "question-frontend",
    ]);
  });

  it("hides an option description that only repeats its label", () => {
    renderWithProviders(
      <ModernizationWorkbench
        projectId={projectId}
        postResult={vi.fn()}
        onStart={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onContinue={vi.fn()}
        busy={false}
      />,
    );

    const open = screen.getByTestId("neome-question-frontend");
    expect(open.textContent).toContain("Keep Flask");
    expect(open.textContent?.match(/FastAPI/g)).toHaveLength(1);
  });

  it("is ready to type once Something else is picked, and dims that tile when another answer won", () => {
    useModernizationStudioStore.getState().askQuestion(projectId, {
      ...question("cache", "2026-10-20T10:06:00Z", "open"),
      allowOther: true,
    });
    renderWithProviders(
      <ModernizationWorkbench
        projectId={projectId}
        postResult={vi.fn()}
        onStart={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onContinue={vi.fn()}
        busy={false}
      />,
    );

    fireEvent.click(screen.getByTestId("neome-option-cache-other"));
    expect(screen.getByTestId("neome-other-cache")).toHaveFocus();

    fireEvent.click(screen.getByTestId("neome-option-cache-flask"));
    fireEvent.click(screen.getByTestId("neome-confirm-cache"));
    expect(
      screen.getByTestId("neome-option-cache-other").parentElement,
    ).toHaveClass("opacity-50");
  });

  it("returns to the live box once the last waiting card is answered", () => {
    vi.useFakeTimers();
    const scrolled: (string | null)[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function scrollIntoView() {
      scrolled.push(
        (this as Element)
          .closest("[data-card-key]")
          ?.getAttribute("data-card-key") ?? null,
      );
    };
    try {
      renderWithProviders(
        <ModernizationWorkbench
          projectId={projectId}
          postResult={vi.fn()}
          onStart={vi.fn()}
          onPause={vi.fn()}
          onResume={vi.fn()}
          onContinue={vi.fn()}
          busy={false}
        />,
      );
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(scrolled.at(-1)).toBe("question-frontend");

      act(() => {
        useModernizationStudioStore
          .getState()
          .answerQuestion(projectId, "frontend", ["fastapi"]);
      });
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(scrolled.at(-1)).toBe("live");
    } finally {
      Element.prototype.scrollIntoView = original;
      vi.useRealTimers();
    }
  });
});

describe("PlanCard when the run has stopped mid-plan", () => {
  let projectId: string;
  beforeEach(() => {
    vi.useFakeTimers();
    const store = useModernizationStudioStore.getState();
    store.reset();
    projectId = store.createProject({
      name: "app",
      source: { kind: "folder", name: "/work/app" },
    }).id;
    store.setPlan(
      projectId,
      [{ id: "m", phase: "migrate", title: "Port", status: "pending" }],
      "m",
    );
    store.setStatus(projectId, "migrating");
  });
  afterEach(() => {
    vi.useRealTimers();
    useConversationStateStore.setState({ execution_status: null });
    useEventStore.getState().clearEvents();
  });

  function renderPlan(onContinue = vi.fn()) {
    renderWithProviders(
      <ModernizationWorkbench
        projectId={projectId}
        postResult={vi.fn()}
        onStart={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onContinue={onContinue}
        busy={false}
      />,
    );
    return onContinue;
  }

  it("says the run stopped after a model error and Continue sets it going", () => {
    useConversationStateStore.setState({
      execution_status: ExecutionStatus.ERROR,
    });
    const onContinue = renderPlan();
    act(() => {
      vi.advanceTimersByTime(16_000);
    });

    expect(screen.getByTestId("neome-stopped-notice")).toBeInTheDocument();
    expect(screen.queryByTestId("neome-pause")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("neome-continue"));
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it("offers Pause, not Continue, while the agent is working", () => {
    useConversationStateStore.setState({
      execution_status: ExecutionStatus.RUNNING,
    });
    renderPlan();
    act(() => {
      vi.advanceTimersByTime(16_000);
    });

    expect(screen.queryByTestId("neome-continue")).not.toBeInTheDocument();
    expect(screen.getByTestId("neome-pause")).toBeInTheDocument();
  });

  // break/fix 2026-12-28, seen live: specify and characterize run under
  // "planned" and the agent ran commands there with no Pause on offer.
  it("offers Pause while the agent works on a step before Start migration", () => {
    const store = useModernizationStudioStore.getState();
    store.setPlan(
      projectId,
      [{ id: "c", phase: "characterize", title: "Parity", status: "active" }],
      "c",
    );
    store.setStatus(projectId, "planned");
    useConversationStateStore.setState({
      execution_status: ExecutionStatus.RUNNING,
    });

    renderPlan();

    expect(screen.getByTestId("neome-pause")).toBeInTheDocument();
  });

  // Seen live on a narrow window: the agent asked in the chat and the studio
  // tab only said "Waiting for the agent".
  it("says the agent asked in the chat and opens the chat on a narrow screen", () => {
    useConversationStateStore.setState({
      execution_status: ExecutionStatus.FINISHED,
    });
    useEventStore.getState().addEvent({
      id: "q",
      timestamp: "2026-12-28T05:32:00Z",
      source: "agent",
      llm_message: {
        role: "assistant",
        content: [{ type: "text", text: "Shall I go ahead with the plan?" }],
      },
    } as never);
    const onShowChat = vi.fn();
    renderWithProviders(
      <ModernizationWorkbench
        projectId={projectId}
        postResult={vi.fn()}
        onStart={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onContinue={vi.fn()}
        busy={false}
        onShowChat={onShowChat}
      />,
    );
    act(() => {
      vi.advanceTimersByTime(2_000);
    });

    fireEvent.click(screen.getByTestId("studio-show-chat"));
    expect(onShowChat).toHaveBeenCalledTimes(1);
  });
  // BF-413: a model call that never answers keeps the run "running" for up to
  // 5 minutes per try (6 tries) with nothing on screen but the working motion.
  it("says when a running migration has shown no activity for five minutes", () => {
    useConversationStateStore.setState({
      execution_status: ExecutionStatus.RUNNING,
    });
    renderPlan();
    act(() => {
      vi.advanceTimersByTime(4 * 60_000);
    });
    expect(screen.queryByTestId("neome-quiet-notice")).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(61_000);
    });
    const notice = screen.getByTestId("neome-quiet-notice");
    expect(notice).toHaveAttribute("data-waiting-on", "model");
    expect(screen.getByTestId("neome-pause")).toBeInTheDocument();
  });

  it("names a long command instead of the model when a command has not answered", () => {
    useConversationStateStore.setState({
      execution_status: ExecutionStatus.RUNNING,
    });
    renderPlan();
    act(() => {
      vi.advanceTimersByTime(3 * 60_000);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const command: any = {
        id: "act-1",
        timestamp: "2026-12-23T10:00:00Z",
        source: "agent",
        kind: "ActionEvent",
        action: { kind: "TerminalAction", command: "npm install" },
        tool_name: "terminal",
        tool_call_id: "call-1",
        tool_call: { id: "call-1", name: "terminal", arguments: {} },
        llm_response_id: "resp-1",
        thought: [],
      };
      useEventStore.getState().addEvent(command);
    });
    // The new event is activity: the clock starts again from it.
    act(() => {
      vi.advanceTimersByTime(3 * 60_000);
    });
    expect(screen.queryByTestId("neome-quiet-notice")).not.toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(2 * 60_000 + 1_000);
    });
    expect(screen.getByTestId("neome-quiet-notice")).toHaveAttribute(
      "data-waiting-on",
      "command",
    );
  });

  // BF-414: Pause cannot cut a model call or command short; until it ends the
  // run keeps going, and a Resume clicked meanwhile only queues a message.
  it("says Pausing, not Resume, while a paused project's run is still going", () => {
    useModernizationStudioStore.getState().setStatus(projectId, "paused");
    useConversationStateStore.setState({
      execution_status: ExecutionStatus.RUNNING,
    });
    renderPlan();

    expect(screen.getByTestId("neome-pausing-notice")).toBeInTheDocument();
    expect(screen.queryByTestId("neome-resume")).not.toBeInTheDocument();

    act(() => {
      useConversationStateStore.setState({
        execution_status: ExecutionStatus.PAUSED,
      });
    });
    expect(
      screen.queryByTestId("neome-pausing-notice"),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("neome-resume")).toBeInTheDocument();
  });

  it("counts the quiet time from the newest event when a reload loads history", () => {
    vi.setSystemTime(new Date("2026-12-23T12:00:00Z"));
    // After a reload the history arrives before the run's status does.
    renderPlan();
    act(() => {
      // History of a run that last did something six minutes ago.
      for (const [id, at] of [
        ["m-1", "2026-12-23T11:50:00Z"],
        ["m-2", "2026-12-23T11:54:00Z"],
      ]) {
        useEventStore.getState().addEvent({
          id,
          timestamp: at,
          source: "user",
          kind: "MessageEvent",
          llm_message: { role: "user", content: [] },
        } as unknown as Parameters<
          ReturnType<typeof useEventStore.getState>["addEvent"]
        >[0]);
      }
    });
    // The state snapshot sent when the socket reconnects is not activity.
    act(() => {
      useEventStore.getState().addEvent({
        id: "state-1",
        timestamp: "2026-12-23T12:00:00Z",
        source: "environment",
        kind: "ConversationStateUpdateEvent",
        key: "full_state",
        value: {},
      } as unknown as Parameters<
        ReturnType<typeof useEventStore.getState>["addEvent"]
      >[0]);
    });
    // One render saw both history events: a batch, timed by the newest one.
    act(() => {
      useConversationStateStore.setState({
        execution_status: ExecutionStatus.RUNNING,
      });
    });
    act(() => {
      vi.advanceTimersByTime(15_000);
    });
    expect(screen.getByTestId("neome-quiet-notice")).toBeInTheDocument();
  });

  it("times a live event by its arrival, so a server clock running behind raises no notice", () => {
    vi.setSystemTime(new Date("2026-12-23T12:00:00Z"));
    useConversationStateStore.setState({
      execution_status: ExecutionStatus.RUNNING,
    });
    renderPlan();
    const add = (event: Record<string, unknown>) =>
      act(() => {
        useEventStore
          .getState()
          .addEvent(
            event as unknown as Parameters<
              ReturnType<typeof useEventStore.getState>["addEvent"]
            >[0],
          );
      });
    // Stats after a model call, then the agent's next message, both stamped
    // ten minutes behind the browser's clock.
    add({
      id: "state-1",
      timestamp: "2026-12-23T11:50:00Z",
      source: "environment",
      kind: "ConversationStateUpdateEvent",
      key: "stats",
      value: {},
    });
    add({
      id: "m-1",
      timestamp: "2026-12-23T11:50:01Z",
      source: "agent",
      kind: "MessageEvent",
      llm_message: { role: "assistant", content: [] },
    });
    act(() => {
      vi.advanceTimersByTime(30_000);
    });

    expect(screen.queryByTestId("neome-quiet-notice")).not.toBeInTheDocument();
  });
});
