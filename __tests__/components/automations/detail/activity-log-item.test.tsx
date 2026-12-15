import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";

import { ActivityLogItem } from "#/components/features/automations/detail/activity-log-item";
import {
  AutomationRunStatus,
  type Automation,
  type AutomationRun,
} from "#/types/automation";
import { buildProactivationPrompt } from "#/utils/proactivation-prompt";
import {
  __resetActiveStoreForTests,
  setActiveSelection,
  setRegisteredBackends,
} from "#/api/backend-registry/active-store";
import { ActiveBackendProvider } from "#/contexts/active-backend-context";
import type { Backend } from "#/api/backend-registry/types";
import { I18nKey } from "#/i18n/declaration";
import AutomationService from "#/api/automation-service/automation-service.api";
import EventService from "#/api/event-service/event-service.api";
import AutomationPolicyService from "#/api/automation-policy-service";
import { withDeliveryContract } from "#/lib/automation/delivery-contract";

vi.mock("#/api/automation-service/automation-service.api", () => ({
  default: {
    cancelAutomationRun: vi.fn(),
  },
}));

vi.mock("#/api/event-service/event-service.api", () => ({
  default: { searchEvents: vi.fn() },
}));

vi.mock("#/api/automation-policy-service", () => ({
  default: { get: vi.fn().mockResolvedValue({ policies: {}, guard: {} }) },
}));

vi.mock("#/utils/custom-toast-handlers", () => ({
  displayErrorToast: vi.fn(),
}));

// In tests the i18n backend doesn't resolve translation values, so the
// aria-label resolves to the raw key string. Match it explicitly.
const LOGS_BUTTON_NAME = (name: string) =>
  name.includes(I18nKey.AUTOMATIONS$DETAIL$LOGS_VIEW);

// The modal is wired to react-query + the conversation lookup. The
// ActivityLogItem tests focus on the trigger button; we mock the modal so
// they don't need to bring up the entire query stack.
vi.mock("#/components/features/automations/detail/run-logs-modal", () => ({
  RunLogsModal: ({
    isOpen,
    onClose,
    bashCommandId,
  }: {
    isOpen: boolean;
    onClose: () => void;
    bashCommandId: string | null;
  }) =>
    isOpen ? (
      <div data-testid="logs-modal" data-bash-command-id={bashCommandId}>
        <button type="button" onClick={onClose}>
          close
        </button>
      </div>
    ) : null,
}));

const localBackend: Backend = {
  id: "local-1",
  name: "Local 1",
  host: "http://localhost:8000",
  apiKey: "k",
  kind: "local",
};

function makeRun(overrides: Partial<AutomationRun> = {}): AutomationRun {
  return {
    id: "run-1",
    status: AutomationRunStatus.COMPLETED,
    conversation_id: "conv-1",
    bash_command_id: "cmd-1",
    error_detail: null,
    started_at: "2026-01-01T10:00:00Z",
    completed_at: "2026-01-01T10:02:00Z",
    ...overrides,
  };
}

function renderItem(run: AutomationRun, automation?: Automation) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ActiveBackendProvider>
        <MemoryRouter>
          <ActivityLogItem run={run} automation={automation} />
        </MemoryRouter>
      </ActiveBackendProvider>
    </QueryClientProvider>,
  );
}

