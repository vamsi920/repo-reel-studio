import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsClient } from "@openhands/typescript-client/clients";
import SettingsService, {
  type SettingsApiResponse,
} from "#/api/settings-service/settings-service.api";
import { __resetActiveStoreForTests } from "#/api/backend-registry/active-store";
import { DEFAULT_SETTINGS } from "#/services/settings";

const responseFor = (model: string): SettingsApiResponse => ({
  agent_settings: { llm: { model, api_key: `enc-key-for-${model}` } },
  conversation_settings: {},
  llm_api_key_is_set: true,
});

describe("SettingsService cache (break-fix)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    __resetActiveStoreForTests();
    SettingsService.invalidateCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    SettingsService.invalidateCache();
  });

  it("does not let a request started before invalidateCache() repopulate the cache", async () => {
    // Arrange: a settings read for backend A is in flight when the user
    // switches backends (ActiveBackendProvider calls invalidateCache()).
    let resolveA!: (value: SettingsApiResponse) => void;
    const getSettings = vi
      .spyOn(SettingsClient.prototype, "getSettings")
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveA = resolve as (value: SettingsApiResponse) => void;
          }) as ReturnType<SettingsClient["getSettings"]>,
      )
      .mockResolvedValue(
        responseFor("model-B") as Awaited<
          ReturnType<SettingsClient["getSettings"]>
        >,
      );
    const inFlight = SettingsService.getSettings();
    SettingsService.invalidateCache();
    resolveA(responseFor("model-A"));
    await inFlight;

    // Act: first read on the new backend.
    const settings = await SettingsService.getSettings();

    // Assert: backend B's settings, not A's stale response.
    expect(getSettings).toHaveBeenCalledTimes(2);
    expect(settings.llm_model).toBe("model-B");
  });

  it("does not keep an old encrypted key alive by reading the display settings", async () => {
    // Arrange: a chat was started on key A; the key was then replaced from
    // another tab, and this tab's settings page refetched after the expiry.
    vi.useFakeTimers({ now: new Date("2026-12-21T09:00:00Z") });
    const asResponse = (model: string) =>
      responseFor(model) as Awaited<ReturnType<SettingsClient["getSettings"]>>;
    vi.spyOn(SettingsClient.prototype, "getSettings")
      .mockResolvedValueOnce(asResponse("model-A"))
      .mockResolvedValue(asResponse("model-B"));
    await SettingsService.getSettingsForConversation();
    vi.setSystemTime(new Date("2026-12-21T09:06:00Z"));
    await SettingsService.getSettings();

    // Act
    const { agentSettings } =
      await SettingsService.getSettingsForConversation();
    vi.useRealTimers();

    // Assert
    expect(agentSettings.llm).toMatchObject({
      api_key: "enc-key-for-model-B",
    });
  });

  it("keeps typed defaults when the server reports unset app preferences as null", async () => {
    // Arrange: an agent-server with no stored preferences serialises every
    // AppPreferences field as null (see DEFAULT_APP_PREFERENCES in the MSW
    // settings handler), including non-nullable ones like `language`.
    vi.spyOn(SettingsClient.prototype, "getSettings").mockResolvedValue({
      ...responseFor("model-A"),
      misc_settings: {
        app_preferences: {
          language: null,
          enable_sound_notifications: null,
          model_routing_mode: null,
        },
      },
    } as unknown as Awaited<ReturnType<SettingsClient["getSettings"]>>);

    // Act
    const settings = await SettingsService.getSettings();

    // Assert: `Settings.language: string` etc. must not become null.
    expect({
      language: settings.language,
      enable_sound_notifications: settings.enable_sound_notifications,
      model_routing_mode: settings.model_routing_mode,
    }).toEqual({
      language: DEFAULT_SETTINGS.language,
      enable_sound_notifications: DEFAULT_SETTINGS.enable_sound_notifications,
      model_routing_mode: DEFAULT_SETTINGS.model_routing_mode,
    });
  });
});
