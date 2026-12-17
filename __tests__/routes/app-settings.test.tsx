import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RouterProvider, createMemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AppSettingsScreen from "#/routes/app-settings";
import SettingsService from "#/api/settings-service/settings-service.api";
import { MOCK_DEFAULT_USER_SETTINGS } from "#/mocks/handlers";
import { Settings } from "#/types/settings";
import ProfilesService from "#/api/profiles-service/profiles-service.api";
import { SETTINGS_QUERY_KEYS } from "#/hooks/query/query-keys";
import { getI18n } from "#/i18n";
import * as toasts from "#/utils/custom-toast-handlers";

const activeBackendState = vi.hoisted(() => ({
  kind: "local" as "local" | "cloud",
}));

vi.mock("#/contexts/active-backend-context", () => ({
  useActiveBackend: () => ({
    backend: { kind: activeBackendState.kind },
    orgId: null,
  }),
}));

function buildSettings(overrides: Partial<Settings> = {}): Settings {
  return {
    ...MOCK_DEFAULT_USER_SETTINGS,
    ...overrides,
    agent_settings: {
      ...MOCK_DEFAULT_USER_SETTINGS.agent_settings,
      ...overrides.agent_settings,
    },
    conversation_settings: {
      ...MOCK_DEFAULT_USER_SETTINGS.conversation_settings,
      ...overrides.conversation_settings,
    },
  };
}

function renderAppSettingsScreen() {
  // AppSettingsScreen calls `useNavigate()` (for the sign-out flow), which
  // requires a Router context -- render it through a MemoryRouter like the
  // other route-level screens' tests do.
  const router = createMemoryRouter(
    [{ path: "/settings/app", Component: AppSettingsScreen }],
    { initialEntries: ["/settings/app"] },
  );
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return {
    queryClient,
    ...render(<RouterProvider router={router} />, {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    }),
  };
}