function makeAutomation(overrides: Partial<Automation> = {}): Automation {
  return {
    id: "automation-1",
    name: "Test automation",
    trigger: { type: "cron", schedule: "0 9 * * *" },
    enabled: true,
    prompt: "Do the thing.",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("ActivityLogItem — logs button", () => {
  beforeEach(() => {
    __resetActiveStoreForTests();
    setRegisteredBackends([localBackend]);
    setActiveSelection({ backendId: localBackend.id });
  });

  afterEach(() => {
    __resetActiveStoreForTests();
  });

  it("renders a logs button when the run has a bash_command_id", () => {
    renderItem(makeRun());
    // Use the short tooltip label to find the button.
    expect(
      screen.getByRole("button", { name: LOGS_BUTTON_NAME }),
    ).toBeInTheDocument();
  });

  it("does not render a logs button when bash_command_id is null", () => {
    renderItem(makeRun({ bash_command_id: null }));
    expect(
      screen.queryByRole("button", { name: LOGS_BUTTON_NAME }),
    ).not.toBeInTheDocument();
  });

  it("opens the logs modal when the button is clicked and passes the bash_command_id through", () => {
    renderItem(makeRun({ bash_command_id: "cmd-xyz" }));

    expect(screen.queryByTestId("logs-modal")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: LOGS_BUTTON_NAME }));

    const modal = screen.getByTestId("logs-modal");
    expect(modal).toBeInTheDocument();
    expect(modal.getAttribute("data-bash-command-id")).toBe("cmd-xyz");
  });

  it("renders the logs button inside the row link without breaking its href", () => {
    renderItem(makeRun({ conversation_id: "conv-abc" }));

    const link = screen.getByRole("link") as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("/conversations/conv-abc");
    // The button lives inside the link, so the click handler must
    // preventDefault + stopPropagation (implementation contract verified
    // by the modal-opens test above) to avoid following the link.
    expect(
      link.contains(screen.getByRole("button", { name: LOGS_BUTTON_NAME })),
    ).toBe(true);
  });
});

describe("ActivityLogItem — Conversation not created label", () => {
  beforeEach(() => {
    __resetActiveStoreForTests();
    setRegisteredBackends([localBackend]);
    setActiveSelection({ backendId: localBackend.id });
  });

  afterEach(() => {
    __resetActiveStoreForTests();
  });

  it("hides the 'Conversation not created' label while the run is Pending without a conversation", () => {
    // Arrange: a freshly-dispatched run that hasn't yet been linked to a
    // conversation by the backend. The label would falsely imply terminal
    // failure during this transient window.
    const run = makeRun({
      status: AutomationRunStatus.PENDING,
      conversation_id: null,
      bash_command_id: null,
    });

    // Act
    renderItem(run);

    // Assert
    expect(
      screen.queryByText((content) => content.includes("NO_CONVERSATION")),
    ).not.toBeInTheDocument();
  });

  it("shows the 'Conversation not created' label when the run has Failed without a conversation", () => {
    // Arrange: a run that reached a terminal state without ever creating a
    // conversation (e.g. sandbox provisioning error) — here the label is
    // accurate and useful.
    const run = makeRun({
      status: AutomationRunStatus.FAILED,
      conversation_id: null,
      bash_command_id: null,
      completed_at: "2026-01-01T10:00:30Z",
    });

    // Act
    renderItem(run);

    // Assert
    expect(
      screen.queryByText((content) => content.includes("NO_CONVERSATION")),
    ).toBeInTheDocument();
  });
});

describe("ActivityLogItem — timestamp fallback", () => {
  beforeEach(() => {
    __resetActiveStoreForTests();
    setRegisteredBackends([localBackend]);
    setActiveSelection({ backendId: localBackend.id });
  });

  afterEach(() => {
    __resetActiveStoreForTests();
    vi.useRealTimers();
  });

  it("renders the user's local time instead of the Unix epoch when started_at is unset on a Pending run", () => {
    // Arrange: the backend reports started_at as epoch-zero while a run is
    // still Pending. Pin "now" so the assertion is deterministic.
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-27T13:00:00Z"));
    const run = makeRun({
      status: AutomationRunStatus.PENDING,
      started_at: "1970-01-01T00:00:00Z",
      conversation_id: null,
      bash_command_id: null,
    });

    // Act
    const { container } = renderItem(run);

    // Assert: the row reflects the current clock, not 1970.
    expect(container.textContent).toContain("2026");
    expect(container.textContent).not.toContain("1970");
  });

  it("renders the backend-provided started_at unchanged when it is a valid timestamp", () => {
    // Arrange: pin "now" to a different year so we can prove the row uses
    // started_at rather than the fallback substitution.
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2030-01-01T00:00:00Z"));
    const run = makeRun({ started_at: "2027-03-15T09:00:00Z" });

    // Act
    const { container } = renderItem(run);

    // Assert
    expect(container.textContent).toContain("2027");
    expect(container.textContent).not.toContain("2030");
  });
});

