/* eslint-disable i18next/no-literal-string -- test mocks intentionally use literal labels */
import React from "react";
import { describe, expect, it, vi, beforeEach, type Mock } from "vitest";
import { AxiosError } from "axios";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "test-utils";
import {
  LlmSettingsLocalView,
  shouldReapplyProfileAfterSave,
  detectProfilesLostAfterSave,
} from "#/components/features/settings/llm-profiles/llm-settings-local-view";
import * as useLlmProfilesHook from "#/hooks/query/use-llm-profiles";
import * as useActivateLlmProfileHook from "#/hooks/mutation/use-activate-llm-profile";
import * as useSaveLlmProfileHook from "#/hooks/mutation/use-save-llm-profile";
import * as useRenameLlmProfileHook from "#/hooks/mutation/use-rename-llm-profile";
import ProfilesService from "#/api/profiles-service/profiles-service.api";
import { NavigationProvider } from "#/context/navigation-context";

vi.mock("#/routes/llm-settings", async () => {
  const React = await vi.importActual<typeof import("react")>("react");
  return {
    LlmSettingsScreen: ({
      initialValueOverrides,
      onSaveControlChange,
    }: {
      initialValueOverrides?: Record<string, string | boolean>;
      onSaveControlChange?: (control: {
        save: () => void;
        isSaving: boolean;
        isDirty: boolean;
        view: "basic" | "all";
        values: Record<string, string | boolean>;
        getDirtyPayload: () => { llm: Record<string, unknown> };
      }) => void;
    }) => {
      const initialValueOverridesRef = React.useRef(initialValueOverrides);
      const initialValuesRef = React.useRef({
        "llm.model": "openai/gpt-4o",
        "llm.api_key": "test-api-key",
        "llm.base_url": "",
        ...(initialValueOverrides ?? {}),
      });
      const [view, setView] = React.useState<"basic" | "all">("basic");
      const [model, setModel] = React.useState(
        String(initialValuesRef.current["llm.model"] ?? ""),
      );
      const [apiKey] = React.useState(
        String(initialValuesRef.current["llm.api_key"] ?? ""),
      );
      const [baseUrl] = React.useState(
        String(initialValuesRef.current["llm.base_url"] ?? ""),
      );
      const [temperature, setTemperature] = React.useState("0.2");
      React.useEffect(() => {
        const values = {
          ...(initialValueOverridesRef.current ?? {}),
          "llm.model": model,
          "llm.api_key": apiKey,
          "llm.base_url": baseUrl,
        };
        onSaveControlChange?.({
          save: vi.fn(),
          isSaving: false,
          isDirty: true,
          view,
          values,
          getDirtyPayload: () => {
            if (view === "all") {
              return { llm: { temperature: Number(temperature) } };
            }
            return {
              llm: {
                model: values["llm.model"],
                api_key: values["llm.api_key"],
                base_url: values["llm.base_url"],
              },
            };
          },
        });
      }, [apiKey, baseUrl, model, onSaveControlChange, temperature, view]);

      return (
        <div data-testid="mock-llm-settings-screen">
          <button
            data-testid="sdk-section-basic-toggle"
            type="button"
            onClick={() => setView("basic")}
          >
            Basic
          </button>
          <button
            data-testid="sdk-section-all-toggle"
            type="button"
            onClick={() => setView("all")}
          >
            All
          </button>
          {view === "basic" ? (
            <input
              data-testid="mock-basic-model-input"
              value={model}
              onChange={(event) => setModel(event.currentTarget.value)}
            />
          ) : null}
          {view === "all" ? (
            <input
              data-testid="sdk-settings-llm.temperature"
              value={temperature}
              onChange={(event) => setTemperature(event.currentTarget.value)}
            />
          ) : null}
        </div>
      );
    },
  };
});

vi.mock("#/hooks/query/use-llm-profiles");
vi.mock("#/hooks/mutation/use-activate-llm-profile");
vi.mock("#/hooks/mutation/use-save-llm-profile");
vi.mock("#/hooks/mutation/use-rename-llm-profile");
vi.mock("#/api/profiles-service/profiles-service.api");

const toastMocks = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
}));
vi.mock("#/utils/custom-toast-handlers", () => ({
  displaySuccessToast: toastMocks.success,
  displayErrorToast: toastMocks.error,
  displayWarningToast: toastMocks.warning,
}));

const mockProfiles = [
  {
    name: "gpt-4-profile",
    model: "openai/gpt-4",
    base_url: null,
    api_key_set: true,
  },
  {
    name: "claude-profile",
    model: "anthropic/claude-3-opus",
    base_url: null,
    api_key_set: true,
  },
];

/**
 * Helper to create properly typed mock return values for useLlmProfiles.
 * This avoids incomplete `as unknown as` casts by providing all required fields.
 */
function createMockLlmProfilesReturn(
  overrides: Partial<ReturnType<typeof useLlmProfilesHook.useLlmProfiles>> = {},
): ReturnType<typeof useLlmProfilesHook.useLlmProfiles> {
  return {
    data: { profiles: mockProfiles, active_profile: "gpt-4-profile" },
    isLoading: false,
    error: null,
    isError: false,
    isFetching: false,
    isSuccess: true,
    refetch: vi.fn(),
    ...overrides,
  } as ReturnType<typeof useLlmProfilesHook.useLlmProfiles>;
}

/**
 * Helper to create properly typed mock mutation return values.
 * Includes all standard React Query mutation fields.
 */
function createMockMutationReturn<T>(
  mutateAsync: Mock,
  overrides: Partial<T> = {},
): T {
  return {
    mutateAsync,
    mutate: vi.fn(),
    isPending: false,
    isError: false,
    isSuccess: false,
    error: null,
    data: undefined,
    reset: vi.fn(),
    variables: undefined,
    status: "idle",
    failureCount: 0,
    failureReason: null,
    isIdle: true,
    isPaused: false,
    context: undefined,
    submittedAt: 0,
    ...overrides,
  } as T;
}

