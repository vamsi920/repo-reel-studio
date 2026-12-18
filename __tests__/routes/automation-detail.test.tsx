import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router";
import { HttpError } from "@openhands/typescript-client";

import { I18nKey } from "#/i18n/declaration";

import AutomationService from "#/api/automation-service/automation-service.api";
import {
  __resetActiveStoreForTests,
  setActiveSelection,
  setRegisteredBackends,
} from "#/api/backend-registry/active-store";
import { ActiveBackendProvider } from "#/contexts/active-backend-context";
import AutomationDetail from "#/routes/automation-detail";
import type { Backend } from "#/api/backend-registry/types";
import { createAgentServerQueryClient } from "#/query-client-config";
import { AutomationRunStatus } from "#/types/automation";
import type { Automation, AutomationRunsResponse } from "#/types/automation";

vi.mock("#/api/automation-service/automation-service.api", () => ({
  default: {
    getAutomation: vi.fn(),
    getAutomationRuns: vi.fn(),
    toggleAutomation: vi.fn(),
    deleteAutomation: vi.fn(),
    dispatchAutomation: vi.fn(),
    downloadTarball: vi.fn(),
    checkHealth: vi.fn(),
  },
}));

vi.mock("#/utils/custom-toast-handlers", () => ({
  displaySuccessToast: vi.fn(),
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
  name: "Test Automation",
  prompt: "p",
  trigger: { type: "schedule", schedule_human: "Daily" },
  enabled: true,
  repository: "acme/repo",
  model: "daily-profile",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const automationB: Automation = {
  ...automation,
  id: "auto-2",
  name: "Second Automation",
};

const emptyRuns: AutomationRunsResponse = { runs: [], total: 0 };

function renderDetail(
  queryClient: QueryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  }),
) {
  return render(
    <QueryClientProvider client={queryClient}>
      <ActiveBackendProvider>
        <MemoryRouter initialEntries={["/automations/auto-1"]}>
          <Routes>
            <Route
              path="/automations/:automationId"
              element={<AutomationDetail />}
            />
          </Routes>
        </MemoryRouter>
      </ActiveBackendProvider>
    </QueryClientProvider>,
  );
}

// Same route tree as `renderDetail`, but exposes a way to navigate between
// two `/automations/:automationId` URLs without unmounting `AutomationDetail`
// -- React Router does not remount the element when only the param changes,
// which is exactly the scenario local-state-in-a-child-modal bugs need.
function renderDetailWithNavigation() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  function Harness() {
    const navigate = useNavigate();
    return (
      <>
        <button type="button" onClick={() => navigate("/automations/auto-2")}>
          go-to-auto-2
        </button>
        <Routes>
          <Route
            path="/automations/:automationId"
            element={<AutomationDetail />}
          />
        </Routes>
      </>
    );
  }
  return render(
    <QueryClientProvider client={queryClient}>
      <ActiveBackendProvider>
        <MemoryRouter initialEntries={["/automations/auto-1"]}>
          <Harness />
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
  vi.mocked(AutomationService.dispatchAutomation).mockReset();
  vi.mocked(AutomationService.dispatchAutomation).mockResolvedValue({
    id: "run-1",
    status: AutomationRunStatus.PENDING,
    conversation_id: null,
    bash_command_id: null,
    error_detail: null,
    started_at: "2026-01-02T00:00:00Z",
    completed_at: null,
  });

  vi.mocked(AutomationService.getAutomation).mockReset();
  vi.mocked(AutomationService.getAutomation).mockResolvedValue(automation);
  vi.mocked(AutomationService.getAutomationRuns).mockReset();
  vi.mocked(AutomationService.getAutomationRuns).mockResolvedValue(emptyRuns);
  setRegisteredBackends([localBackend, cloudBackend]);
  setActiveSelection({ backendId: localBackend.id });
});

afterEach(() => {
  window.localStorage.clear();
  __resetActiveStoreForTests();
});

