import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test-utils";
import SettingsService from "#/api/settings-service/settings-service.api";
import { ModelRoutingSection } from "#/components/features/settings/llm-profiles/model-routing-section";
import { DEFAULT_SETTINGS } from "#/services/settings";
import { recordFailure, recordSuccess } from "#/lib/model-routing/health";
import { useModelRoutingStore } from "#/stores/model-routing-store";

const PROFILES = [
  {
    name: "pro",
    model: "gemini/gemini-2.5-pro",
    base_url: null,
    api_key_set: true,
  },
  {
    name: "flash",
    model: "gemini/gemini-2.5-flash",
    base_url: null,
    api_key_set: true,
  },
];

afterEach(() => {
  vi.restoreAllMocks();
  useModelRoutingStore.setState({ health: {}, decisions: [] });
});

// @spec MR-018 — Model routing settings
describe("ModelRoutingSection", () => {
  it("saves Auto as the global default", async () => {
    vi.spyOn(SettingsService, "getSettings").mockResolvedValue(
      DEFAULT_SETTINGS,
    );
    const save = vi
      .spyOn(SettingsService, "saveSettings")
      .mockResolvedValue(undefined as never);
    renderWithProviders(<ModelRoutingSection profiles={PROFILES} canManage />);

    await userEvent.click(
      await screen.findByTestId("model-routing-default-auto"),
    );

    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({ model_routing_mode: "auto" }),
      ),
    );
  });

  it("excludes a profile from Auto when it is switched off", async () => {
    vi.spyOn(SettingsService, "getSettings").mockResolvedValue(
      DEFAULT_SETTINGS,
    );
    const save = vi
      .spyOn(SettingsService, "saveSettings")
      .mockResolvedValue(undefined as never);
    renderWithProviders(<ModelRoutingSection profiles={PROFILES} canManage />);

    await userEvent.click(
      await screen.findByTestId("model-routing-include-flash"),
    );

    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({ model_routing_excluded_profiles: ["flash"] }),
      ),
    );
  });

  it("shows a cooling-down profile and lets the user reset it", async () => {
    vi.spyOn(SettingsService, "getSettings").mockResolvedValue(
      DEFAULT_SETTINGS,
    );
    useModelRoutingStore.setState({
      health: { pro: recordFailure(undefined, "rate_limit", Date.now()) },
    });
    renderWithProviders(<ModelRoutingSection profiles={PROFILES} canManage />);

    expect(screen.getByTestId("model-routing-health-pro")).toHaveTextContent(
      "MODEL_ROUTING$HEALTH_COOLING",
    );
    await userEvent.click(
      screen.getByRole("button", {
        name: "SETTINGS$MODEL_ROUTING_RESET_HEALTH",
      }),
    );
    // A reset forgets the calls, so nothing is known about the profile yet.
    expect(screen.getByTestId("model-routing-health-pro")).toHaveTextContent(
      "MODEL_ROUTING$HEALTH_NOT_USED",
    );
  });

  it("says a profile has no API key instead of calling it healthy", async () => {
    vi.spyOn(SettingsService, "getSettings").mockResolvedValue(
      DEFAULT_SETTINGS,
    );
    renderWithProviders(
      <ModelRoutingSection
        profiles={[
          PROFILES[0],
          { ...PROFILES[1], name: "keyless", api_key_set: false },
        ]}
        canManage
      />,
    );

    expect(
      screen.getByTestId("model-routing-health-keyless"),
    ).toHaveTextContent("MODEL_ROUTING$HEALTH_NO_API_KEY");
  });

  // BF-288: a profile Auto never called is not reported healthy.
  it("calls a never-used profile not used yet, and one that answered healthy", () => {
    vi.spyOn(SettingsService, "getSettings").mockResolvedValue(
      DEFAULT_SETTINGS,
    );
    useModelRoutingStore.setState({
      health: { pro: recordSuccess(undefined, Date.now(), 800) },
    });
    renderWithProviders(<ModelRoutingSection profiles={PROFILES} canManage />);

    expect(screen.getByTestId("model-routing-health-pro")).toHaveTextContent(
      "MODEL_ROUTING$HEALTH_HEALTHY",
    );
    expect(screen.getByTestId("model-routing-health-flash")).toHaveTextContent(
      "MODEL_ROUTING$HEALTH_NOT_USED",
    );
    expect(
      screen.queryByRole("button", {
        name: "SETTINGS$MODEL_ROUTING_RESET_HEALTH",
      }),
    ).toBeNull();
  });

  it("rejects a non-positive budget instead of clearing the saved one", async () => {
    // Arrange - a budget is already saved.
    vi.spyOn(SettingsService, "getSettings").mockResolvedValue({
      ...DEFAULT_SETTINGS,
      model_routing_budget_usd: 5,
    });
    const save = vi
      .spyOn(SettingsService, "saveSettings")
      .mockResolvedValue(undefined as never);
    renderWithProviders(<ModelRoutingSection profiles={PROFILES} canManage />);
    const input = await screen.findByTestId("model-routing-budget");
    await waitFor(() => expect(input).toHaveValue(5));

    // Act
    await userEvent.clear(input);
    await userEvent.type(input, "-5");
    await userEvent.click(screen.getByTestId("model-routing-budget-save"));

    // Assert - the user is told why, and the saved budget is kept.
    expect(
      await screen.findByText("AUTOMATIONS$LIMITS$INVALID_BUDGET"),
    ).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
  });

  it("clears the saved budget when the field is emptied", async () => {
    // Arrange
    vi.spyOn(SettingsService, "getSettings").mockResolvedValue({
      ...DEFAULT_SETTINGS,
      model_routing_budget_usd: 5,
    });
    const save = vi
      .spyOn(SettingsService, "saveSettings")
      .mockResolvedValue(undefined as never);
    renderWithProviders(<ModelRoutingSection profiles={PROFILES} canManage />);
    const input = await screen.findByTestId("model-routing-budget");
    await waitFor(() => expect(input).toHaveValue(5));

    // Act
    await userEvent.clear(input);
    await userEvent.click(screen.getByTestId("model-routing-budget-save"));

    // Assert
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({ model_routing_budget_usd: null }),
      ),
    );
  });

  it("dates a recent decision that was not made today", () => {
    vi.spyOn(SettingsService, "getSettings").mockResolvedValue(
      DEFAULT_SETTINGS,
    );
    const today = new Date();
    const earlier = new Date(today);
    earlier.setDate(today.getDate() - 1);
    const decision = (id: string, at: Date) =>
      ({
        id,
        at: at.getTime(),
        task: "chat_turn",
        profileName: "pro",
        reasons: [],
        switched: false,
      }) as never;
    useModelRoutingStore.setState({
      decisions: [decision("now", today), decision("before", earlier)],
    });

    renderWithProviders(<ModelRoutingSection profiles={PROFILES} canManage />);

    const rows = within(
      screen.getByTestId("model-routing-recent"),
    ).getAllByRole("listitem");
    expect(rows[0]).not.toHaveTextContent(today.toLocaleDateString());
    expect(rows[1]).toHaveTextContent(earlier.toLocaleDateString());
  });
});