describe("ActivityLogItem — run cost", () => {
  beforeEach(() => {
    __resetActiveStoreForTests();
    setRegisteredBackends([localBackend]);
    setActiveSelection({ backendId: localBackend.id });
  });

  afterEach(() => {
    __resetActiveStoreForTests();
  });

  it("shows the accumulated LLM cost reported for the run", () => {
    // Arrange
    const run = makeRun({ cost: 0.4213 });

    // Act
    renderItem(run);

    // Assert
    expect(screen.getByText("$0.4213")).toBeInTheDocument();
  });

  it("shows a measured zero cost instead of hiding it", () => {
    // Arrange: the service stores 0 only when the SDK reported a real
    // zero-cost run, so it must stay distinguishable from an unknown cost.
    const run = makeRun({ cost: 0 });

    // Act
    renderItem(run);

    // Assert
    expect(screen.getByText("$0.0000")).toBeInTheDocument();
  });

  // `null` is a run whose cost the service could not determine (cancelled,
  // watchdog timeout, or predating cost tracking); `undefined` is an
  // automation service too old to send the field at all. Neither has a cost
  // to show.
  it.each([
    ["null", null],
    ["undefined", undefined],
  ])("shows no cost when the reported cost is %s", (_label, cost) => {
    // Arrange
    const run = makeRun({ cost });

    // Act
    renderItem(run);

    // Assert
    expect(
      screen.queryByText((content) => content.startsWith("$")),
    ).not.toBeInTheDocument();
  });
});

describe("ActivityLogItem — rate-limited run failures", () => {
  beforeEach(() => {
    __resetActiveStoreForTests();
    setRegisteredBackends([localBackend]);
    setActiveSelection({ backendId: localBackend.id });
  });

  afterEach(() => {
    __resetActiveStoreForTests();
  });

  it("shows a quota-specific message instead of a bare Failed badge when the run hit the provider's rate limit", () => {
    // Arrange: the shape litellm actually reports for a Gemini daily-quota
    // rejection (see INC-4).
    const run = makeRun({
      status: AutomationRunStatus.FAILED,
      error_detail:
        'litellm.RateLimitError: geminiException - {"error":{"code":429,"message":"Quota exceeded for metric: generativelanguage.googleapis.com/generate_requests_per_model_per_day, limit: 250, model: gemini-3.1-pro","status":"RESOURCE_EXHAUSTED"}}',
    });

    // Act
    renderItem(run);

    // Assert
    expect(screen.getByTestId("run-rate-limit-failed")).toHaveTextContent(
      I18nKey.AUTOMATIONS$DETAIL$RATE_LIMIT_FAILED,
    );
    expect(
      screen.queryByTestId("run-status-icon-failed"),
    ).not.toBeInTheDocument();
  });

  it("keeps the plain Failed badge for a failure that isn't rate-limit related", () => {
    // Arrange
    const run = makeRun({
      status: AutomationRunStatus.FAILED,
      error_detail: "sandbox provisioning failed: connection refused",
    });

    // Act
    renderItem(run);

    // Assert
    expect(screen.getByTestId("run-status-icon-failed")).toBeInTheDocument();
    expect(
      screen.queryByTestId("run-rate-limit-failed"),
    ).not.toBeInTheDocument();
  });

  it("keeps the plain Failed badge when there is no error_detail at all", () => {
    // Arrange
    const run = makeRun({
      status: AutomationRunStatus.FAILED,
      error_detail: null,
    });

    // Act
    renderItem(run);

    // Assert
    expect(screen.getByTestId("run-status-icon-failed")).toBeInTheDocument();
    expect(
      screen.queryByTestId("run-rate-limit-failed"),
    ).not.toBeInTheDocument();
  });
});