describe("AutomationDetail — Edit is local-only", () => {
  it("shows Edit in the kebab menu when the active backend is local", async () => {
    // Arrange — default beforeEach selects the local backend.
    const user = userEvent.setup();
    renderDetail();
    await waitFor(() => {
      expect(AutomationService.getAutomation).toHaveBeenCalledTimes(1);
    });

    // Act — open the kebab menu. The aria-label resolves to the I18n key
    // in tests because `t` is mocked to return the key itself.
    await user.click(screen.getByLabelText(I18nKey.AUTOMATIONS$ACTIONS_MENU));

    // Assert — Edit entry is present alongside the other actions.
    expect(
      screen.getByRole("button", { name: I18nKey.AUTOMATIONS$EDIT }),
    ).toBeInTheDocument();
  });

  it("hides Edit in the kebab menu when the active backend is cloud", async () => {
    // Arrange — switch to the cloud backend BEFORE rendering so the
    // detail page mounts under cloud (the backend-change guard would
    // otherwise stop the fetch).
    setActiveSelection({ backendId: cloudBackend.id });
    const user = userEvent.setup();
    renderDetail();
    await waitFor(() => {
      expect(AutomationService.getAutomation).toHaveBeenCalledTimes(1);
    });

    // Act
    await user.click(screen.getByLabelText(I18nKey.AUTOMATIONS$ACTIONS_MENU));

    // Assert — Edit must not appear on cloud; Delete still does, proving
    // we opened the menu and didn't merely fail to render.
    expect(
      screen.queryByRole("button", { name: I18nKey.AUTOMATIONS$EDIT }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: I18nKey.AUTOMATIONS$DELETE }),
    ).toBeInTheDocument();
  });
});

describe("AutomationDetail — not-found handling", () => {
  // A non-UUID id (/automations/bogus) is answered 422 by the automation
  // service; it means "no such automation" just like 404 and used to sit on
  // a skeleton for ~10 s, then show "Failed to load automations".
  it.each([
    [404, "Not Found"],
    [422, "Unprocessable Entity"],
  ])(
    "shows not-found after one lookup on a %i, without retries or an error toast",
    async (status, statusText) => {
      // Arrange — the app's query client: default retries and the global
      // error toast. A deep link to a bogus id used to sit on a skeleton for
      // 10-18 s while react-query retried the lookup.
      vi.mocked(AutomationService.getAutomation).mockRejectedValue(
        new HttpError(status, statusText, { detail: "Automation not found" }),
      );
      const { displayErrorToast } =
        await import("#/utils/custom-toast-handlers");
      vi.mocked(displayErrorToast).mockClear();

      // Act
      renderDetail(createAgentServerQueryClient());

      // Assert — the page renders its own not-found state.
      expect(
        await screen.findByText(I18nKey.AUTOMATIONS$DETAIL$NOT_FOUND_TITLE),
      ).toBeInTheDocument();
      expect(AutomationService.getAutomation).toHaveBeenCalledTimes(1);
      expect(displayErrorToast).not.toHaveBeenCalled();
    },
  );

  it("renders the not-found state when the lookup rejects with an HttpError 404", async () => {
    // Arrange — cloud transport 404s surface as the shared client's HttpError.
    vi.mocked(AutomationService.getAutomation).mockRejectedValue(
      new HttpError(404, "Not Found", { detail: "No such automation" }),
    );

    // Act
    renderDetail();

    // Assert — the 404 branch renders NotFoundState instead of the generic
    // error state.
    expect(
      await screen.findByText(I18nKey.AUTOMATIONS$DETAIL$NOT_FOUND_TITLE),
    ).toBeInTheDocument();
  });
});