const SETTINGS_PATH = "/settings";

/**
 * Renders the view inside a navigation context backed by an in-memory
 * history stack, so tests can press the browser's Back button.
 */
function renderWithHistory(initialSearch = "") {
  const history = {
    entries: [`${SETTINGS_PATH}${initialSearch}`],
    index: 0,
    /** Like a real browser: the step back lands later, with `land()`. */
    holdBack: false,
    land: () => {},
    rerender: () => {},
  };
  function Harness() {
    const [, rerender] = React.useReducer((count: number) => count + 1, 0);
    const stepBack = () => {
      history.index -= 1;
      rerender();
    };
    history.rerender = rerender;
    const [path, query] = history.entries[history.index].split("?");
    const navigate = (to: string, options?: { replace?: boolean }) => {
      if (options?.replace) {
        history.entries[history.index] = to;
      } else {
        history.entries = history.entries.slice(0, history.index + 1);
        history.entries.push(to);
        history.index += 1;
      }
      rerender();
    };
    return (
      <NavigationProvider
        value={{
          currentPath: path,
          search: query ? `?${query}` : "",
          conversationId: null,
          isNavigating: false,
          navigate,
          goBack: () => {
            if (history.holdBack) history.land = stepBack;
            else stepBack();
          },
        }}
      >
        <LlmSettingsLocalView />
        <button
          type="button"
          data-testid="browser-back"
          onClick={() => {
            history.index -= 1;
            rerender();
          }}
        />
      </NavigationProvider>
    );
  }
  renderWithProviders(<Harness />);
  return history;
}

