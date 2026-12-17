import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { HttpError } from "@openhands/typescript-client";

import { I18nKey } from "#/i18n/declaration";

import AutomationService from "#/api/automation-service/automation-service.api";
import {
  __resetActiveStoreForTests,
  setActiveSelection,
  setRegisteredBackends,
} from "#/api/backend-registry/active-store";
import { ActiveBackendProvider } from "#/contexts/active-backend-context";
import AutomationsList from "#/routes/automations-list";
import type { Backend } from "#/api/backend-registry/types";
import {
  AutomationRunStatus,
  type Automation,
  type AutomationsResponse,
} from "#/types/automation";

vi.mock("#/api/automation-service/automation-service.api", () => ({
  default: {
    getAutomations: vi.fn(),
    createAutomation: vi.fn(),
    updateAutomation: vi.fn(),
    toggleAutomation: vi.fn(),
    deleteAutomation: vi.fn(),
    dispatchAutomation: vi.fn(),
    checkHealth: vi.fn(),
  },
}));

vi.mock("#/utils/custom-toast-handlers", () => ({
  displaySuccessToast: vi.fn(),
  displaySuccessToastWithLink: vi.fn(),
  displayErrorToast: vi.fn(),
}));

const localBackend: Backend = {
  id: "local-1",
  name: "Local 1",
  host: "http://localhost:8000",
  apiKey: "session-key",
  kind: "local",
};

const cloudBackend: Backend = {
  id: "cloud-1",
  name: "Production",
  host: "https://app.all-hands.dev",
  apiKey: "bearer-key",
  kind: "cloud",
};

const automation: Automation = {
  id: "auto-1",
  name: "Daily digest",
  prompt: "Summarize yesterday's PRs",
  trigger: { type: "cron", schedule: "0 9 * * *", schedule_human: "Daily" },
  enabled: true,
  repository: "acme/repo",
  model: "daily-profile",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const listResponse: AutomationsResponse = {
  automations: [automation],
  total: 1,
};

function renderList(queryClient?: QueryClient) {
  const client =
    queryClient ??
    new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
  return render(
    <QueryClientProvider client={client}>
      <ActiveBackendProvider>
        <MemoryRouter initialEntries={["/automations"]}>
          <AutomationsList />
        </MemoryRouter>
      </ActiveBackendProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  __resetActiveStoreForTests();
  vi.mocked(AutomationService.checkHealth).mockReset();
  vi.mocked(AutomationService.checkHealth).mockResolvedValue({ status: "ok" });
  vi.mocked(AutomationService.getAutomations).mockReset();
  vi.mocked(AutomationService.getAutomations).mockResolvedValue(listResponse);
  vi.mocked(AutomationService.updateAutomation).mockReset();
  vi.mocked(AutomationService.dispatchAutomation).mockReset();
  setRegisteredBackends([localBackend, cloudBackend]);
  setActiveSelection({ backendId: localBackend.id });
});

afterEach(() => {
  window.localStorage.clear();
  __resetActiveStoreForTests();
});

describe("AutomationsList — Edit from the row kebab is local-only", () => {
  it("opens the Edit modal pre-filled with the row's values when the active backend is local", async () => {
    // Arrange — local backend is active (default beforeEach); render the list
    // and wait for the row to appear.
    const user = userEvent.setup();
    renderList();
    await waitFor(() => {
      expect(AutomationService.getAutomations).toHaveBeenCalledTimes(1);
    });
    await screen.findByText(automation.name);

    // Act — open the row kebab and pick Edit. The aria-label resolves to
    // the I18n key in tests because `t` is mocked to return the key itself.
    await user.click(screen.getByLabelText(I18nKey.AUTOMATIONS$ACTIONS_MENU));
    await user.click(
      screen.getByRole("button", { name: I18nKey.AUTOMATIONS$EDIT }),
    );

    // Assert — the shared Edit modal mounts wired to this row (name input is
    // pre-filled with that row's name, proving the list page passed the right
    // automation through).
    const nameInput = (await screen.findByTestId(
      "edit-automation-name",
    )) as HTMLInputElement;
    expect(nameInput.value).toBe(automation.name);
  });

  it("hides Edit in the row kebab when the active backend is cloud", async () => {
    // Arrange — switch to the cloud backend before mounting so the page sees
    // it as the active backend on first render.
    setActiveSelection({ backendId: cloudBackend.id });
    const user = userEvent.setup();
    renderList();
    await waitFor(() => {
      expect(AutomationService.getAutomations).toHaveBeenCalledTimes(1);
    });
    await screen.findByText(automation.name);

    // Act — open the row kebab. The aria-label resolves to the I18n key
    // in tests because `t` is mocked to return the key itself.
    await user.click(screen.getByLabelText(I18nKey.AUTOMATIONS$ACTIONS_MENU));

    // Assert — Edit must not appear on cloud; Delete still does, proving the
    // menu actually opened and we didn't merely fail to render it.
    expect(
      screen.queryByRole("button", { name: I18nKey.AUTOMATIONS$EDIT }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: I18nKey.AUTOMATIONS$DELETE }),
    ).toBeInTheDocument();
  });
});