describe("AutomationDetail — backend-change guard", () => {
  it("does not fetch the automation again when the active backend changes after mount", async () => {
    // Arrange — the page mounts under the local backend; the id in the URL
    // refers to a local-only automation. Wait for the initial fetch.
    renderDetail();
    await waitFor(() => {
      expect(AutomationService.getAutomation).toHaveBeenCalledTimes(1);
    });
    expect(AutomationService.getAutomation).toHaveBeenLastCalledWith("auto-1");

    // Act — flip the active backend to cloud while the detail page is
    // still mounted (the BackendSelector's redirect lands on the next
    // tick; the guard must prevent any fetch in this window).
    setActiveSelection({ backendId: cloudBackend.id });

    // Assert — no second fetch for the now-stale local id is made.
    // Give react-query a chance to react to the key change before
    // asserting.
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    expect(AutomationService.getAutomation).toHaveBeenCalledTimes(1);
  });

  it("stops rendering the stale automation once the active backend changes mid-mount", async () => {
    // Arrange — mounts under local, same as the fetch-guard test above, but
    // this asserts on the render output rather than the fetch count: picking
    // a different backend from the "Manage Backends" modal calls `setActive`
    // directly with no navigation, so the stale cached automation must not
    // keep rendering (and be actionable) under the new backend's identity.
    renderDetail();
    expect(await screen.findByText("Test Automation")).toBeInTheDocument();

    // Act — flip the active backend with no accompanying navigation.
    setActiveSelection({ backendId: cloudBackend.id });

    // Assert — the previously-rendered automation detail is gone.
    await waitFor(() => {
      expect(screen.queryByText("Test Automation")).not.toBeInTheDocument();
    });
  });

  it("closes an open delete-confirmation modal instead of letting it silently reappear after a backend switch round trip", async () => {
    // Arrange — open the kebab and choose Delete, so the confirmation modal
    // is showing before the backend ever changes.
    const user = userEvent.setup();
    renderDetail();
    await waitFor(() => {
      expect(AutomationService.getAutomation).toHaveBeenCalledTimes(1);
    });
    await user.click(screen.getByLabelText(I18nKey.AUTOMATIONS$ACTIONS_MENU));
    await user.click(
      screen.getByRole("button", { name: I18nKey.AUTOMATIONS$DELETE }),
    );
    expect(
      screen.getByText(I18nKey.AUTOMATIONS$DELETE_CONFIRM_TITLE),
    ).toBeInTheDocument();

    // Act — switch the active backend away (the guard renders null while
    // it's mismatched) and then back to the originally-mounted one, exactly
    // as reselecting the same backend from "Manage Backends" would, with no
    // navigation away from this page in between.
    setActiveSelection({ backendId: cloudBackend.id });
    await waitFor(() => {
      expect(screen.queryByText("Test Automation")).not.toBeInTheDocument();
    });
    setActiveSelection({ backendId: localBackend.id });
    expect(await screen.findByText("Test Automation")).toBeInTheDocument();

    // Assert — the confirmation modal did not pop back open unprompted.
    expect(
      screen.queryByText(I18nKey.AUTOMATIONS$DELETE_CONFIRM_TITLE),
    ).not.toBeInTheDocument();
  });

  it("shows the model field as the persisted model profile name", async () => {
    renderDetail();

    expect(await screen.findByText("daily-profile")).toBeInTheDocument();
    expect(screen.queryByText("Claude")).not.toBeInTheDocument();
  });

  it("dispatches the automation when Run now is clicked", async () => {
    renderDetail();

    const runNow = await screen.findByRole("button", {
      name: I18nKey.AUTOMATIONS$RUN_NOW,
    });
    fireEvent.click(runNow);

    await waitFor(() => {
      expect(AutomationService.dispatchAutomation).toHaveBeenCalledWith(
        "auto-1",
      );
    });
    expect(AutomationService.dispatchAutomation).toHaveBeenCalledTimes(1);
  });

  it("starts one run for a double click on Run now", async () => {
    // Arrange
    renderDetail();
    const runNow = await screen.findByRole("button", {
      name: I18nKey.AUTOMATIONS$RUN_NOW,
    });

    // Act — the second click lands before react-query reports "pending".
    fireEvent.click(runNow);
    fireEvent.click(runNow);

    // Assert
    const { displaySuccessToast } =
      await import("#/utils/custom-toast-handlers");
    await waitFor(() => expect(displaySuccessToast).toHaveBeenCalled());
    expect(AutomationService.dispatchAutomation).toHaveBeenCalledTimes(1);
  });

  it("does not dispatch when Run now is clicked on a disabled automation", async () => {
    // Arrange — the detail page loads a turned-off automation.
    vi.mocked(AutomationService.getAutomation).mockResolvedValue({
      ...automation,
      enabled: false,
    });
    const user = userEvent.setup();
    renderDetail();
    const runNow = await screen.findByRole("button", {
      name: I18nKey.AUTOMATIONS$RUN_NOW,
    });

    // Act — userEvent honors the disabled attribute and suppresses the click.
    await user.click(runNow);

    // Assert — the off-state gate prevents the dispatch API from firing.
    expect(runNow).toBeDisabled();
    expect(AutomationService.dispatchAutomation).not.toHaveBeenCalled();
  });
});