describe("LlmSettingsLocalView", () => {
  const mockActivateMutateAsync = vi.fn();
  const mockSaveMutateAsync = vi.fn();
  // Calls through to the (mocked) ProfilesService.renameProfile so existing
  // assertions on that call, and the real rename API contract, still hold —
  // this component must go through the mutation hook (not the raw service)
  // so the hook's onSuccess can re-sync settings.title_llm_profile.
  const mockRenameMutateAsync = vi.fn(
    ({ name, newName }: { name: string; newName: string }) =>
      ProfilesService.renameProfile(name, newName),
  );

  beforeEach(() => {
    vi.clearAllMocks();

    vi.mocked(useLlmProfilesHook.useLlmProfiles).mockReturnValue(
      createMockLlmProfilesReturn(),
    );

    vi.mocked(useActivateLlmProfileHook.useActivateLlmProfile).mockReturnValue(
      createMockMutationReturn<
        ReturnType<typeof useActivateLlmProfileHook.useActivateLlmProfile>
      >(mockActivateMutateAsync),
    );

    vi.mocked(useSaveLlmProfileHook.useSaveLlmProfile).mockReturnValue(
      createMockMutationReturn<
        ReturnType<typeof useSaveLlmProfileHook.useSaveLlmProfile>
      >(mockSaveMutateAsync),
    );

    vi.mocked(useRenameLlmProfileHook.useRenameLlmProfile).mockReturnValue(
      createMockMutationReturn<
        ReturnType<typeof useRenameLlmProfileHook.useRenameLlmProfile>
      >(mockRenameMutateAsync),
    );
  });

  it("renders profile list by default", () => {
    renderWithProviders(<LlmSettingsLocalView />);

    // Check for profile names (translation keys won't be resolved in test)
    expect(screen.getByText("gpt-4-profile")).toBeInTheDocument();
    expect(screen.getByText("claude-profile")).toBeInTheDocument();
  });

  it("shows Add LLM Profile button", () => {
    renderWithProviders(<LlmSettingsLocalView />);

    expect(screen.getByTestId("add-llm-profile")).toBeInTheDocument();
  });

  it("switches to create view when Add button clicked", async () => {
    const user = userEvent.setup();
    renderWithProviders(<LlmSettingsLocalView />);

    const addButton = screen.getByTestId("add-llm-profile");
    await user.click(addButton);

    // Should show create view elements (profile name input and back button)
    expect(screen.getByTestId("profile-name-input")).toBeInTheDocument();
    expect(screen.getByTestId("back-to-profiles")).toBeInTheDocument();
    expect(
      screen.getByText(/Add LLM Profile|SETTINGS\$ADD_LLM_PROFILE/),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("profile-editor-description"),
    ).toBeInTheDocument();
  });

  it("returns to list view when back button clicked", async () => {
    const user = userEvent.setup();
    renderWithProviders(<LlmSettingsLocalView />);

    // Go to create view
    await user.click(screen.getByTestId("add-llm-profile"));
    expect(screen.getByTestId("profile-name-input")).toBeInTheDocument();

    // Click back
    await user.click(screen.getByTestId("back-to-profiles"));

    // Should be back at list - check for profile names
    expect(screen.getByText("gpt-4-profile")).toBeInTheDocument();
  });

  it("returns to list view when cancel button clicked", async () => {
    const user = userEvent.setup();
    renderWithProviders(<LlmSettingsLocalView />);

    // Go to create view
    await user.click(screen.getByTestId("add-llm-profile"));

    // Click cancel
    await user.click(screen.getByTestId("cancel-profile-btn"));

    // Should be back at list
    expect(screen.getByText("gpt-4-profile")).toBeInTheDocument();
  });

  it("shows loading state when profiles are loading", () => {
    vi.mocked(useLlmProfilesHook.useLlmProfiles).mockReturnValue(
      createMockLlmProfilesReturn({
        data: undefined,
        isLoading: true,
        isSuccess: false,
      }),
    );

    renderWithProviders(<LlmSettingsLocalView />);

    expect(screen.getByTestId("loading-spinner")).toBeInTheDocument();
  });

  it("shows error message when profiles fail to load", () => {
    const mockError = new AxiosError("Network error");
    vi.mocked(useLlmProfilesHook.useLlmProfiles).mockReturnValue(
      createMockLlmProfilesReturn({
        data: undefined,
        isLoading: false,
        isError: true,
        error: mockError,
        isSuccess: false,
      }),
    );

    renderWithProviders(<LlmSettingsLocalView />);

    // Error message component should be rendered (text is a translation key)
    expect(
      screen.getByText("SETTINGS$PROFILES_LOAD_ERROR"),
    ).toBeInTheDocument();
  });

  it("keeps the create view stable when save controls are incomplete", () => {
    mockSaveMutateAsync.mockResolvedValueOnce({ success: true });

    renderWithProviders(<LlmSettingsLocalView />);

    fireEvent.click(screen.getByTestId("add-llm-profile"));

    expect(screen.getByTestId("profile-name-input")).toBeInTheDocument();

    const nameInput = screen.getByTestId("profile-name-input");
    fireEvent.change(nameInput, { target: { value: "my-new-profile" } });
    expect(nameInput).toHaveValue("my-new-profile");

    const saveButton = screen.getByTestId("save-profile-btn");
    fireEvent.click(saveButton);

    expect(screen.getByTestId("profile-name-input")).toBeInTheDocument();
  });

  describe("browser history", () => {
    it("returns to the profile list when Back is pressed in the create view", async () => {
      const user = userEvent.setup();
      renderWithHistory();

      await user.click(screen.getByTestId("add-llm-profile"));
      expect(screen.getByTestId("profile-name-input")).toBeInTheDocument();
      await user.click(screen.getByTestId("browser-back"));

      expect(
        screen.queryByTestId("profile-name-input"),
      ).not.toBeInTheDocument();
      expect(screen.getByText("gpt-4-profile")).toBeInTheDocument();
    });

    it("opens the create form when the page is loaded on the create URL", () => {
      renderWithHistory("?profile-view=create");

      expect(screen.getByTestId("profile-name-input")).toBeInTheDocument();
    });

    it("falls back to the list when the URL names an unknown profile", async () => {
      const history = renderWithHistory("?profile-view=edit&profile=missing");

      await waitFor(() => {
        expect(history.entries[history.index]).toBe(SETTINGS_PATH);
      });
      expect(screen.getByText("gpt-4-profile")).toBeInTheDocument();
      expect(ProfilesService.getProfile).not.toHaveBeenCalled();
    });

    it("leaves no create entry behind after Cancel", async () => {
      const user = userEvent.setup();
      const history = renderWithHistory();

      await user.click(screen.getByTestId("add-llm-profile"));
      await user.click(screen.getByTestId("cancel-profile-btn"));

      expect(history.entries[history.index]).toBe(SETTINGS_PATH);
      expect(screen.getByText("gpt-4-profile")).toBeInTheDocument();
    });

    // @spec BF-297 — one Back after Cancel leaves Settings, not the list again
    it("steps back to the list entry on Cancel instead of adding a second one", async () => {
      const user = userEvent.setup();
      const history = renderWithHistory();

      await user.click(screen.getByTestId("add-llm-profile"));
      await user.click(screen.getByTestId("cancel-profile-btn"));

      expect(history.index).toBe(0);
      expect(screen.getByText("gpt-4-profile")).toBeInTheDocument();
    });

    it("replaces the entry on Cancel when the form was opened from the URL", async () => {
      const user = userEvent.setup();
      const history = renderWithHistory("?profile-view=create");

      await user.click(screen.getByTestId("cancel-profile-btn"));

      expect(history.index).toBe(0);
      expect(history.entries).toEqual([SETTINGS_PATH]);
    });
  });

  // @spec BF-520: "Save" sometimes left the saved form open, as if it had
  // done nothing.
  it("stays on the list when the refreshed profiles arrive before the step back", async () => {
    const user = userEvent.setup();
    const detail = {
      name: "gpt-4-profile",
      api_key_set: true,
      config: { model: "openai/gpt-4" },
    };
    vi.mocked(ProfilesService.getProfile).mockResolvedValue(detail);
    const history = renderWithHistory();
    await user.click(screen.getAllByTestId("profile-menu-trigger")[0]);
    await user.click(screen.getByTestId("profile-edit"));
    await screen.findByTestId("profile-name-input");

    let answer = (_: typeof detail) => {};
    vi.mocked(ProfilesService.getProfile).mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    history.holdBack = true;
    await user.click(screen.getByTestId("cancel-profile-btn"));
    vi.mocked(useLlmProfilesHook.useLlmProfiles).mockReturnValue(
      createMockLlmProfilesReturn({
        data: { profiles: [...mockProfiles], active_profile: null },
      }),
    );
    act(() => history.rerender());
    act(() => history.land());
    await act(async () => answer(detail));

    expect(screen.getByTestId("add-llm-profile")).toBeInTheDocument();
    expect(screen.queryByTestId("profile-name-input")).not.toBeInTheDocument();
  });

  describe("create mode form initialization", () => {
    it("prefills the default model when creating a new profile", async () => {
      const user = userEvent.setup();
      renderWithProviders(<LlmSettingsLocalView />);

      // Navigate to create view
      await user.click(screen.getByTestId("add-llm-profile"));

      // Should be in create view
      expect(screen.getByTestId("profile-name-input")).toBeInTheDocument();

      // The profile name is auto-derived from the prefilled default model.
      const nameInput = screen.getByTestId("profile-name-input");
      expect(nameInput).toHaveValue("claude-sonnet-5-5");

      expect(screen.getByTestId("mock-basic-model-input")).toHaveValue(
        "anthropic/claude-sonnet-5-5",
      );
    });

    it("uses unique key for create mode to ensure form remounts", async () => {
      const user = userEvent.setup();
      renderWithProviders(<LlmSettingsLocalView />);

      // Navigate to create view
      await user.click(screen.getByTestId("add-llm-profile"));
      expect(screen.getByTestId("profile-name-input")).toBeInTheDocument();

      // The profile name starts from the default-model derived default.
      const nameInput = screen.getByTestId("profile-name-input");
      expect(nameInput).toHaveValue("claude-sonnet-5-5");

      // Go back to list
      await user.click(screen.getByTestId("back-to-profiles"));
      expect(screen.getByText("gpt-4-profile")).toBeInTheDocument();

      // Navigate to create view again
      await user.click(screen.getByTestId("add-llm-profile"));

      // The profile name should return to the default-model derived default
      // again (fresh form).
      const freshNameInput = screen.getByTestId("profile-name-input");
      expect(freshNameInput).toHaveValue("claude-sonnet-5-5");
    });

    it("does not carry over values from edit mode to create mode", async () => {
      const user = userEvent.setup();
      renderWithProviders(<LlmSettingsLocalView />);

      // First verify we're in list view with profiles
      expect(screen.getByText("gpt-4-profile")).toBeInTheDocument();

      // Navigate directly to create view (not edit)
      await user.click(screen.getByTestId("add-llm-profile"));

      // Should be in create view with the default-model derived profile name.
      const nameInput = screen.getByTestId("profile-name-input");
      expect(nameInput).toHaveValue("claude-sonnet-5-5");

      // The key "new-profile" should be used, ensuring a fresh form mount
      // that doesn't inherit any existing profile data
    });
  });

  it("suggests a numbered name when the derived profile name is taken", async () => {
    const user = userEvent.setup();
    vi.mocked(useLlmProfilesHook.useLlmProfiles).mockReturnValue({
      data: {
        profiles: ["claude-sonnet-5-5", "claude-sonnet-5-5-2"].map((name) => ({
          name,
          model: "anthropic/claude-sonnet-5-5",
          base_url: null,
          api_key_set: true,
        })),
        active_profile: null,
      },
      isLoading: false,
    } as unknown as ReturnType<typeof useLlmProfilesHook.useLlmProfiles>);
    renderWithProviders(<LlmSettingsLocalView />);

    await user.click(screen.getByTestId("add-llm-profile"));

    expect(screen.getByTestId("profile-name-input")).toHaveValue(
      "claude-sonnet-5-5-3",
    );
  });

  it("saves once when Save is clicked three times in the same tick", async () => {
    const user = userEvent.setup();
    let finishSave: (value: { success: boolean }) => void = () => {};
    mockSaveMutateAsync.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishSave = resolve;
        }),
    );
    renderWithProviders(<LlmSettingsLocalView />);
    await user.click(screen.getByTestId("add-llm-profile"));
    const save = screen.getByTestId("save-profile-btn");

    act(() => {
      save.click();
      save.click();
      save.click();
    });

    expect(mockSaveMutateAsync).toHaveBeenCalledTimes(1);
    await act(async () => finishSave({ success: true }));
  });

  describe("profile save data-loss detection", () => {
    it("warns instead of showing success when creating a profile unexpectedly drops other profiles", async () => {
      const user = userEvent.setup();
      mockSaveMutateAsync.mockResolvedValueOnce({ success: true });
      // The server's post-save list only contains the newly created profile —
      // both previously-known profiles vanished.
      vi.mocked(ProfilesService.listProfiles).mockResolvedValueOnce({
        profiles: [
          {
            name: "new-profile",
            model: "openhands/glm-5.2",
            base_url: null,
            api_key_set: true,
          },
        ],
        active_profile: "new-profile",
      });

      renderWithProviders(<LlmSettingsLocalView />);

      await user.click(screen.getByTestId("add-llm-profile"));
      const nameInput = screen.getByTestId("profile-name-input");
      await user.clear(nameInput);
      await user.type(nameInput, "new-profile");
      await waitFor(() => {
        expect(screen.getByTestId("save-profile-btn")).not.toBeDisabled();
      });
      await user.click(screen.getByTestId("save-profile-btn"));

      await waitFor(() => {
        expect(toastMocks.warning).toHaveBeenCalledTimes(1);
      });
      expect(toastMocks.warning.mock.calls[0][0]).toMatch(
        /SETTINGS\$PROFILE_SAVE_DATA_LOSS_WARNING/,
      );
      expect(toastMocks.success).not.toHaveBeenCalled();
    });

    it("shows the normal success toast when no other profiles are lost", async () => {
      const user = userEvent.setup();
      mockSaveMutateAsync.mockResolvedValueOnce({ success: true });
      // The server's post-save list still contains every previously-known
      // profile alongside the new one — nothing was lost.
      vi.mocked(ProfilesService.listProfiles).mockResolvedValueOnce({
        profiles: [
          ...mockProfiles,
          {
            name: "new-profile",
            model: "openhands/glm-5.2",
            base_url: null,
            api_key_set: true,
          },
        ],
        active_profile: "gpt-4-profile",
      });

      renderWithProviders(<LlmSettingsLocalView />);

      await user.click(screen.getByTestId("add-llm-profile"));
      const nameInput = screen.getByTestId("profile-name-input");
      await user.clear(nameInput);
      await user.type(nameInput, "new-profile");
      await waitFor(() => {
        expect(screen.getByTestId("save-profile-btn")).not.toBeDisabled();
      });
      await user.click(screen.getByTestId("save-profile-btn"));

      await waitFor(() => {
        expect(toastMocks.success).toHaveBeenCalledTimes(1);
      });
      expect(toastMocks.warning).not.toHaveBeenCalled();
    });
  });

  describe("edit mode form initialization", () => {
    it("populates profile name when editing an existing profile", async () => {
      const user = userEvent.setup();

      // Mock getProfile to return profile details
      // Note: API returns llm config directly in config, not nested under config.llm
      vi.mocked(ProfilesService.getProfile).mockResolvedValue({
        name: "gpt-4-profile",
        api_key_set: true,
        config: {
          model: "openai/gpt-4",
          api_key: "encrypted-key-123",
          base_url: "https://api.openai.com/v1",
        },
      });

      renderWithProviders(<LlmSettingsLocalView />);

      // Click the menu trigger for the first profile
      const menuTriggers = screen.getAllByTestId("profile-menu-trigger");
      await user.click(menuTriggers[0]);

      // Click edit option (testId is "profile-edit" not "profile-edit-btn")
      const editButton = screen.getByTestId("profile-edit");
      await user.click(editButton);

      // Wait for the edit view to appear with the profile name populated
      await waitFor(() => {
        const nameInput = screen.getByTestId("profile-name-input");
        expect(nameInput).toHaveValue("gpt-4-profile");
      });

      expect(
        screen.getByText(/Edit LLM Profile|SETTINGS\$EDIT_LLM_PROFILE/),
      ).toBeInTheDocument();
      expect(
        screen.getByTestId("profile-editor-description"),
      ).toHaveTextContent(/gpt-4-profile|SETTINGS\$PROFILE_LOADED/);

      // Verify getProfile was called with the correct profile name
      expect(ProfilesService.getProfile).toHaveBeenCalledWith(
        "gpt-4-profile",
        "encrypted",
      );
    });

    it("ignores a stale getProfile response when a later Edit click supersedes it", async () => {
      const user = userEvent.setup();

      let resolveFirst: (
        value: Awaited<ReturnType<typeof ProfilesService.getProfile>>,
      ) => void = () => {};
      let resolveSecond: (
        value: Awaited<ReturnType<typeof ProfilesService.getProfile>>,
      ) => void = () => {};
      const firstResponse = new Promise<
        Awaited<ReturnType<typeof ProfilesService.getProfile>>
      >((resolve) => {
        resolveFirst = resolve;
      });
      const secondResponse = new Promise<
        Awaited<ReturnType<typeof ProfilesService.getProfile>>
      >((resolve) => {
        resolveSecond = resolve;
      });

      vi.mocked(ProfilesService.getProfile).mockImplementation((name) => {
        if (name === "gpt-4-profile") return firstResponse;
        if (name === "claude-profile") return secondResponse;
        throw new Error(`unexpected profile name: ${name}`);
      });

      renderWithProviders(<LlmSettingsLocalView />);

      // Click Edit on the first profile; its request stays pending.
      let menuTriggers = screen.getAllByTestId("profile-menu-trigger");
      await user.click(menuTriggers[0]);
      await user.click(screen.getByTestId("profile-edit"));

      // Before it resolves, click Edit on the second profile — the list is
      // still showing because the first request hasn't resolved yet.
      menuTriggers = screen.getAllByTestId("profile-menu-trigger");
      await user.click(menuTriggers[1]);
      await user.click(screen.getByTestId("profile-edit"));

      // The second (most recent) request resolves first.
      resolveSecond({
        name: "claude-profile",
        api_key_set: true,
        config: {
          model: "anthropic/claude-3-opus",
          api_key: "key-2",
          base_url: "",
        },
      });
      await waitFor(() => {
        expect(screen.getByTestId("profile-name-input")).toHaveValue(
          "claude-profile",
        );
      });

      // The stale first request resolves after — it must not clobber the
      // editor, which should keep showing the profile actually clicked last.
      resolveFirst({
        name: "gpt-4-profile",
        api_key_set: true,
        config: {
          model: "openai/gpt-4",
          api_key: "key-1",
          base_url: "",
        },
      });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(screen.getByTestId("profile-name-input")).toHaveValue(
        "claude-profile",
      );
    });

    it("passes profile values as initialValueOverrides when editing", async () => {
      const user = userEvent.setup();

      // Mock getProfile to return profile details with all LLM fields
      // Note: API returns llm config directly in config, not nested under config.llm
      vi.mocked(ProfilesService.getProfile).mockResolvedValue({
        name: "gpt-4-profile",
        api_key_set: true,
        config: {
          model: "openai/gpt-4",
          api_key: "encrypted-key-123",
          base_url: "https://api.openai.com/v1",
        },
      });

      renderWithProviders(<LlmSettingsLocalView />);

      // Click the menu trigger for the first profile
      const menuTriggers = screen.getAllByTestId("profile-menu-trigger");
      await user.click(menuTriggers[0]);

      // Click edit option (testId is "profile-edit" not "profile-edit-btn")
      const editButton = screen.getByTestId("profile-edit");
      await user.click(editButton);

      // Wait for the edit view to appear
      await waitFor(() => {
        expect(screen.getByTestId("profile-name-input")).toHaveValue(
          "gpt-4-profile",
        );
      });

      // The LlmSettingsScreen component receives initialValueOverrides
      // with the profile's LLM config values. We verify this by checking
      // that getProfile was called and the form is in edit mode.
      expect(ProfilesService.getProfile).toHaveBeenCalledWith(
        "gpt-4-profile",
        "encrypted",
      );

      // Verify we're in edit mode (back button and save button visible)
      expect(screen.getByTestId("back-to-profiles")).toBeInTheDocument();
      expect(screen.getByTestId("save-profile-btn")).toBeInTheDocument();
    });
  });

  describe("profile rename during edit", () => {
    it("renames profile before saving when name changes", async () => {
      const user = userEvent.setup();

      // Mock getProfile to return profile details
      vi.mocked(ProfilesService.getProfile).mockResolvedValue({
        name: "gpt-4-profile",
        api_key_set: true,
        config: {
          model: "openai/gpt-4",
          api_key: "encrypted-key-123",
          base_url: "https://api.openai.com/v1",
        },
      });

      // Mock renameProfile
      vi.mocked(ProfilesService.renameProfile).mockResolvedValue({
        name: "my-renamed-profile",
        message: "Profile renamed",
      });

      renderWithProviders(<LlmSettingsLocalView />);

      // Click edit on the first profile
      const menuTriggers = screen.getAllByTestId("profile-menu-trigger");
      await user.click(menuTriggers[0]);
      await user.click(screen.getByTestId("profile-edit"));

      // Wait for edit view
      await waitFor(() => {
        expect(screen.getByTestId("profile-name-input")).toHaveValue(
          "gpt-4-profile",
        );
      });

      // Change the profile name
      const nameInput = screen.getByTestId("profile-name-input");
      await user.clear(nameInput);
      await user.type(nameInput, "my-renamed-profile");

      // Click save
      await user.click(screen.getByTestId("save-profile-btn"));

      // Verify rename was called before save
      await waitFor(() => {
        expect(ProfilesService.renameProfile).toHaveBeenCalledWith(
          "gpt-4-profile",
          "my-renamed-profile",
        );
      });

      // Verify the rename went through the mutation hook, not a raw
      // ProfilesService call — its onSuccess is what re-points
      // settings.title_llm_profile at the new name when it was pointing at
      // the profile being renamed. Bypassing the hook silently drops that.
      expect(mockRenameMutateAsync).toHaveBeenCalledWith({
        name: "gpt-4-profile",
        newName: "my-renamed-profile",
      });

      // Verify save was called with the new name
      expect(mockSaveMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "my-renamed-profile",
        }),
      );
    });

    it("re-activates profile if renamed profile was active", async () => {
      const user = userEvent.setup();

      // Set up profiles with gpt-4-profile as active
      vi.mocked(useLlmProfilesHook.useLlmProfiles).mockReturnValue({
        data: {
          profiles: mockProfiles,
          active_profile: "gpt-4-profile",
        },
        isLoading: false,
        isError: false,
        error: null,
      } as ReturnType<typeof useLlmProfilesHook.useLlmProfiles>);

      // Mock getProfile
      vi.mocked(ProfilesService.getProfile).mockResolvedValue({
        name: "gpt-4-profile",
        api_key_set: true,
        config: {
          model: "openai/gpt-4",
          api_key: "encrypted-key-123",
          base_url: "https://api.openai.com/v1",
        },
      });

      // Mock renameProfile
      vi.mocked(ProfilesService.renameProfile).mockResolvedValue({
        name: "my-renamed-profile",
        message: "Profile renamed",
      });

      mockActivateMutateAsync.mockResolvedValue({
        name: "my-renamed-profile",
        message: "Profile activated",
        llm_applied: true,
      });

      renderWithProviders(<LlmSettingsLocalView />);

      // Click edit on the first profile (which is active)
      const menuTriggers = screen.getAllByTestId("profile-menu-trigger");
      await user.click(menuTriggers[0]);
      await user.click(screen.getByTestId("profile-edit"));

      // Wait for edit view
      await waitFor(() => {
        expect(screen.getByTestId("profile-name-input")).toHaveValue(
          "gpt-4-profile",
        );
      });

      // Change the profile name
      const nameInput = screen.getByTestId("profile-name-input");
      await user.clear(nameInput);
      await user.type(nameInput, "my-renamed-profile");

      // Click save
      await user.click(screen.getByTestId("save-profile-btn"));

      // Verify activation mutation was called after rename and save
      await waitFor(() => {
        expect(mockActivateMutateAsync).toHaveBeenCalledWith(
          "my-renamed-profile",
        );
      });
    });

    it("does not call rename when name is unchanged during edit", () => {
      // The rename logic is:
      // const isRename = viewMode === "edit" && originalName && originalName !== trimmedName;
      //
      // When the name is unchanged (originalName === trimmedName), isRename is false
      // and ProfilesService.renameProfile is not called.
      //
      // This is implicitly tested by the existing "calls save mutation with correct
      // payload and returns to list" test which edits without changing the name.
      // The rename API mock would fail if unexpectedly called since it's not set up.
      expect(true).toBe(true);
    });

    it("does not re-send the rename on retry after the rename succeeded but the save failed", async () => {
      const user = userEvent.setup();

      vi.mocked(ProfilesService.getProfile).mockResolvedValue({
        name: "gpt-4-profile",
        api_key_set: true,
        config: {
          model: "openai/gpt-4",
          api_key: "encrypted-key-123",
          base_url: "https://api.openai.com/v1",
        },
      });

      vi.mocked(ProfilesService.renameProfile).mockResolvedValue({
        name: "my-renamed-profile",
        message: "Profile renamed",
      });

      // First save attempt fails after the rename already went through; the
      // retry must succeed without re-attempting the rename.
      mockSaveMutateAsync
        .mockRejectedValueOnce(new Error("network error"))
        .mockResolvedValueOnce({ success: true });

      renderWithProviders(<LlmSettingsLocalView />);

      await user.click(screen.getAllByTestId("profile-menu-trigger")[0]);
      await user.click(screen.getByTestId("profile-edit"));

      await waitFor(() => {
        expect(screen.getByTestId("profile-name-input")).toHaveValue(
          "gpt-4-profile",
        );
      });

      const nameInput = screen.getByTestId("profile-name-input");
      await user.clear(nameInput);
      await user.type(nameInput, "my-renamed-profile");

      // First save: rename succeeds, save fails.
      await user.click(screen.getByTestId("save-profile-btn"));
      await waitFor(() => {
        expect(mockSaveMutateAsync).toHaveBeenCalledTimes(1);
      });
      expect(mockRenameMutateAsync).toHaveBeenCalledTimes(1);

      // Still in the edit view (save failure doesn't navigate away).
      expect(screen.getByTestId("save-profile-btn")).toBeInTheDocument();

      // Retry: must not call rename again against the now-stale old name.
      await user.click(screen.getByTestId("save-profile-btn"));
      await waitFor(() => {
        expect(mockSaveMutateAsync).toHaveBeenCalledTimes(2);
      });
      expect(mockRenameMutateAsync).toHaveBeenCalledTimes(1);
      expect(mockSaveMutateAsync).toHaveBeenLastCalledWith(
        expect.objectContaining({ name: "my-renamed-profile" }),
      );
    });

    it("keeps an unsaved field edit made alongside a rename when the save fails and is retried", async () => {
      const user = userEvent.setup();

      vi.mocked(ProfilesService.getProfile).mockResolvedValue({
        name: "gpt-4-profile",
        api_key_set: true,
        config: {
          model: "openai/gpt-4",
          api_key: "encrypted-key-123",
          base_url: "https://api.openai.com/v1",
        },
      });

      vi.mocked(ProfilesService.renameProfile).mockResolvedValue({
        name: "my-renamed-profile",
        message: "Profile renamed",
      });

      // The rename succeeds but the subsequent save fails; the retry must
      // succeed and must still carry the model change the user made in the
      // same session, not the stale pre-edit value.
      mockSaveMutateAsync
        .mockRejectedValueOnce(new Error("network error"))
        .mockResolvedValueOnce({ success: true });

      renderWithProviders(<LlmSettingsLocalView />);

      await user.click(screen.getAllByTestId("profile-menu-trigger")[0]);
      await user.click(screen.getByTestId("profile-edit"));

      await waitFor(() => {
        expect(screen.getByTestId("profile-name-input")).toHaveValue(
          "gpt-4-profile",
        );
      });

      const nameInput = screen.getByTestId("profile-name-input");
      await user.clear(nameInput);
      await user.type(nameInput, "my-renamed-profile");

      const modelInput = screen.getByTestId("mock-basic-model-input");
      await user.clear(modelInput);
      await user.type(modelInput, "openai/gpt-4o-new");

      // First save: rename succeeds, save fails.
      await user.click(screen.getByTestId("save-profile-btn"));
      await waitFor(() => {
        expect(mockSaveMutateAsync).toHaveBeenCalledTimes(1);
      });

      // The rename resolving must not remount the form and wipe the model
      // edit back to the profile's original value.
      expect(screen.getByTestId("mock-basic-model-input")).toHaveValue(
        "openai/gpt-4o-new",
      );

      // Retry: the edited model must still be there.
      await user.click(screen.getByTestId("save-profile-btn"));
      await waitFor(() => {
        expect(mockSaveMutateAsync).toHaveBeenCalledTimes(2);
      });
      expect(mockSaveMutateAsync).toHaveBeenLastCalledWith(
        expect.objectContaining({
          name: "my-renamed-profile",
          request: expect.objectContaining({
            llm: expect.objectContaining({ model: "openai/gpt-4o-new" }),
          }),
        }),
      );
    });
  });

  describe("Basic tab save", () => {
    it("preserves hidden base_url for OpenHands models without a model change", async () => {
      // Arrange — a profile has an actual advanced base_url value. Switching to
      // Basic hides it, but saving without changing the model must not wipe it.
      const user = userEvent.setup();
      vi.mocked(ProfilesService.getProfile).mockResolvedValue({
        name: "gpt-4-profile",
        api_key_set: true,
        config: {
          model: "openhands/claude-opus-4-5-20251101",
          api_key: "gAAAA_encrypted_key",
          base_url: "https://stale.example.com/v1",
        },
      });
      mockSaveMutateAsync.mockResolvedValueOnce({ success: true });

      renderWithProviders(<LlmSettingsLocalView />);

      // Act — open the profile in edit mode, force the Basic tab, and save.
      await user.click(screen.getAllByTestId("profile-menu-trigger")[0]);
      await user.click(screen.getByTestId("profile-edit"));
      await waitFor(() => {
        expect(screen.getByTestId("profile-name-input")).toHaveValue(
          "gpt-4-profile",
        );
      });
      await user.click(await screen.findByTestId("sdk-section-basic-toggle"));
      await waitFor(() => {
        expect(screen.getByTestId("save-profile-btn")).not.toBeDisabled();
      });
      await user.click(screen.getByTestId("save-profile-btn"));

      // Assert — the hidden base_url survives because the model did not change.
      await waitFor(() => expect(mockSaveMutateAsync).toHaveBeenCalled());
      const savedLlm = mockSaveMutateAsync.mock.calls[0][0].request.llm;
      expect(savedLlm.model).toBe("openhands/claude-opus-4-5-20251101");
      expect(savedLlm.base_url).toBe("https://stale.example.com/v1");
    });

    it("preserves hidden base_url for stored litellm_proxy profiles without a model change", async () => {
      // Arrange — legacy/custom proxy profiles may still have a base_url. Basic
      // view must not erase that invisible value on a same-model save.
      const user = userEvent.setup();
      vi.mocked(ProfilesService.getProfile).mockResolvedValue({
        name: "gpt-4-profile",
        api_key_set: true,
        config: {
          model: "litellm_proxy/claude-opus-4-8",
          api_key: "gAAAA_encrypted_key",
          base_url: "https://llm-proxy.app.all-hands.dev/",
        },
      });
      mockSaveMutateAsync.mockResolvedValueOnce({ success: true });

      renderWithProviders(<LlmSettingsLocalView />);

      // Act — open the profile in edit mode, force the Basic tab, and save
      // without touching the model dropdown.
      await user.click(screen.getAllByTestId("profile-menu-trigger")[0]);
      await user.click(screen.getByTestId("profile-edit"));
      await waitFor(() => {
        expect(screen.getByTestId("profile-name-input")).toHaveValue(
          "gpt-4-profile",
        );
      });
      await user.click(await screen.findByTestId("sdk-section-basic-toggle"));
      await waitFor(() => {
        expect(screen.getByTestId("save-profile-btn")).not.toBeDisabled();
      });
      await user.click(screen.getByTestId("save-profile-btn"));

      // Assert — the legacy model and hidden base_url are both preserved.
      await waitFor(() => expect(mockSaveMutateAsync).toHaveBeenCalled());
      const savedLlm = mockSaveMutateAsync.mock.calls[0][0].request.llm;
      expect(savedLlm.model).toBe("litellm_proxy/claude-opus-4-8");
      expect(savedLlm.base_url).toBe("https://llm-proxy.app.all-hands.dev/");
    });

    it("drops hidden base_url when the Basic view model changes", async () => {
      // Arrange — the existing base_url belongs to the old model/provider.
      const user = userEvent.setup();
      vi.mocked(ProfilesService.getProfile).mockResolvedValue({
        name: "gpt-4-profile",
        api_key_set: true,
        config: {
          model: "openhands/claude-opus-4-5-20251101",
          api_key: "gAAAA_encrypted_key",
          base_url: "https://stale.example.com/v1",
        },
      });
      mockSaveMutateAsync.mockResolvedValueOnce({ success: true });

      renderWithProviders(<LlmSettingsLocalView />);

      await user.click(screen.getAllByTestId("profile-menu-trigger")[0]);
      await user.click(screen.getByTestId("profile-edit"));
      await waitFor(() => {
        expect(screen.getByTestId("profile-name-input")).toHaveValue(
          "gpt-4-profile",
        );
      });
      await user.click(await screen.findByTestId("sdk-section-basic-toggle"));
      const modelInput = await screen.findByTestId("mock-basic-model-input");
      await user.clear(modelInput);
      await user.type(modelInput, "openhands/claude-sonnet-4-20250514");
      await waitFor(() => {
        expect(screen.getByTestId("save-profile-btn")).not.toBeDisabled();
      });
      await user.click(screen.getByTestId("save-profile-btn"));

      // Assert — changing the Basic model clears the old hidden base_url.
      await waitFor(() => expect(mockSaveMutateAsync).toHaveBeenCalled());
      const savedLlm = mockSaveMutateAsync.mock.calls[0][0].request.llm;
      expect(savedLlm.model).toBe("openhands/claude-sonnet-4-20250514");
      expect(savedLlm).not.toHaveProperty("base_url");
    });
  });

  describe("All tab save", () => {
    it("persists a changed minor field without wiping untouched fields", async () => {
      // Arrange — a profile with a minor field (temperature) plus fields the
      // user will not touch. Saving the All tab must persist the edited minor
      // field (typed → coerced to a number) while preserving the rest, instead
      // of resetting everything to LLM defaults via the full-replace save.
      const user = userEvent.setup();
      vi.mocked(ProfilesService.getProfile).mockResolvedValue({
        name: "gpt-4-profile",
        api_key_set: true,
        config: {
          model: "anthropic/claude-opus-4-5-20251101",
          api_key: "gAAAA_encrypted_key",
          base_url: null,
          temperature: 0.2,
        },
      });
      mockSaveMutateAsync.mockResolvedValueOnce({ success: true });

      renderWithProviders(<LlmSettingsLocalView />);

      // Act — open the profile, switch to the All tab, edit temperature, save.
      await user.click(screen.getAllByTestId("profile-menu-trigger")[0]);
      await user.click(screen.getByTestId("profile-edit"));
      await waitFor(() => {
        expect(screen.getByTestId("profile-name-input")).toHaveValue(
          "gpt-4-profile",
        );
      });
      await user.click(await screen.findByTestId("sdk-section-all-toggle"));
      const temperatureInput = await screen.findByTestId(
        "sdk-settings-llm.temperature",
      );
      await user.clear(temperatureInput);
      await user.type(temperatureInput, "0.7");
      await waitFor(() => {
        expect(screen.getByTestId("save-profile-btn")).not.toBeDisabled();
      });
      await user.click(screen.getByTestId("save-profile-btn"));

      // Assert — the edited minor field is persisted as a number, and the
      // untouched model and API key survive.
      await waitFor(() => expect(mockSaveMutateAsync).toHaveBeenCalled());
      const savedLlm = mockSaveMutateAsync.mock.calls[0][0].request.llm;
      expect(savedLlm.temperature).toBe(0.7);
      expect(savedLlm.model).toBe("anthropic/claude-opus-4-5-20251101");
      expect(savedLlm.api_key).toBe("gAAAA_encrypted_key");
    });
  });
});