describe("ActivityLogItem — cancel a stuck run", () => {
  beforeEach(() => {
    __resetActiveStoreForTests();
    setRegisteredBackends([localBackend]);
    setActiveSelection({ backendId: localBackend.id });
    vi.mocked(AutomationService.cancelAutomationRun).mockReset();
  });

  afterEach(() => {
    __resetActiveStoreForTests();
  });

  it("shows an error toast when cancelling a run fails", async () => {
    // Arrange — a rejected cancel call must still surface its own error.
    // `handleCancelClick` used to fire-and-forget via `mutation.mutate`,
    // which drops this call's `onError` if a second cancel call on the same
    // row starts before this one settles (react-query's mutation observer
    // keeps only the latest call's per-call callbacks).
    vi.mocked(AutomationService.cancelAutomationRun).mockRejectedValue(
      new Error("agent-server unreachable"),
    );
    const { displayErrorToast } = await import("#/utils/custom-toast-handlers");
    const user = userEvent.setup();
    const run = makeRun({ status: AutomationRunStatus.RUNNING });
    renderItem(run, makeAutomation());

    // Act
    await user.click(
      screen.getByRole("button", {
        name: I18nKey.AUTOMATIONS$DETAIL$CANCEL_RUN,
      }),
    );

    // Assert
    await waitFor(() => {
      expect(displayErrorToast).toHaveBeenCalledWith(
        "agent-server unreachable",
      );
    });
  });

  it("offers Cancel for a RUNNING run left behind after a crash", () => {
    const run = makeRun({ status: AutomationRunStatus.RUNNING });
    renderItem(run, makeAutomation());

    expect(
      screen.getByRole("button", {
        name: I18nKey.AUTOMATIONS$DETAIL$CANCEL_RUN,
      }),
    ).toBeInTheDocument();
  });

  it("offers Cancel for a still-PENDING run", () => {
    const run = makeRun({
      status: AutomationRunStatus.PENDING,
      conversation_id: null,
      bash_command_id: null,
    });
    renderItem(run, makeAutomation());

    expect(
      screen.getByRole("button", {
        name: I18nKey.AUTOMATIONS$DETAIL$CANCEL_RUN,
      }),
    ).toBeInTheDocument();
  });

  it("does not offer Cancel for a run that already finished", () => {
    renderItem(
      makeRun({ status: AutomationRunStatus.COMPLETED }),
      makeAutomation(),
    );

    expect(
      screen.queryByRole("button", {
        name: I18nKey.AUTOMATIONS$DETAIL$CANCEL_RUN,
      }),
    ).not.toBeInTheDocument();
  });

  it("does not offer Cancel without the automation the run belongs to", () => {
    // Cancelling needs the automation id to invalidate the right queries;
    // without it the action has nowhere to send the request.
    renderItem(makeRun({ status: AutomationRunStatus.RUNNING }));

    expect(
      screen.queryByRole("button", {
        name: I18nKey.AUTOMATIONS$DETAIL$CANCEL_RUN,
      }),
    ).not.toBeInTheDocument();
  });
});

describe("ActivityLogItem — Proactivation dismiss reason draft", () => {
  beforeEach(() => {
    __resetActiveStoreForTests();
    setRegisteredBackends([localBackend]);
    setActiveSelection({ backendId: localBackend.id });
  });

  afterEach(() => {
    __resetActiveStoreForTests();
  });

  it("does not prefill a cancelled dismiss reason the next time the dialog is reopened", () => {
    // Arrange: a completed Proactivation run with its Dismiss/Create PR
    // actions available. The dialog component is always mounted (only
    // `isOpen` toggles), so its `reason` state used to survive a
    // cancel-then-reopen cycle.
    const automation = makeAutomation({
      prompt: buildProactivationPrompt({
        watchAreas: ["dependency"],
        autonomyLevel: "prepare-fix",
        repository: "acme/repo",
      }),
    });
    const run = makeRun({
      status: AutomationRunStatus.COMPLETED,
      conversation_id: "conv-1",
    });
    renderItem(run, automation);

    const dismissButton = screen.getByText(
      I18nKey.AUTOMATIONS$PROACTIVATION_DISMISS,
    );

    // Act: open the dialog, type a reason, cancel without submitting.
    fireEvent.click(dismissButton);
    const textarea = screen.getByPlaceholderText(
      I18nKey.AUTOMATIONS$PROACTIVATION_DISMISS_REASON_PLACEHOLDER,
    );
    fireEvent.change(textarea, { target: { value: "stale abandoned draft" } });
    fireEvent.click(screen.getByText(I18nKey.AUTOMATIONS$CANCEL));

    // Act: reopen the dialog for the same run.
    fireEvent.click(dismissButton);

    // Assert: the textarea starts empty again, not pre-filled with the
    // abandoned draft.
    expect(
      screen.getByPlaceholderText(
        I18nKey.AUTOMATIONS$PROACTIVATION_DISMISS_REASON_PLACEHOLDER,
      ),
    ).toHaveValue("");
  });

  // Previously this dialog rendered its own backdrop/close markup instead of
  // the shared `ModalBackdrop`, the same pre-fix pattern `DeleteConfirmationModal`
  // and `TurnOffConfirmationModal` had: its Escape handler lived on a plain
  // `role="presentation"` div beside the dialog content, not above it, so a
  // keydown bubbling up from a focused control inside the dialog never
  // reached it -- Escape did nothing.
  it("closes the dismiss dialog on Escape while focus is inside it", async () => {
    const automation = makeAutomation({
      prompt: buildProactivationPrompt({
        watchAreas: ["dependency"],
        autonomyLevel: "prepare-fix",
        repository: "acme/repo",
      }),
    });
    const run = makeRun({
      status: AutomationRunStatus.COMPLETED,
      conversation_id: "conv-1",
    });
    renderItem(run, automation);

    const user = userEvent.setup();
    fireEvent.click(
      screen.getByText(I18nKey.AUTOMATIONS$PROACTIVATION_DISMISS),
    );
    expect(
      screen.getByPlaceholderText(
        I18nKey.AUTOMATIONS$PROACTIVATION_DISMISS_REASON_PLACEHOLDER,
      ),
    ).toBeInTheDocument();

    // Focus starts inside the dialog (moved there on open); Escape from here
    // used to be swallowed because the old handler lived on a DOM sibling.
    await user.keyboard("{Escape}");

    expect(
      screen.queryByPlaceholderText(
        I18nKey.AUTOMATIONS$PROACTIVATION_DISMISS_REASON_PLACEHOLDER,
      ),
    ).not.toBeInTheDocument();
  });
});