describe("AutomationDetail — edit modal state on automation change", () => {
  it("resets the edit form instead of saving stale data when the route's automationId changes while the modal is open", async () => {
    // Arrange -- two distinct automations under the same local backend.
    vi.mocked(AutomationService.getAutomation).mockImplementation(
      async (id: string) => (id === "auto-2" ? automationB : automation),
    );
    const user = userEvent.setup();
    renderDetailWithNavigation();
    await waitFor(() => {
      expect(AutomationService.getAutomation).toHaveBeenCalledWith("auto-1");
    });

    // Act -- open the Edit modal for automation A; its form seeds from A.
    await user.click(screen.getByLabelText(I18nKey.AUTOMATIONS$ACTIONS_MENU));
    await user.click(
      screen.getByRole("button", { name: I18nKey.AUTOMATIONS$EDIT }),
    );
    expect(await screen.findByTestId("edit-automation-name")).toHaveValue(
      "Test Automation",
    );

    // Act -- navigate to automation B's URL. `AutomationDetail` stays
    // mounted (same route shape, only the param changed) and the modal's
    // `isOpen` prop never toggles false -> true, so a `key`-less modal would
    // keep rendering automation A's stale form values here.
    await user.click(screen.getByText("go-to-auto-2"));
    await waitFor(() => {
      expect(AutomationService.getAutomation).toHaveBeenCalledWith("auto-2");
    });

    // Assert -- the form now reflects automation B, not leftover A data that
    // a Save click would otherwise silently write onto B.
    await waitFor(() => {
      expect(screen.getByTestId("edit-automation-name")).toHaveValue(
        "Second Automation",
      );
    });
  });
});