describe("AutomationsList — view mode toggle", () => {
  it("switches saved automations from cards to table rows", async () => {
    const user = userEvent.setup();
    renderList();
    await waitFor(() => {
      expect(AutomationService.getAutomations).toHaveBeenCalledTimes(1);
    });
    await screen.findByTestId("automation-card-auto-1");

    await user.click(screen.getByTestId("automations-view-toggle"));
    await user.click(screen.getByTestId("automations-view-toggle-list"));

    expect(
      screen.queryByTestId("automation-card-auto-1"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByTestId("automation-list-row-auto-1"),
    ).toBeInTheDocument();
    expect(window.localStorage.getItem("openhands-automations-view")).toBe(
      "list",
    );
  });

  it("disables the view-mode toggle when the user has no automations", async () => {
    // Arrange — service returns an empty list, so the page lands on EmptyState.
    vi.mocked(AutomationService.getAutomations).mockResolvedValue({
      automations: [],
      total: 0,
    });
    const user = userEvent.setup();
    renderList();
    await waitFor(() => {
      expect(AutomationService.getAutomations).toHaveBeenCalledTimes(1);
    });

    // Act — try to open the toggle's grid/list menu.
    const trigger = await screen.findByTestId("automations-view-toggle");
    await user.click(trigger);

    // Assert — toggle is disabled and clicking it does not reveal the menu.
    expect(trigger).toBeDisabled();
    expect(
      screen.queryByTestId("automations-view-toggle-list"),
    ).not.toBeInTheDocument();
  });
});

describe("AutomationsList — Run now toasts", () => {
  beforeEach(async () => {
    const { displaySuccessToast, displayErrorToast } =
      await import("#/utils/custom-toast-handlers");
    vi.mocked(displaySuccessToast).mockClear();
    vi.mocked(displayErrorToast).mockClear();
  });

  it("shows a success toast after the dispatch API resolves", async () => {
    // Arrange — service resolves with a fresh run record.
    vi.mocked(AutomationService.dispatchAutomation).mockResolvedValue({
      id: "run-1",
      status: AutomationRunStatus.PENDING,
      conversation_id: null,
      bash_command_id: null,
      error_detail: null,
      started_at: "2026-01-02T00:00:00Z",
      completed_at: null,
    });
    const { displaySuccessToast, displayErrorToast } =
      await import("#/utils/custom-toast-handlers");
    const user = userEvent.setup();
    renderList();
    await screen.findByText(automation.name);

    // Act — click the row's "Run now" button.
    await user.click(screen.getByTestId(`automation-run-now-${automation.id}`));

    // Assert — dispatch was called and success toast fired with the i18n key.
    await waitFor(() => {
      expect(AutomationService.dispatchAutomation).toHaveBeenCalledWith(
        automation.id,
      );
    });
    await waitFor(() => {
      expect(displaySuccessToast).toHaveBeenCalledWith(
        I18nKey.AUTOMATIONS$RUN_NOW_SUCCESS,
      );
    });
    expect(displayErrorToast).not.toHaveBeenCalled();
  });

  it("starts one run for a double click on a row's Run now", async () => {
    // Arrange
    vi.mocked(AutomationService.dispatchAutomation).mockReturnValue(
      new Promise(() => {}),
    );
    renderList();
    const runNow = await screen.findByTestId(
      `automation-run-now-${automation.id}`,
    );

    // Act: both clicks arrive before React re-renders the disabled button.
    await act(async () => {
      runNow.click();
      runNow.click();
    });

    // Assert
    await waitFor(() =>
      expect(AutomationService.dispatchAutomation).toHaveBeenCalled(),
    );
    expect(AutomationService.dispatchAutomation).toHaveBeenCalledTimes(1);
  });

  it("does not dispatch when Run now is clicked on a disabled automation (grid view)", async () => {
    // Arrange — single automation that is turned off.
    const disabledAutomation: Automation = { ...automation, enabled: false };
    vi.mocked(AutomationService.getAutomations).mockResolvedValue({
      automations: [disabledAutomation],
      total: 1,
    });
    const user = userEvent.setup();
    renderList();
    const button = await screen.findByTestId(
      `automation-run-now-${disabledAutomation.id}`,
    );

    // Act — userEvent honors the disabled attribute, so the click is suppressed.
    await user.click(button);

    // Assert — the off-state gate prevents the dispatch API from firing.
    expect(button).toBeDisabled();
    expect(AutomationService.dispatchAutomation).not.toHaveBeenCalled();
  });

  it("does not dispatch when Run now is clicked on a disabled automation (list view)", async () => {
    // Arrange — pre-seed the stored view mode so the page mounts in list view,
    // then return a single disabled automation.
    window.localStorage.setItem("openhands-automations-view", "list");
    const disabledAutomation: Automation = { ...automation, enabled: false };
    vi.mocked(AutomationService.getAutomations).mockResolvedValue({
      automations: [disabledAutomation],
      total: 1,
    });
    const user = userEvent.setup();
    renderList();
    await screen.findByTestId(`automation-list-row-${disabledAutomation.id}`);
    const button = screen.getByTestId(
      `automation-run-now-${disabledAutomation.id}`,
    );

    // Act
    await user.click(button);

    // Assert
    expect(button).toBeDisabled();
    expect(AutomationService.dispatchAutomation).not.toHaveBeenCalled();
  });

  it("shows an error toast when the dispatch API rejects", async () => {
    // Arrange — service rejects with a plain Error so the fallback branch fires.
    vi.mocked(AutomationService.dispatchAutomation).mockRejectedValue(
      new Error("dispatch failed"),
    );
    const { displaySuccessToast, displayErrorToast } =
      await import("#/utils/custom-toast-handlers");
    const user = userEvent.setup();
    renderList();
    await screen.findByText(automation.name);

    // Act — click the row's "Run now" button.
    await user.click(screen.getByTestId(`automation-run-now-${automation.id}`));

    // Assert — error toast surfaces the rejection message; success toast never fires.
    await waitFor(() => {
      expect(displayErrorToast).toHaveBeenCalledWith("dispatch failed");
    });
    expect(displaySuccessToast).not.toHaveBeenCalled();
  });

  it("shows the server-provided message when the dispatch API rejects with an HttpError", async () => {
    // Arrange — cloud transport failures surface as the shared client's
    // HttpError, whose parsed body lives on `response`.
    vi.mocked(AutomationService.dispatchAutomation).mockRejectedValue(
      new HttpError(500, "Internal Server Error", {
        message: "Runner quota exceeded",
      }),
    );
    const { displayErrorToast } = await import("#/utils/custom-toast-handlers");
    const user = userEvent.setup();
    renderList();
    await screen.findByText(automation.name);

    // Act — click the row's "Run now" button.
    await user.click(screen.getByTestId(`automation-run-now-${automation.id}`));

    // Assert — the toast shows the body's message, not a generic fallback.
    await waitFor(() => {
      expect(displayErrorToast).toHaveBeenCalledWith("Runner quota exceeded");
    });
  });
});

describe("AutomationsList — concurrent Run Now dispatches stay isolated per row", () => {
  const secondAutomation: Automation = {
    ...automation,
    id: "auto-2",
    name: "Weekly report",
  };

  beforeEach(() => {
    vi.mocked(AutomationService.getAutomations).mockResolvedValue({
      automations: [automation, secondAutomation],
      total: 2,
    });
  });

  it("keeps an earlier row's spinner/disabled state while a later row's dispatch resolves", async () => {
    // Arrange — the list route creates a single dispatch mutation shared by
    // every row. Automation 1's dispatch is left pending (a deferred promise
    // we resolve manually below); automation 2's resolves immediately.
    let resolveFirstDispatch: (() => void) | undefined;
    const firstDispatchPromise = new Promise<{
      id: string;
      status: AutomationRunStatus;
      conversation_id: string | null;
      bash_command_id: string | null;
      error_detail: string | null;
      started_at: string;
      completed_at: string | null;
    }>((resolve) => {
      resolveFirstDispatch = () =>
        resolve({
          id: "run-1",
          status: AutomationRunStatus.PENDING,
          conversation_id: null,
          bash_command_id: null,
          error_detail: null,
          started_at: "2026-01-02T00:00:00Z",
          completed_at: null,
        });
    });
    vi.mocked(AutomationService.dispatchAutomation).mockImplementation(
      (id: string) => {
        if (id === automation.id) return firstDispatchPromise;
        return Promise.resolve({
          id: "run-2",
          status: AutomationRunStatus.PENDING,
          conversation_id: null,
          bash_command_id: null,
          error_detail: null,
          started_at: "2026-01-02T00:00:00Z",
          completed_at: null,
        });
      },
    );

    const user = userEvent.setup();
    renderList();
    await screen.findByText(automation.name);
    await screen.findByText(secondAutomation.name);

    // Act — dispatch automation 1 first (stays pending), then automation 2
    // (resolves right away).
    const firstButton = screen.getByTestId(
      `automation-run-now-${automation.id}`,
    );
    const secondButton = screen.getByTestId(
      `automation-run-now-${secondAutomation.id}`,
    );
    await user.click(firstButton);
    expect(firstButton).toBeDisabled();

    await user.click(secondButton);
    await waitFor(() => {
      expect(AutomationService.dispatchAutomation).toHaveBeenCalledWith(
        secondAutomation.id,
      );
    });
    await waitFor(() => expect(secondButton).not.toBeDisabled());

    // Assert — automation 2 finishing must not re-enable automation 1's
    // still-in-flight row.
    expect(firstButton).toBeDisabled();
    expect(firstButton).toHaveAttribute("aria-busy", "true");

    // Cleanup — release automation 1's dispatch so it settles too.
    resolveFirstDispatch?.();
    await waitFor(() => expect(firstButton).not.toBeDisabled());
  });
});

describe("AutomationsList — list freshness on remount", () => {
  it("surfaces automations created since the last visit without a manual refresh", async () => {
    // Arrange — share a QueryClient across two mounts to simulate the user
    // navigating away from /automations and back. Between the two mounts an
    // agent has created a new automation, so the service starts returning
    // it on the next call. Previously, the cached list was treated as fresh
    // for 5 minutes and the second mount would have re-rendered the stale
    // list without refetching.
    const newAutomation: Automation = {
      ...automation,
      id: "auto-2",
      name: "Hello World",
    };
    vi.mocked(AutomationService.getAutomations)
      .mockReset()
      .mockResolvedValueOnce(listResponse)
      .mockResolvedValueOnce({
        automations: [automation, newAutomation],
        total: 2,
      });
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    // Act — first mount lands on the original list, then unmount and remount
    // against the same QueryClient (the cache the bug used to serve stale).
    const first = renderList(queryClient);
    await screen.findByText(automation.name);
    first.unmount();
    renderList(queryClient);

    // Assert — the remount refetched and surfaced the newly created
    // automation, which is the user-observable behavior the bug blocked.
    await screen.findByText(newAutomation.name);
  });
});

describe("AutomationsList — toggle and delete failures", () => {
  beforeEach(async () => {
    const { displaySuccessToast, displayErrorToast } =
      await import("#/utils/custom-toast-handlers");
    vi.mocked(displaySuccessToast).mockClear();
    vi.mocked(displayErrorToast).mockClear();
    vi.mocked(AutomationService.deleteAutomation).mockReset();
  });

  it("shows an error toast when turning an automation off fails", async () => {
    // Arrange — the automation is enabled, so the switch turns it off.
    vi.mocked(AutomationService.toggleAutomation).mockRejectedValue(
      new HttpError(500, "Internal Server Error", {
        message: "Scheduler unavailable",
      }),
    );
    const { displayErrorToast } = await import("#/utils/custom-toast-handlers");
    const user = userEvent.setup();
    renderList();
    await screen.findByText(automation.name);

    // Act — open the row kebab, pick "Turn off", then confirm in the modal.
    await user.click(screen.getByLabelText(I18nKey.AUTOMATIONS$ACTIONS_MENU));
    await user.click(
      screen.getByRole("button", { name: I18nKey.AUTOMATIONS$TURN_OFF }),
    );
    await user.click(await screen.findByTestId("turn-off-automation-confirm"));

    // Assert — the failure is reported instead of the row silently staying
    // enabled with nothing said about why.
    await waitFor(() => {
      expect(displayErrorToast).toHaveBeenCalledWith("Scheduler unavailable");
    });
  });

  it("shows an error toast when deleting an automation fails", async () => {
    // Arrange — confirmation proceeds but the delete call rejects.
    vi.mocked(AutomationService.deleteAutomation).mockRejectedValue(
      new Error("delete failed"),
    );
    const { displayErrorToast } = await import("#/utils/custom-toast-handlers");
    const user = userEvent.setup();
    renderList();
    await screen.findByText(automation.name);

    // Act — open the row kebab, choose Delete, then confirm in the modal.
    await user.click(screen.getByLabelText(I18nKey.AUTOMATIONS$ACTIONS_MENU));
    await user.click(
      screen.getByRole("button", { name: I18nKey.AUTOMATIONS$DELETE }),
    );
    await user.click(
      await screen.findByRole("button", { name: I18nKey.AUTOMATIONS$DELETE }),
    );

    // Assert — the modal closes either way, so without a toast the failure
    // was indistinguishable from a successful delete.
    await waitFor(() => {
      expect(displayErrorToast).toHaveBeenCalledWith("delete failed");
    });
  });

  it("still reports an earlier row's toggle failure after a later row's toggle resolves first", async () => {
    // Arrange — `toggleMutation` is one mutation instance shared by every
    // row. Automation 1's toggle is left pending (a deferred promise we
    // reject manually below, after automation 2's toggle has already
    // resolved) to prove the two calls' error handling stays independent
    // instead of the later call dropping the earlier call's callback.
    const secondAutomation: Automation = {
      ...automation,
      id: "auto-2",
      name: "Weekly report",
    };
    vi.mocked(AutomationService.getAutomations).mockResolvedValue({
      automations: [automation, secondAutomation],
      total: 2,
    });
    let rejectFirstToggle: ((error: unknown) => void) | undefined;
    const firstTogglePromise = new Promise<Automation>((_resolve, reject) => {
      rejectFirstToggle = reject;
    });
    vi.mocked(AutomationService.toggleAutomation).mockImplementation((id) =>
      id === automation.id
        ? firstTogglePromise
        : Promise.resolve({ ...secondAutomation, enabled: false }),
    );
    const { displayErrorToast } = await import("#/utils/custom-toast-handlers");
    const user = userEvent.setup();
    renderList();
    await screen.findByText(automation.name);
    await screen.findByText(secondAutomation.name);

    const firstCard = screen.getByTestId(`automation-card-${automation.id}`);
    const secondCard = screen.getByTestId(
      `automation-card-${secondAutomation.id}`,
    );

    // Act — turn off automation 1 (stays pending), then automation 2 (which
    // resolves right away) before automation 1 settles. Each turn-off goes
    // through the confirmation modal first.
    await user.click(
      within(firstCard).getByLabelText(I18nKey.AUTOMATIONS$ACTIONS_MENU),
    );
    await user.click(
      screen.getByRole("button", { name: I18nKey.AUTOMATIONS$TURN_OFF }),
    );
    await user.click(await screen.findByTestId("turn-off-automation-confirm"));
    await user.click(
      within(secondCard).getByLabelText(I18nKey.AUTOMATIONS$ACTIONS_MENU),
    );
    await user.click(
      screen.getByRole("button", { name: I18nKey.AUTOMATIONS$TURN_OFF }),
    );
    await user.click(await screen.findByTestId("turn-off-automation-confirm"));
    await waitFor(() => {
      expect(AutomationService.toggleAutomation).toHaveBeenCalledWith(
        secondAutomation.id,
        false,
      );
    });

    // Assert — rejecting automation 1's still-in-flight toggle after
    // automation 2's already settled must still surface automation 1's own
    // error, not silently no-op.
    rejectFirstToggle?.(
      new HttpError(500, "Internal Server Error", {
        message: "Scheduler unavailable",
      }),
    );
    await waitFor(() => {
      expect(displayErrorToast).toHaveBeenCalledWith("Scheduler unavailable");
    });
  });
});

describe("AutomationsList — turn off confirmation", () => {
  beforeEach(() => {
    vi.mocked(AutomationService.toggleAutomation).mockReset();
  });

  it("does not call the toggle API until the confirmation modal is accepted", async () => {
    // Arrange — the automation starts enabled, so "Turn off" is offered.
    vi.mocked(AutomationService.toggleAutomation).mockResolvedValue({
      ...automation,
      enabled: false,
    });
    const user = userEvent.setup();
    renderList();
    await screen.findByText(automation.name);

    // Act — open the row kebab and pick "Turn off".
    await user.click(screen.getByLabelText(I18nKey.AUTOMATIONS$ACTIONS_MENU));
    await user.click(
      screen.getByRole("button", { name: I18nKey.AUTOMATIONS$TURN_OFF }),
    );

    // Assert — the confirmation modal is showing and the API has not fired.
    expect(
      await screen.findByText(I18nKey.AUTOMATIONS$TURN_OFF_CONFIRM_TITLE),
    ).toBeInTheDocument();
    expect(AutomationService.toggleAutomation).not.toHaveBeenCalled();
  });

  it("leaves the automation untouched when the confirmation is cancelled", async () => {
    // Arrange
    vi.mocked(AutomationService.toggleAutomation).mockResolvedValue({
      ...automation,
      enabled: false,
    });
    const user = userEvent.setup();
    renderList();
    await screen.findByText(automation.name);

    // Act — open the modal, then cancel instead of confirming.
    await user.click(screen.getByLabelText(I18nKey.AUTOMATIONS$ACTIONS_MENU));
    await user.click(
      screen.getByRole("button", { name: I18nKey.AUTOMATIONS$TURN_OFF }),
    );
    await screen.findByText(I18nKey.AUTOMATIONS$TURN_OFF_CONFIRM_TITLE);
    await user.click(
      screen.getByRole("button", { name: I18nKey.AUTOMATIONS$CANCEL }),
    );

    // Assert — the modal is gone and the automation was never toggled.
    expect(
      screen.queryByText(I18nKey.AUTOMATIONS$TURN_OFF_CONFIRM_TITLE),
    ).not.toBeInTheDocument();
    expect(AutomationService.toggleAutomation).not.toHaveBeenCalled();
  });

  it("calls the toggle API with enabled: false once the confirmation is accepted", async () => {
    // Arrange
    vi.mocked(AutomationService.toggleAutomation).mockResolvedValue({
      ...automation,
      enabled: false,
    });
    const user = userEvent.setup();
    renderList();
    await screen.findByText(automation.name);

    // Act — open the modal and confirm.
    await user.click(screen.getByLabelText(I18nKey.AUTOMATIONS$ACTIONS_MENU));
    await user.click(
      screen.getByRole("button", { name: I18nKey.AUTOMATIONS$TURN_OFF }),
    );
    await user.click(await screen.findByTestId("turn-off-automation-confirm"));

    // Assert
    await waitFor(() => {
      expect(AutomationService.toggleAutomation).toHaveBeenCalledWith(
        automation.id,
        false,
      );
    });
  });

  it("turns an automation back on immediately, without a confirmation modal", async () => {
    // Arrange — the automation starts disabled, so the menu offers "Turn on".
    const disabledAutomation: Automation = { ...automation, enabled: false };
    vi.mocked(AutomationService.getAutomations).mockResolvedValue({
      automations: [disabledAutomation],
      total: 1,
    });
    vi.mocked(AutomationService.toggleAutomation).mockResolvedValue({
      ...disabledAutomation,
      enabled: true,
    });
    const user = userEvent.setup();
    renderList();
    await screen.findByText(disabledAutomation.name);

    // Act — open the row kebab and pick "Turn on". Turning on has no
    // destructive consequence, so it should not require confirmation.
    await user.click(screen.getByLabelText(I18nKey.AUTOMATIONS$ACTIONS_MENU));
    await user.click(
      screen.getByRole("button", { name: I18nKey.AUTOMATIONS$TURN_ON }),
    );

    // Assert — the API fires right away, no modal in the way.
    await waitFor(() => {
      expect(AutomationService.toggleAutomation).toHaveBeenCalledWith(
        disabledAutomation.id,
        true,
      );
    });
    expect(
      screen.queryByText(I18nKey.AUTOMATIONS$TURN_OFF_CONFIRM_TITLE),
    ).not.toBeInTheDocument();
  });
});

describe("AutomationsList — import", () => {
  const exportFile = {
    version: 1,
    kind: "automation",
    spec: {
      name: "Deploy watch",
      prompt: "Watch the deploy",
      trigger: { type: "cron", schedule: "0 9 * * *" },
      enabled: true,
    },
  };

  async function pickFile(contents: unknown) {
    const user = userEvent.setup();
    renderList();
    await user.upload(
      await screen.findByTestId("automations-import-file"),
      new File([JSON.stringify(contents)], "automation.json", {
        type: "application/json",
      }),
    );
  }

  beforeEach(async () => {
    const { displayErrorToast } = await import("#/utils/custom-toast-handlers");
    vi.mocked(displayErrorToast).mockClear();
    vi.mocked(AutomationService.createAutomation).mockReset();
  });

  it("creates one automation for a double click, and lets a failed import be retried", async () => {
    // Arrange
    let reject!: (error: Error) => void;
    vi.mocked(AutomationService.createAutomation).mockReturnValueOnce(
      new Promise((_, fail) => {
        reject = fail;
      }),
    );
    vi.mocked(AutomationService.createAutomation).mockResolvedValue(automation);
    await pickFile(exportFile);
    const confirm = await screen.findByTestId("import-automation-confirm");

    // Act: both clicks arrive before React re-renders the disabled button.
    await act(async () => {
      confirm.click();
      confirm.click();
    });

    // Assert
    await waitFor(() =>
      expect(AutomationService.createAutomation).toHaveBeenCalledTimes(1),
    );

    // Act: the import fails, and the user tries again a moment later.
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 5_000);
    await act(async () => reject(new Error("offline")));
    await waitFor(() => expect(confirm).toBeEnabled());
    await act(async () => confirm.click());

    // Assert
    await waitFor(() =>
      expect(AutomationService.createAutomation).toHaveBeenCalledTimes(2),
    );
    clock.mockRestore();
  });

  it.each([
    ["a JSON list", []],
    ["another tool's file", { name: "pkg", spec: { trigger: {} } }],
  ])("says plainly that %s is not an automation", async (_name, contents) => {
    const { displayErrorToast } = await import("#/utils/custom-toast-handlers");

    await pickFile(contents);

    await waitFor(() =>
      expect(displayErrorToast).toHaveBeenCalledWith(
        I18nKey.AUTOMATIONS$IMPORT_NOT_AUTOMATION,
      ),
    );
  });
});