describe("AppSettingsScreen", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    activeBackendState.kind = "local";
  });

  it("renders the OSS application settings form", async () => {
    vi.spyOn(SettingsService, "getSettings").mockResolvedValue(
      buildSettings({
        git_user_name: "octocat",
        git_user_email: "octocat@example.com",
      }),
    );

    renderAppSettingsScreen();

    const analyticsSwitch = await screen.findByTestId(
      "enable-analytics-switch",
    );

    expect(analyticsSwitch).toBeInTheDocument();
    expect(screen.getByTestId("git-user-name-input")).toHaveValue("octocat");
    expect(screen.getByTestId("git-user-email-input")).toHaveValue(
      "octocat@example.com",
    );
    expect(
      screen.getByText("SETTINGS$CONVERSATION_TITLES"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", {
        name: "SETTINGS$TITLE_GENERATION_MODEL",
      }),
    ).toHaveValue("SETTINGS$TITLE_GENERATION_AUTOMATIC");
  });

  it("renders the analytics toggle as checked and disabled for cloud backends", async () => {
    activeBackendState.kind = "cloud";
    vi.spyOn(SettingsService, "getSettings").mockResolvedValue(
      buildSettings({ user_consents_to_analytics: false }),
    );

    renderAppSettingsScreen();

    const analyticsSwitch = await screen.findByTestId(
      "enable-analytics-switch",
    );
    const submitButton = screen.getByTestId("submit-button");

    expect(analyticsSwitch).toBeChecked();
    expect(analyticsSwitch).toBeDisabled();

    await userEvent.click(analyticsSwitch);
    expect(submitButton).toBeDisabled();
  });

  it("does not submit analytics consent for cloud backends", async () => {
    activeBackendState.kind = "cloud";
    const saveSettingsSpy = vi
      .spyOn(SettingsService, "saveSettings")
      .mockResolvedValue(true);
    vi.spyOn(SettingsService, "getSettings").mockResolvedValue(
      buildSettings({ user_consents_to_analytics: false }),
    );

    renderAppSettingsScreen();

    const user = userEvent.setup();
    await user.click(
      await screen.findByTestId("enable-sound-notifications-switch"),
    );
    await user.click(screen.getByTestId("submit-button"));

    await waitFor(() => {
      expect(saveSettingsSpy).toHaveBeenCalledWith(
        expect.not.objectContaining({
          user_consents_to_analytics: expect.anything(),
        }),
      );
    });
  });

  it("resyncs the sound-notifications switch to a later settings change once its own save has succeeded", async () => {
    const saveSettingsSpy = vi
      .spyOn(SettingsService, "saveSettings")
      .mockResolvedValue(true);
    const getSettingsSpy = vi
      .spyOn(SettingsService, "getSettings")
      .mockResolvedValue(buildSettings({ enable_sound_notifications: false }));

    const { queryClient } = renderAppSettingsScreen();

    const user = userEvent.setup();
    const soundSwitch = await screen.findByTestId(
      "enable-sound-notifications-switch",
    );
    expect(soundSwitch).not.toBeChecked();

    // User flips it on. The refetch triggered by this save's own query
    // invalidation reports back exactly what was saved.
    await user.click(soundSwitch);
    expect(soundSwitch).toBeChecked();
    getSettingsSpy.mockResolvedValue(
      buildSettings({ enable_sound_notifications: true }),
    );
    await user.click(screen.getByTestId("submit-button"));

    await waitFor(() => {
      expect(saveSettingsSpy).toHaveBeenCalledWith(
        expect.objectContaining({ enable_sound_notifications: true }),
      );
    });
    await waitFor(() => {
      expect(
        screen.getByTestId("enable-sound-notifications-switch"),
      ).toBeChecked();
    });

    // Some time later (another tab, a background refetch) the settings
    // query is invalidated and now reports the value is actually off again.
    // With the save already having succeeded, the switch's "touched" guard
    // must have been released so this later, unrelated change is honored
    // instead of leaving the switch stuck on the user's last click forever.
    getSettingsSpy.mockResolvedValue(
      buildSettings({ enable_sound_notifications: false }),
    );
    await queryClient.invalidateQueries({
      queryKey: SETTINGS_QUERY_KEYS.byScope("personal"),
    });

    await waitFor(() => {
      expect(
        screen.getByTestId("enable-sound-notifications-switch"),
      ).not.toBeChecked();
    });
  });

  it("saves updated git author details in OSS mode", async () => {
    const saveSettingsSpy = vi
      .spyOn(SettingsService, "saveSettings")
      .mockResolvedValue(true);

    vi.spyOn(SettingsService, "getSettings").mockResolvedValue(
      buildSettings({
        git_user_name: "octocat",
        git_user_email: "octocat@example.com",
      }),
    );

    renderAppSettingsScreen();

    const user = userEvent.setup();
    const nameInput = await screen.findByTestId("git-user-name-input");

    await user.clear(nameInput);
    await user.type(nameInput, "monalisa");
    await user.click(screen.getByTestId("submit-button"));

    await waitFor(() => {
      expect(saveSettingsSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          git_user_name: "monalisa",
          git_user_email: "octocat@example.com",
        }),
      );
    });
  });

  it("does not enable Save just from filtering the language dropdown without selecting", async () => {
    vi.spyOn(SettingsService, "getSettings").mockResolvedValue(
      buildSettings({ language: "en" }),
    );

    renderAppSettingsScreen();

    const user = userEvent.setup();
    const languageInput = await screen.findByRole("combobox", {
      name: "SETTINGS$LANGUAGE",
    });
    const submitButton = screen.getByTestId("submit-button");

    expect(submitButton).toBeDisabled();

    await user.click(languageInput);
    await user.type(languageInput, "Ar");

    expect(submitButton).toBeDisabled();
  });

  it("enables Save and submits the new language once one is actually selected", async () => {
    const saveSettingsSpy = vi
      .spyOn(SettingsService, "saveSettings")
      .mockResolvedValue(true);
    vi.spyOn(SettingsService, "getSettings").mockResolvedValue(
      buildSettings({ language: "en" }),
    );

    renderAppSettingsScreen();

    const user = userEvent.setup();
    const languageInput = await screen.findByRole("combobox", {
      name: "SETTINGS$LANGUAGE",
    });
    await user.click(languageInput);
    await user.click(await screen.findByText("العربية"));

    const submitButton = screen.getByTestId("submit-button");
    expect(submitButton).toBeEnabled();

    await user.click(submitButton);

    await waitFor(() => {
      expect(saveSettingsSpy).toHaveBeenCalledWith(
        expect.objectContaining({ language: "ar" }),
      );
    });

    // Regression: the form reset after a save put the previous language back,
    // and the next save (of anything on the page) wrote it.
    await waitFor(() =>
      expect(screen.getByTestId("submit-button")).toBeDisabled(),
    );
    expect(languageInput).toHaveValue("العربية");
  });

  it("confirms a language change in the language just chosen", async () => {
    vi.spyOn(SettingsService, "saveSettings").mockResolvedValue(true);
    vi.spyOn(SettingsService, "getSettings").mockResolvedValue(
      buildSettings({ language: "en" }),
    );
    let language = "en";
    vi.spyOn(getI18n(), "changeLanguage").mockImplementation(async (next) => {
      language = next ?? "en";
      return getI18n().t;
    });
    vi.spyOn(getI18n(), "t").mockImplementation(
      ((key: string) => `${language}:${key}`) as never,
    );
    const toast = vi
      .spyOn(toasts, "displaySuccessToast")
      .mockImplementation(() => undefined as never);
    renderAppSettingsScreen();
    const user = userEvent.setup();

    await user.click(
      await screen.findByRole("combobox", { name: "SETTINGS$LANGUAGE" }),
    );
    await user.click(await screen.findByText("العربية"));
    await user.click(screen.getByTestId("submit-button"));

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith("ar:SETTINGS$SAVED"),
    );
  });

  it("shows an unsaved-changes notice near the top controls until the page is saved", async () => {
    const saveSettingsSpy = vi
      .spyOn(SettingsService, "saveSettings")
      .mockResolvedValue(true);
    const getSettingsSpy = vi
      .spyOn(SettingsService, "getSettings")
      .mockResolvedValue(buildSettings({ enable_sound_notifications: false }));

    renderAppSettingsScreen();

    const user = userEvent.setup();
    const soundSwitch = await screen.findByTestId(
      "enable-sound-notifications-switch",
    );

    // Arrange/Assert: nothing changed yet, so no notice.
    expect(
      screen.queryByTestId("app-settings-unsaved-changes-notice"),
    ).not.toBeInTheDocument();

    // Act: toggling a control up here doesn't visibly move the Save button,
    // which lives under the unrelated Git Settings section further down.
    await user.click(soundSwitch);

    // Assert: the page now tells the user there's something to save.
    expect(
      screen.getByTestId("app-settings-unsaved-changes-notice"),
    ).toBeInTheDocument();

    // The save's own query invalidation triggers a refetch, which reports
    // back exactly what was just saved (mirrors the resync test above).
    getSettingsSpy.mockResolvedValue(
      buildSettings({ enable_sound_notifications: true }),
    );
    await user.click(screen.getByTestId("submit-button"));

    await waitFor(() => {
      expect(saveSettingsSpy).toHaveBeenCalledWith(
        expect.objectContaining({ enable_sound_notifications: true }),
      );
    });
    await waitFor(() => {
      expect(
        screen.queryByTestId("app-settings-unsaved-changes-notice"),
      ).not.toBeInTheDocument();
    });
  });

  it("keeps the unsaved-changes notice and the edited value when the save request fails", async () => {
    const saveSettingsSpy = vi
      .spyOn(SettingsService, "saveSettings")
      .mockRejectedValue(new Error("network error"));
    vi.spyOn(SettingsService, "getSettings").mockResolvedValue(
      buildSettings({ git_user_name: "original-name" }),
    );

    renderAppSettingsScreen();

    const user = userEvent.setup();
    const gitUserNameInput = await screen.findByTestId("git-user-name-input");

    expect(
      screen.queryByTestId("app-settings-unsaved-changes-notice"),
    ).not.toBeInTheDocument();

    await user.clear(gitUserNameInput);
    await user.type(gitUserNameInput, "edited-name");

    expect(
      screen.getByTestId("app-settings-unsaved-changes-notice"),
    ).toBeInTheDocument();

    await user.click(screen.getByTestId("submit-button"));

    await waitFor(() => {
      expect(saveSettingsSpy).toHaveBeenCalledWith(
        expect.objectContaining({ git_user_name: "edited-name" }),
      );
    });

    // The save failed -- the notice must stay so the user knows their edit
    // was NOT persisted, and the input must still show the unsaved edit
    // rather than being silently reverted to the last-saved value.
    expect(
      screen.getByTestId("app-settings-unsaved-changes-notice"),
    ).toBeInTheDocument();
    expect(gitUserNameInput).toHaveValue("edited-name");
    expect(screen.getByTestId("submit-button")).not.toBeDisabled();
  });

  it("saves a dedicated title generation profile", async () => {
    vi.spyOn(ProfilesService, "listProfiles").mockResolvedValue({
      profiles: [
        {
          name: "Titles",
          model: "anthropic/claude-haiku-3-5",
          base_url: null,
          api_key_set: true,
        },
      ],
      active_profile: null,
    });
    vi.spyOn(SettingsService, "getSettings").mockResolvedValue(buildSettings());
    const saveSettingsSpy = vi
      .spyOn(SettingsService, "saveSettings")
      .mockResolvedValue(true);

    renderAppSettingsScreen();

    const user = userEvent.setup();
    const input = await screen.findByRole("combobox", {
      name: "SETTINGS$TITLE_GENERATION_MODEL",
    });
    await user.click(input);
    await user.click(
      await screen.findByText("SETTINGS$TITLE_GENERATION_PROFILE_OPTION"),
    );
    await user.click(screen.getByTestId("submit-button"));

    await waitFor(() => {
      expect(saveSettingsSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          title_llm_profile: "Titles",
        }),
      );
    });
  });
});