describe("AutomationDetail — failed actions are reported", () => {
  beforeEach(async () => {
    const { displaySuccessToast, displayErrorToast } =
      await import("#/utils/custom-toast-handlers");
    vi.mocked(displaySuccessToast).mockClear();
    vi.mocked(displayErrorToast).mockClear();
    vi.mocked(AutomationService.deleteAutomation).mockReset();
    vi.mocked(AutomationService.toggleAutomation).mockReset();
    vi.mocked(AutomationService.downloadTarball).mockReset();
  });

  it("does not toast not-found for the automation it just deleted", async () => {
    // Arrange — once deleted, any further lookup 404s.
    vi.mocked(AutomationService.getAutomation)
      .mockResolvedValueOnce(automation)
      .mockRejectedValue(
        new HttpError(404, "Not Found", { detail: "Automation not found" }),
      );
    vi.mocked(AutomationService.deleteAutomation)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValue(
        new HttpError(404, "Not Found", { detail: "Automation not found" }),
      );
    const { displayErrorToast } = await import("#/utils/custom-toast-handlers");
    const user = userEvent.setup();
    renderDetail(createAgentServerQueryClient());
    await waitFor(() => {
      expect(AutomationService.getAutomation).toHaveBeenCalledTimes(1);
    });

    // Act — open the kebab, choose Delete, confirm in the modal.
    await user.click(screen.getByLabelText(I18nKey.AUTOMATIONS$ACTIONS_MENU));
    await user.click(
      screen.getByRole("button", { name: I18nKey.AUTOMATIONS$DELETE }),
    );
    const confirm = await screen.findByRole("button", {
      name: I18nKey.AUTOMATIONS$DELETE,
    });
    // A double click lands before the button is disabled.
    fireEvent.click(confirm);
    fireEvent.click(confirm);

    // Assert
    await waitFor(() => {
      expect(AutomationService.deleteAutomation).toHaveBeenCalledWith("auto-1");
    });
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    expect(displayErrorToast).not.toHaveBeenCalled();
  });

  it("shows an error toast and closes the modal when the delete fails", async () => {
    // Arrange — confirmation proceeds but the delete call rejects.
    vi.mocked(AutomationService.deleteAutomation).mockRejectedValue(
      new HttpError(409, "Conflict", { detail: "Automation is running" }),
    );
    const { displayErrorToast } = await import("#/utils/custom-toast-handlers");
    const user = userEvent.setup();
    renderDetail();
    await waitFor(() => {
      expect(AutomationService.getAutomation).toHaveBeenCalledTimes(1);
    });

    // Act — open the kebab, choose Delete, confirm in the modal.
    await user.click(screen.getByLabelText(I18nKey.AUTOMATIONS$ACTIONS_MENU));
    await user.click(
      screen.getByRole("button", { name: I18nKey.AUTOMATIONS$DELETE }),
    );
    await user.click(
      await screen.findByRole("button", { name: I18nKey.AUTOMATIONS$DELETE }),
    );

    // Assert — the reason surfaces and the modal no longer sits open over a
    // delete that silently did nothing.
    await waitFor(() => {
      expect(displayErrorToast).toHaveBeenCalledWith("Automation is running");
    });
    await waitFor(() => {
      expect(
        screen.queryByText(I18nKey.AUTOMATIONS$DELETE_CONFIRM_TITLE),
      ).not.toBeInTheDocument();
    });
  });

  it("shows an error toast when the toggle fails", async () => {
    // Arrange — the automation is enabled, so this turns it off.
    vi.mocked(AutomationService.toggleAutomation).mockRejectedValue(
      new Error("scheduler offline"),
    );
    const { displayErrorToast } = await import("#/utils/custom-toast-handlers");
    const user = userEvent.setup();
    renderDetail();
    await waitFor(() => {
      expect(AutomationService.getAutomation).toHaveBeenCalledTimes(1);
    });

    // Act — flip the header switch.
    await user.click(
      screen.getByRole("switch", { name: I18nKey.AUTOMATIONS$TURN_OFF }),
    );

    // Assert
    await waitFor(() => {
      expect(displayErrorToast).toHaveBeenCalledWith("scheduler offline");
    });
  });

  it("disables the toggle switch while a toggle request is in flight, so a second click can't fire a redundant request", async () => {
    // Arrange — hold the toggle request open so we can observe the pending
    // (disabled) state before it settles.
    let resolveToggle: (() => void) | undefined;
    vi.mocked(AutomationService.toggleAutomation).mockReturnValue(
      new Promise((resolve) => {
        resolveToggle = () => resolve({ ...automation, enabled: false });
      }),
    );
    const user = userEvent.setup();
    renderDetail();
    await waitFor(() => {
      expect(AutomationService.getAutomation).toHaveBeenCalledTimes(1);
    });

    // Act — click the switch once; the request never settles until we say so.
    const toggle = screen.getByRole("switch", {
      name: I18nKey.AUTOMATIONS$TURN_OFF,
    });
    await user.click(toggle);

    // Assert — the switch is disabled while pending, so a second click
    // (userEvent honors `disabled`) cannot fire a second request.
    expect(toggle).toBeDisabled();
    await user.click(toggle);
    expect(AutomationService.toggleAutomation).toHaveBeenCalledTimes(1);

    // Cleanup — let the pending request settle.
    resolveToggle?.();
    await waitFor(() => {
      expect(toggle).not.toBeDisabled();
    });
  });

  it("reports a failed tarball download instead of rejecting unhandled", async () => {
    // Arrange — the tarball endpoint rejects. Previously the menu handler
    // returned the promise, so the rejection escaped and the click did
    // nothing visible.
    vi.mocked(AutomationService.downloadTarball).mockRejectedValue(
      new HttpError(404, "Not Found", { detail: "No workspace archive" }),
    );
    const { displayErrorToast } = await import("#/utils/custom-toast-handlers");
    const user = userEvent.setup();
    renderDetail();
    await waitFor(() => {
      expect(AutomationService.getAutomation).toHaveBeenCalledTimes(1);
    });

    // Act
    await user.click(screen.getByLabelText(I18nKey.AUTOMATIONS$ACTIONS_MENU));
    await user.click(
      screen.getByRole("button", {
        name: I18nKey.AUTOMATIONS$DOWNLOAD_TARBALL,
      }),
    );

    // Assert
    await waitFor(() => {
      expect(displayErrorToast).toHaveBeenCalledWith("No workspace archive");
    });
  });
});

describe("AutomationDetail — last run", () => {
  it("uses the newest run when the service never set last_triggered_at", async () => {
    const run = (id: string, startedAt: string) => ({
      id,
      status: AutomationRunStatus.COMPLETED,
      conversation_id: null,
      bash_command_id: null,
      error_detail: null,
      started_at: startedAt,
      completed_at: startedAt,
    });
    vi.mocked(AutomationService.getAutomation).mockResolvedValue({
      ...automation,
      last_triggered_at: null,
    });
    vi.mocked(AutomationService.getAutomationRuns).mockResolvedValue({
      runs: [
        run("r1", "2026-01-02T00:00:00Z"),
        run("r2", "2026-01-03T00:00:00Z"),
      ],
      total: 2,
    });

    renderDetail();

    await waitFor(() =>
      expect(AutomationService.getAutomationRuns).toHaveBeenCalled(),
    );
    await waitFor(() =>
      expect(
        screen.queryByText(I18nKey.AUTOMATIONS$DETAIL$TIME_NEVER),
      ).not.toBeInTheDocument(),
    );
  });
});