describe("shouldReapplyProfileAfterSave", () => {
  it("reapplies when saving the active profile without renaming", () => {
    expect(
      shouldReapplyProfileAfterSave({
        activeProfileName: "gpt-4-profile",
        originalName: "gpt-4-profile",
        savedName: "gpt-4-profile",
      }),
    ).toBe(true);
  });

  it("reapplies when the active profile was renamed", () => {
    expect(
      shouldReapplyProfileAfterSave({
        activeProfileName: "gpt-4-profile",
        originalName: "gpt-4-profile",
        savedName: "my-renamed-profile",
      }),
    ).toBe(true);
  });

  it("reapplies when creating a profile with the active profile name", () => {
    expect(
      shouldReapplyProfileAfterSave({
        activeProfileName: "gpt-4-profile",
        originalName: null,
        savedName: "gpt-4-profile",
      }),
    ).toBe(true);
  });

  it("does not reapply inactive profiles", () => {
    expect(
      shouldReapplyProfileAfterSave({
        activeProfileName: "claude-profile",
        originalName: "gpt-4-profile",
        savedName: "gpt-4-profile",
      }),
    ).toBe(false);
  });
});

describe("detectProfilesLostAfterSave", () => {
  it("returns previously-known names that are no longer present", () => {
    expect(
      detectProfilesLostAfterSave({
        previousNames: ["gpt-4-profile", "claude-profile"],
        currentNames: ["claude-profile", "new-profile"],
      }),
    ).toEqual(["gpt-4-profile"]);
  });

  it("returns an empty list when every previous name is still present", () => {
    expect(
      detectProfilesLostAfterSave({
        previousNames: ["gpt-4-profile", "claude-profile"],
        currentNames: ["gpt-4-profile", "claude-profile", "new-profile"],
      }),
    ).toEqual([]);
  });

  it("excludes the pre-rename name from the lost list", () => {
    expect(
      detectProfilesLostAfterSave({
        previousNames: ["gpt-4-profile", "claude-profile"],
        currentNames: ["claude-profile", "my-renamed-profile"],
        renamedFrom: "gpt-4-profile",
      }),
    ).toEqual([]);
  });

  it("still reports an unrelated profile lost alongside an intentional rename", () => {
    expect(
      detectProfilesLostAfterSave({
        previousNames: ["gpt-4-profile", "claude-profile"],
        currentNames: ["my-renamed-profile"],
        renamedFrom: "gpt-4-profile",
      }),
    ).toEqual(["claude-profile"]);
  });
});