describe("ActivityLogItem — Proactivation dismissal persistence", () => {
  beforeEach(() => {
    window.localStorage.clear();
    __resetActiveStoreForTests();
    setRegisteredBackends([localBackend]);
    setActiveSelection({ backendId: localBackend.id });
  });

  afterEach(() => {
    __resetActiveStoreForTests();
    window.localStorage.clear();
  });

  it("keeps a dismissed run's Dismiss/Create PR actions hidden after a remount", async () => {
    // Arrange: a completed Proactivation run with its actions visible.
    const automation = makeAutomation({
      prompt: buildProactivationPrompt({
        watchAreas: ["dependency"],
        autonomyLevel: "prepare-fix",
        repository: "acme/repo",
      }),
    });
    const run = makeRun({
      status: AutomationRunStatus.COMPLETED,
      conversation_id: "conv-1",
    });
    const user = userEvent.setup();
    const { unmount } = renderItem(run, automation);

    // Act: dismiss the suggestion through the full confirm flow.
    await user.click(
      screen.getByText(I18nKey.AUTOMATIONS$PROACTIVATION_DISMISS),
    );
    await user.type(
      screen.getByPlaceholderText(
        I18nKey.AUTOMATIONS$PROACTIVATION_DISMISS_REASON_PLACEHOLDER,
      ),
      "already handled manually",
    );
    await user.click(
      screen.getByText(I18nKey.AUTOMATIONS$PROACTIVATION_DISMISS_SUBMIT),
    );

    expect(
      screen.queryByText(I18nKey.AUTOMATIONS$PROACTIVATION_DISMISS),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(I18nKey.AUTOMATIONS$PROACTIVATION_DISMISSED),
    ).toBeInTheDocument();

    // Simulate navigating away and back to the automation detail page: a
    // fresh mount of the same run should not resurrect the actions.
    unmount();
    renderItem(run, automation);

    expect(
      screen.queryByText(I18nKey.AUTOMATIONS$PROACTIVATION_DISMISS),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(I18nKey.AUTOMATIONS$PROACTIVATION_DISMISSED),
    ).toBeInTheDocument();
  });
});

