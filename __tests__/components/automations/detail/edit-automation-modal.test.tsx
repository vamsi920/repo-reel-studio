import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { EditAutomationModal } from "#/components/features/automations/detail/edit-automation-modal";
import AutomationService from "#/api/automation-service/automation-service.api";
import ProfilesService from "#/api/profiles-service/profiles-service.api";
import { ActiveBackendProvider } from "#/contexts/active-backend-context";
import {
  __resetActiveStoreForTests,
  setActiveSelection,
  setRegisteredBackends,
} from "#/api/backend-registry/active-store";
import {
  displaySuccessToast,
  displayErrorToast,
} from "#/utils/custom-toast-handlers";
import type { Automation } from "#/types/automation";
import type { Backend } from "#/api/backend-registry/types";

vi.mock("#/api/automation-service/automation-service.api", () => ({
  default: {
    updateAutomation: vi.fn(),
    getCapabilities: vi.fn(),
  },
}));

vi.mock("#/api/profiles-service/profiles-service.api", () => ({
  default: {
    listProfiles: vi.fn(),
  },
}));

vi.mock("#/utils/custom-toast-handlers", () => ({
  displaySuccessToast: vi.fn(),
  displayErrorToast: vi.fn(),
}));

// The pinned package may publish an interface manifest whose literal copy
// replaces the host's translations. Pin the candidate to "not published" so
// these tests exercise the host defaults whatever the package ships.
vi.mock("#/manifests/manifest-sources", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#/manifests/manifest-sources")>()),
  AUTOMATION_INTERFACE_CANDIDATE: undefined,
}));

// The interface seam resolves its manifest once at module load, so the
// manifest-driven test overrides individual attribute specs here instead of
// installing a whole manifest. Empty overrides leave the host defaults —
// today's form — in force for every other test.
const specOverrides = vi.hoisted(() => ({
  current: {} as Record<string, object>,
}));
vi.mock("#/manifests/automation-interface", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("#/manifests/automation-interface")>();
  return {
    ...actual,
    getAttributeSpec: (
      name: Parameters<typeof actual.getAttributeSpec>[0],
    ) => ({
      ...actual.getAttributeSpec(name),
      ...specOverrides.current[name],
    }),
  };
});

const localBackend: Backend = {
  id: "local-1",
  name: "Local",
  host: "http://localhost:8000",
  apiKey: "session-key",
  kind: "local",
};

const dailyAutomation: Automation = {
  id: "auto-1",
  name: "Daily digest",
  prompt: "Summarize yesterday's PRs",
  trigger: { type: "cron", schedule: "0 9 * * *" },
  enabled: true,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  timezone: "America/Los_Angeles",
};

const customAutomation: Automation = {
  ...dailyAutomation,
  id: "auto-2",
  name: "Twice daily",
  trigger: { type: "cron", schedule: "0 9,17 * * *" },
};

// A custom schedule whose time is still a plain minute/hour pair (monthly on
// the 1st). The presets cannot express it, but its time can be edited.
const monthlyAutomation: Automation = {
  ...dailyAutomation,
  id: "auto-5",
  name: "Monthly report",
  trigger: { type: "cron", schedule: "0 9 1 * *" },
};

// A schedule automation pinned to a concrete LLM profile, used to exercise
// the profile picker (the base fixtures intentionally leave `model` unset).
const modeledAutomation: Automation = {
  ...dailyAutomation,
  id: "auto-3",
  model: "fast",
};

// An automation carrying an explicit run timeout (in seconds). The base
// fixtures intentionally leave `timeout` unset.
const timeoutAutomation: Automation = {
  ...dailyAutomation,
  id: "auto-4",
  timeout: 600,
};

const profilesResponse = {
  profiles: [
    {
      name: "fast",
      model: "anthropic/claude-haiku-4-5",
      base_url: null,
      api_key_set: true,
    },
    {
      name: "careful",
      model: "anthropic/claude-opus-4-8",
      base_url: null,
      api_key_set: true,
    },
  ],
  active_profile: "fast",
};

function renderModal(automation: Automation) {
  const onClose = vi.fn();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <ActiveBackendProvider>
        <EditAutomationModal automation={automation} isOpen onClose={onClose} />
      </ActiveBackendProvider>
    </QueryClientProvider>,
  );
  return { ...utils, onClose };
}