describe("ActivityLogItem — delivered outcome", () => {
  const finalMessage = (text: string) => ({
    items: [
      {
        kind: "MessageEvent",
        source: "agent",
        llm_message: { content: [{ type: "text", text }] },
      },
    ],
    next_page_id: null,
  });
  const contractAutomation = () =>
    makeAutomation({ prompt: withDeliveryContract("Fix failing CI.") });

  beforeEach(() => {
    __resetActiveStoreForTests();
    setRegisteredBackends([localBackend]);
    setActiveSelection({ backendId: localBackend.id });
  });

  afterEach(() => {
    __resetActiveStoreForTests();
    vi.mocked(EventService.searchEvents).mockReset();
  });

  it("marks a COMPLETED run that only printed a /pull/new/ link as unverified", async () => {
    vi.mocked(EventService.searchEvents).mockResolvedValue(
      finalMessage("RESULT: https://github.com/o/r/pull/new/fix") as never,
    );

    renderItem(makeRun(), contractAutomation());

    expect(
      await screen.findByTestId("run-outcome-unverified"),
    ).toBeInTheDocument();
  });

  it("shows a run whose task asked for no change as successful", async () => {
    vi.mocked(EventService.searchEvents).mockResolvedValue(
      finalMessage("hi\nRESULT: NONE ran `echo hi` as asked") as never,
    );

    renderItem(makeRun(), contractAutomation());

    await screen.findByTestId("run-report");
    expect(screen.queryByTestId("run-outcome-unverified")).toBeNull();
    expect(
      screen.getByText(I18nKey.AUTOMATIONS$DETAIL$SUCCESSFUL),
    ).toBeInTheDocument();
  });

  it("shows a FAILED run that was resumed and then delivered as recovered", async () => {
    vi.mocked(EventService.searchEvents).mockResolvedValue(
      finalMessage(
        "Pushed.\nRESULT: https://github.com/o/r/commit/abc",
      ) as never,
    );

    renderItem(
      makeRun({
        status: AutomationRunStatus.FAILED,
        error_detail: "Remote conversation ended with error",
      }),
      contractAutomation(),
    );

    expect(
      await screen.findByRole("button", {
        name: (name) => name.includes(I18nKey.AUTOMATIONS$DETAIL$OUTCOME_OPEN),
      }),
    ).toHaveTextContent(I18nKey.AUTOMATIONS$DETAIL$OUTCOME_RECOVERED);
  });

  it("shows the final report under the row, but no outcome chip without the contract", async () => {
    vi.mocked(EventService.searchEvents).mockResolvedValue(
      finalMessage(
        "Reproduced the crash and opened a fix.\nRESULT: https://github.com/o/r/pull/7",
      ) as never,
    );

    renderItem(makeRun(), makeAutomation());

    expect(await screen.findByTestId("run-report")).toHaveTextContent(
      "Reproduced the crash and opened a fix.",
    );
    expect(screen.getByTestId("run-report")).not.toHaveTextContent("RESULT:");
    expect(screen.queryByTestId("run-outcome-delivered")).toBeNull();
  });

  it("shows why a failed run errored and how to fix it", async () => {
    vi.mocked(EventService.searchEvents).mockResolvedValue({
      items: [
        {
          kind: "ConversationErrorEvent",
          detail:
            'litellm.AuthenticationError: {"error": {"message": "Incorrect API key provided: None."}}',
        },
      ],
      next_page_id: null,
    } as never);

    renderItem(
      makeRun({
        status: AutomationRunStatus.FAILED,
        error_detail: "Remote conversation ended with error",
      }),
      makeAutomation(),
    );

    await waitFor(() =>
      expect(screen.getByTestId("run-report")).toHaveTextContent(
        "AuthenticationError: Incorrect API key provided: None.",
      ),
    );
    expect(screen.getByTestId("run-error-hint")).toHaveTextContent(
      I18nKey.AUTOMATIONS$DETAIL$ERROR_HINT_LLM_AUTH,
    );
  });

  it("says why the automation guard cancelled a run", async () => {
    vi.mocked(AutomationPolicyService.get).mockResolvedValueOnce({
      policies: {},
      guard: {
        cancelled: {
          "run-1": { reason: "budget", at: "", automation_id: "auto-1" },
        },
      },
    });

    renderItem(
      makeRun({ status: AutomationRunStatus.CANCELLED }),
      makeAutomation(),
    );

    expect(await screen.findByTestId("run-guard-cancelled")).toHaveTextContent(
      I18nKey.AUTOMATIONS$GUARD$CANCELLED_BUDGET,
    );
  });
});