beforeEach(() => {
  vi.clearAllMocks();
  specOverrides.current = {};
  __resetActiveStoreForTests();
  setRegisteredBackends([localBackend]);
  setActiveSelection({ backendId: localBackend.id });
  // Default to no profiles; tests that exercise the picker override this.
  vi.mocked(ProfilesService.listProfiles).mockResolvedValue({
    profiles: [],
    active_profile: null,
  });
  vi.mocked(AutomationService.getCapabilities).mockResolvedValue({
    ready: true,
    maxAutomationTimeoutSeconds: 900,
    triggerKinds: ["cron"],
    eventSources: [],
    eventTypes: [],
    triggers: {},
    features: [],
  });
});

describe("EditAutomationModal", () => {
  it("pre-fills current values and PATCHes only the fields that changed", async () => {
    // Arrange — daily automation at 09:00 with a known prompt. The
    // backend will echo back the merged result.
    vi.mocked(AutomationService.updateAutomation).mockResolvedValue({
      ...dailyAutomation,
      name: "Morning digest",
      prompt: "Summarize today's open PRs",
      trigger: { type: "cron", schedule: "30 10 * * *" },
    });
    const user = userEvent.setup();
    const { onClose } = renderModal(dailyAutomation);

    // Sanity-check pre-fill: the inputs reflect the existing automation
    // before the user edits anything.
    const nameInput = screen.getByTestId(
      "edit-automation-name",
    ) as HTMLInputElement;
    const timeInput = screen.getByTestId(
      "edit-automation-time",
    ) as HTMLInputElement;
    expect(nameInput.value).toBe("Daily digest");
    expect(timeInput.value).toBe("09:00");

    // Act — change name, prompt, and time; leave frequency at Daily.
    await user.clear(nameInput);
    await user.type(nameInput, "Morning digest");
    const promptInput = screen.getByTestId("edit-automation-prompt");
    await user.clear(promptInput);
    await user.type(promptInput, "Summarize today's open PRs");
    await user.clear(timeInput);
    await user.type(timeInput, "10:30");
    await user.click(screen.getByTestId("edit-automation-save"));

    // Assert — PATCH body contains exactly the diff (no untouched
    // fields like enabled/repository), and the success path closes
    // the modal + toasts the user.
    await waitFor(() => {
      expect(AutomationService.updateAutomation).toHaveBeenCalledTimes(1);
    });
    expect(AutomationService.updateAutomation).toHaveBeenCalledWith("auto-1", {
      name: "Morning digest",
      prompt: "Summarize today's open PRs",
      trigger: { type: "cron", schedule: "30 10 * * *" },
    });
    await waitFor(() => {
      expect(displaySuccessToast).toHaveBeenCalledTimes(1);
    });
    expect(onClose).toHaveBeenCalled();
  });

  it("blocks submit and shows a validation error when the name is empty", async () => {
    // Arrange
    const user = userEvent.setup();
    renderModal(dailyAutomation);

    // Act — clear the name and try to save.
    const nameInput = screen.getByTestId("edit-automation-name");
    await user.clear(nameInput);
    await user.click(screen.getByTestId("edit-automation-save"));

    // Assert — no PATCH fired, inline error appears.
    expect(AutomationService.updateAutomation).not.toHaveBeenCalled();
    expect(
      screen.getByTestId("edit-automation-name-error"),
    ).toBeInTheDocument();
  });

  it("renders custom-schedule hint and skips schedule mutation for non-preset cron", async () => {
    // Arrange — schedule "0 9,17 * * *" is not a Daily/Weekdays/Weekly
    // preset; the modal must treat it as read-only for frequency but
    // still allow editing the prompt/name.
    vi.mocked(AutomationService.updateAutomation).mockResolvedValue(
      customAutomation,
    );
    const user = userEvent.setup();
    renderModal(customAutomation);

    // The hint surfaces so the user understands why frequency is
    // disabled; this is the user-visible signal that we're in
    // custom mode.
    expect(screen.getByTestId("custom-schedule-hint")).toBeInTheDocument();

    // Act — change only the name and save.
    const nameInput = screen.getByTestId("edit-automation-name");
    await user.clear(nameInput);
    await user.type(nameInput, "Renamed");
    await user.click(screen.getByTestId("edit-automation-save"));

    // Assert — the PATCH body does NOT include a trigger override, so
    // the user's hand-tuned cron is preserved.
    await waitFor(() => {
      expect(AutomationService.updateAutomation).toHaveBeenCalledTimes(1);
    });
    const [, body] = vi.mocked(AutomationService.updateAutomation).mock
      .calls[0];
    expect(body).not.toHaveProperty("trigger");
    expect(body).toMatchObject({ name: "Renamed" });
  });

  it("re-times a custom cron whose minute and hour are plain fields", async () => {
    // Arrange — "0 9 1 * *" is custom (monthly), yet the modal pre-fills
    // 09:00 and offers the time field. Previously an edit there was
    // accepted and then silently dropped on save: the PATCH only ever
    // carried a trigger for preset schedules, so the modal closed with
    // nothing sent and nothing said.
    vi.mocked(AutomationService.updateAutomation).mockResolvedValue({
      ...monthlyAutomation,
      trigger: { type: "cron", schedule: "30 10 1 * *" },
    });
    const user = userEvent.setup();
    const { onClose } = renderModal(monthlyAutomation);

    const timeInput = screen.getByTestId(
      "edit-automation-time",
    ) as HTMLInputElement;
    expect(timeInput.value).toBe("09:00");
    expect(timeInput).not.toBeDisabled();

    // Act — move the time only.
    await user.clear(timeInput);
    await user.type(timeInput, "10:30");
    await user.click(screen.getByTestId("edit-automation-save"));

    // Assert — the day/month/weekday fields are kept, only the time moves.
    await waitFor(() => {
      expect(AutomationService.updateAutomation).toHaveBeenCalledTimes(1);
    });
    expect(AutomationService.updateAutomation).toHaveBeenCalledWith("auto-5", {
      trigger: { type: "cron", schedule: "30 10 1 * *" },
    });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("disables the time field for a custom cron with no single time", async () => {
    // Arrange — "0 9,17 * * *" runs twice a day; there is no one time to
    // offer, and substituting one would drop the other run. The field used
    // to render enabled and empty, inviting an edit that could never save.
    renderModal(customAutomation);

    // Assert
    const timeInput = screen.getByTestId(
      "edit-automation-time",
    ) as HTMLInputElement;
    expect(timeInput.value).toBe("");
    expect(timeInput).toBeDisabled();
  });

  it("surfaces an error toast and keeps the modal open when the update fails", async () => {
    // Arrange — backend rejects the PATCH.
    vi.mocked(AutomationService.updateAutomation).mockRejectedValue(
      new Error("backend down"),
    );
    const user = userEvent.setup();
    const { onClose } = renderModal(dailyAutomation);

    // Act — change the time to force a non-empty diff, then save.
    const timeInput = screen.getByTestId("edit-automation-time");
    await user.clear(timeInput);
    await user.type(timeInput, "10:30");
    await user.click(screen.getByTestId("edit-automation-save"));

    // Assert — error toast fired, modal stays open.
    await waitFor(() => {
      expect(displayErrorToast).toHaveBeenCalledTimes(1);
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("persists the newly selected LLM profile in the update payload", async () => {
    // Arrange — automation currently runs on the "fast" profile, with a
    // second "careful" profile available to switch to.
    vi.mocked(ProfilesService.listProfiles).mockResolvedValue(profilesResponse);
    vi.mocked(AutomationService.updateAutomation).mockResolvedValue({
      ...modeledAutomation,
      model: "careful",
    });
    const user = userEvent.setup();
    const { onClose } = renderModal(modeledAutomation);

    // The picker pre-fills with the automation's current profile once the
    // available profiles have loaded.
    await waitFor(() =>
      expect(screen.getByLabelText("AUTOMATIONS$DETAIL$MODEL")).toHaveValue(
        "fast",
      ),
    );

    // Act — switch to "careful" and save.
    await user.click(screen.getByLabelText("AUTOMATIONS$DETAIL$MODEL"));
    await user.click(await screen.findByText("careful"));
    await user.click(screen.getByTestId("edit-automation-save"));

    // Assert — only the profile changed, so the PATCH carries just `model`.
    await waitFor(() => {
      expect(AutomationService.updateAutomation).toHaveBeenCalledTimes(1);
    });
    expect(AutomationService.updateAutomation).toHaveBeenCalledWith("auto-3", {
      model: "careful",
    });
    expect(onClose).toHaveBeenCalled();
  });

  it("resets the LLM profile to active when 'Active profile' is selected", async () => {
    // Arrange — automation pinned to "fast"; the backend re-resolves a null
    // model back to whatever profile is active.
    vi.mocked(ProfilesService.listProfiles).mockResolvedValue(profilesResponse);
    vi.mocked(AutomationService.updateAutomation).mockResolvedValue({
      ...modeledAutomation,
      model: "fast",
    });
    const user = userEvent.setup();
    renderModal(modeledAutomation);

    // The picker pre-fills with the pinned profile once profiles have loaded.
    await waitFor(() =>
      expect(screen.getByLabelText("AUTOMATIONS$DETAIL$MODEL")).toHaveValue(
        "fast",
      ),
    );

    // Act — clear the pin via the "Active profile" option, then save.
    await user.click(screen.getByLabelText("AUTOMATIONS$DETAIL$MODEL"));
    await user.click(await screen.findByText("COMMON$ACTIVE_PROFILE"));
    await user.click(screen.getByTestId("edit-automation-save"));

    // Assert — the PATCH carries model: null so the backend resets to active.
    await waitFor(() => {
      expect(AutomationService.updateAutomation).toHaveBeenCalledTimes(1);
    });
    expect(AutomationService.updateAutomation).toHaveBeenCalledWith("auto-3", {
      model: null,
    });
  });

  it("omits the LLM profile from the payload when it is left unchanged", async () => {
    // Arrange — profiles available; the user will only rename the automation.
    vi.mocked(ProfilesService.listProfiles).mockResolvedValue(profilesResponse);
    vi.mocked(AutomationService.updateAutomation).mockResolvedValue(
      modeledAutomation,
    );
    const user = userEvent.setup();
    renderModal(modeledAutomation);

    // Ensure we're on the profiles-available path before editing.
    await screen.findByLabelText("AUTOMATIONS$DETAIL$MODEL");

    // Act — change only the name; leave the profile on "fast".
    const nameInput = screen.getByTestId("edit-automation-name");
    await user.clear(nameInput);
    await user.type(nameInput, "Renamed digest");
    await user.click(screen.getByTestId("edit-automation-save"));

    // Assert — the PATCH renames but does not resend the unchanged profile.
    await waitFor(() => {
      expect(AutomationService.updateAutomation).toHaveBeenCalledTimes(1);
    });
    const [, body] = vi.mocked(AutomationService.updateAutomation).mock
      .calls[0];
    expect(body).toMatchObject({ name: "Renamed digest" });
    expect(body).not.toHaveProperty("model");
  });

  it("hides the LLM profile picker when no profiles are available", async () => {
    // Arrange — beforeEach already mocks an empty profile list.
    renderModal(dailyAutomation);

    // Assert — once the (empty) profile list resolves, no picker is offered.
    await waitFor(() => {
      expect(
        screen.queryByLabelText("AUTOMATIONS$DETAIL$MODEL"),
      ).not.toBeInTheDocument();
    });
  });

  it("pre-fills the timeout and sends the new value when it changes", async () => {
    // Arrange — automation currently times out after 600s.
    vi.mocked(AutomationService.updateAutomation).mockResolvedValue({
      ...timeoutAutomation,
      timeout: 900,
    });
    const user = userEvent.setup();
    renderModal(timeoutAutomation);

    // Sanity-check pre-fill before editing.
    const timeoutInput = screen.getByTestId(
      "edit-automation-timeout",
    ) as HTMLInputElement;
    expect(timeoutInput.value).toBe("600");

    // Act — raise the timeout to the deployment's 900-second maximum and save.
    await user.clear(timeoutInput);
    await user.type(timeoutInput, "900");
    await user.click(screen.getByTestId("edit-automation-save"));

    // Assert — the PATCH carries just the new timeout.
    await waitFor(() => {
      expect(AutomationService.updateAutomation).toHaveBeenCalledTimes(1);
    });
    expect(AutomationService.updateAutomation).toHaveBeenCalledWith("auto-4", {
      timeout: 900,
    });
  });

  it("sends timeout: null when the timeout field is cleared", async () => {
    // Arrange — automation has an explicit 600s timeout.
    vi.mocked(AutomationService.updateAutomation).mockResolvedValue({
      ...timeoutAutomation,
      timeout: null,
    });
    const user = userEvent.setup();
    renderModal(timeoutAutomation);

    // Act — clear the field to fall back to the server default, then save.
    await user.clear(screen.getByTestId("edit-automation-timeout"));
    await user.click(screen.getByTestId("edit-automation-save"));

    // Assert — the PATCH resets the stored timeout to null.
    await waitFor(() => {
      expect(AutomationService.updateAutomation).toHaveBeenCalledTimes(1);
    });
    expect(AutomationService.updateAutomation).toHaveBeenCalledWith("auto-4", {
      timeout: null,
    });
  });

  it("blocks submit and shows a validation error for an out-of-range timeout", async () => {
    // Arrange
    const user = userEvent.setup();
    renderModal(timeoutAutomation);
    await waitFor(() => {
      expect(screen.getByTestId("edit-automation-timeout")).toHaveAttribute(
        "max",
        "900",
      );
    });

    // Act — enter a timeout beyond the deployment's cap and try to save.
    const timeoutInput = screen.getByTestId("edit-automation-timeout");
    await user.clear(timeoutInput);
    await user.type(timeoutInput, "901");
    await user.click(screen.getByTestId("edit-automation-save"));

    // Assert — no PATCH fired, inline error appears.
    expect(AutomationService.updateAutomation).not.toHaveBeenCalled();
    expect(
      screen.getByTestId("edit-automation-timeout-error"),
    ).toBeInTheDocument();
  });

  it("never lets the manifest raise the deployment timeout ceiling", async () => {
    // Arrange — the manifest offers 1200 seconds while the service owns 900.
    specOverrides.current = { timeout: { max: 1200 } };
    renderModal(timeoutAutomation);

    // Assert — the service value is the effective maximum.
    await waitFor(() => {
      expect(screen.getByTestId("edit-automation-timeout")).toHaveAttribute(
        "max",
        "900",
      );
    });
  });

  it("lets the manifest lower the deployment timeout ceiling", async () => {
    // Arrange — this automation surface imposes a stricter product policy.
    specOverrides.current = { timeout: { max: 600 } };
    renderModal(timeoutAutomation);

    // Assert — the lower manifest value wins over the service maximum.
    await waitFor(() => {
      expect(screen.getByTestId("edit-automation-timeout")).toHaveAttribute(
        "max",
        "600",
      );
    });
  });

  it("blocks submit for a manifest-declared timeout floor, not just a cosmetic input hint", async () => {
    // Arrange — the manifest requires at least a full minute per run. The
    // form renders `noValidate`, so only `validateAutomationTimeout` itself
    // (not the browser) can actually enforce this.
    specOverrides.current = { timeout: { min: 60 } };
    const user = userEvent.setup();
    renderModal(timeoutAutomation);
    await waitFor(() => {
      expect(screen.getByTestId("edit-automation-timeout")).toHaveAttribute(
        "min",
        "60",
      );
    });

    // Act — enter a positive value that is still below the manifest's floor.
    const timeoutInput = screen.getByTestId("edit-automation-timeout");
    await user.clear(timeoutInput);
    await user.type(timeoutInput, "5");
    await user.click(screen.getByTestId("edit-automation-save"));

    // Assert — no PATCH fired, inline error appears.
    expect(AutomationService.updateAutomation).not.toHaveBeenCalled();
    expect(
      screen.getByTestId("edit-automation-timeout-error"),
    ).toBeInTheDocument();
  });

  it("renders only the attributes the interface manifest declares, with its copy", async () => {
    // Arrange — an admitted manifest that omits `prompt` and relabels `name`.
    specOverrides.current = {
      prompt: { present: false },
      name: { label: "Widget name" },
    };
    renderModal(dailyAutomation);

    // Assert — the prompt control is gone and the manifest's label shows in
    // place of the host translation.
    expect(
      screen.queryByTestId("edit-automation-prompt"),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Widget name")).toBeInTheDocument();
  });

  it("keeps an in-progress edit across a background refetch of the automation", async () => {
    // Arrange -- the modal stays mounted on the detail route and receives
    // `automation` straight from react-query. A background refetch (mutation
    // invalidation, refetchOnWindowFocus) hands it a new object with the same
    // id/content but a different reference; that used to re-run the "reset
    // form on open" effect and silently overwrite whatever the user was
    // mid-typing.
    const onClose = vi.fn();
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <ActiveBackendProvider>
          <EditAutomationModal
            automation={dailyAutomation}
            isOpen
            onClose={onClose}
          />
        </ActiveBackendProvider>
      </QueryClientProvider>,
    );

    const user = userEvent.setup();
    const nameInput = screen.getByTestId(
      "edit-automation-name",
    ) as HTMLInputElement;
    await user.clear(nameInput);
    await user.type(nameInput, "Mid-edit name");

    // Act -- simulate the refetch: same data, new object reference.
    rerender(
      <QueryClientProvider client={queryClient}>
        <ActiveBackendProvider>
          <EditAutomationModal
            automation={{ ...dailyAutomation }}
            isOpen
            onClose={onClose}
          />
        </ActiveBackendProvider>
      </QueryClientProvider>,
    );

    // Assert -- the user's in-progress edit survives.
    expect(nameInput.value).toBe("Mid-edit name");
  });

  it("closes on Escape while focus is inside the dialog", async () => {
    // Arrange -- the modal used to build its own backdrop/close markup
    // instead of the shared `ModalBackdrop`, with an Escape handler on a DOM
    // sibling of the dialog content that a keydown bubbling up from a
    // focused form control could never reach. Confirm the fix wires Escape
    // through correctly.
    const user = userEvent.setup();
    const { onClose } = renderModal(dailyAutomation);

    await user.keyboard("{Escape}");

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("omits the timeout from the payload when it is left unchanged", async () => {
    // Arrange
    vi.mocked(AutomationService.updateAutomation).mockResolvedValue(
      timeoutAutomation,
    );
    const user = userEvent.setup();
    renderModal(timeoutAutomation);

    // Act — rename the automation but leave the timeout at 600.
    const nameInput = screen.getByTestId("edit-automation-name");
    await user.clear(nameInput);
    await user.type(nameInput, "Renamed digest");
    await user.click(screen.getByTestId("edit-automation-save"));

    // Assert — the PATCH renames but does not resend the unchanged timeout.
    await waitFor(() => {
      expect(AutomationService.updateAutomation).toHaveBeenCalledTimes(1);
    });
    const [, body] = vi.mocked(AutomationService.updateAutomation).mock
      .calls[0];
    expect(body).toMatchObject({ name: "Renamed digest" });
    expect(body).not.toHaveProperty("timeout");
  });
});

describe("EditAutomationModal GitHub triggers", () => {
  // Benchmark finding: a GitHub trigger with a typo in its condition could
  // only be fixed by deleting and recreating the automation.
  it("lets the condition of an app-built GitHub trigger be corrected", async () => {
    const automation: Automation = {
      ...dailyAutomation,
      id: "auto-gh",
      trigger: {
        type: "event",
        source: "github",
        on: "issue_comment.created",
        filter:
          "repository.full_name == 'acme/app' && (icontains(comment.body, '/neo/neo'))",
      },
    };
    vi.mocked(AutomationService.updateAutomation).mockResolvedValue(automation);
    const user = userEvent.setup();
    renderModal(automation);

    const match = screen.getByTestId(
      "edit-automation-github-match",
    ) as HTMLInputElement;
    expect(match.value).toBe("/neo/neo");
    await user.clear(match);
    await user.type(match, "/neo");
    await user.click(screen.getByTestId("edit-automation-save"));

    await waitFor(() => {
      expect(AutomationService.updateAutomation).toHaveBeenCalledWith(
        "auto-gh",
        {
          trigger: {
            type: "event",
            source: "github",
            on: "issue_comment.created",
            filter:
              "repository.full_name == 'acme/app' && (icontains(comment.body, '/neo'))",
          },
        },
      );
    });
  });

  it("drops the condition when the new event gives it another meaning", async () => {
    const automation: Automation = {
      ...dailyAutomation,
      id: "auto-gh",
      trigger: {
        type: "event",
        source: "github",
        on: "issues.opened",
        filter:
          "repository.full_name == 'acme/app' && (icontains(issue.title, 'bug'))",
      },
    };
    const user = userEvent.setup();
    renderModal(automation);

    await user.click(screen.getByTestId("edit-automation-github-event"));
    await user.click(
      await screen.findByRole("option", {
        name: "AUTOMATIONS$GITHUB_EVENT_PUSH",
      }),
    );

    expect(screen.getByTestId("edit-automation-github-match")).toHaveValue("");
  });
});
