import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { createRoutesStub } from "react-router";
import MainApp from "#/routes/root-layout";

// Holds the lazy command menu chunk back, like a slow connection does.
const commandMenuChunk = vi.hoisted(() => {
  let arrive = () => {};
  const arrived = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  return { arrived, arrive: () => arrive() };
});

vi.mock(
  "#/components/features/command-menu/command-menu",
  async (importOriginal) => {
    await commandMenuChunk.arrived;
    return importOriginal();
  },
);

const useConfigMock = vi.fn();
const useSettingsMock = vi.fn();

vi.mock("#/hooks/query/use-config", () => ({
  useConfig: () => useConfigMock(),
}));

vi.mock("#/hooks/query/use-settings", () => ({
  useSettings: () => useSettingsMock(),
}));

vi.mock("#/hooks/use-sync-telemetry-consent", () => ({
  useSyncTelemetryConsent: () => {},
}));

vi.mock("#/hooks/use-telemetry-identity", () => ({
  useTelemetryIdentity: () => {},
}));

vi.mock("#/hooks/use-app-title", () => ({
  useAppTitle: () => "OpenHands",
}));

vi.mock("#/components/features/sidebar/sidebar", () => ({
  Sidebar: () => <div data-testid="sidebar" />,
}));

vi.mock("#/components/features/alerts/alert-banner", () => ({
  AlertBanner: () => <div data-testid="alert-banner" />,
}));

vi.mock("#/components/features/onboarding", () => ({
  OnboardingHost: () => <div data-testid="onboarding-host-stub" />,
}));

vi.mock("#/i18n", () => ({
  default: {
    language: "en",
    changeLanguage: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
  },
}));

const RouterStub = createRoutesStub([
  {
    path: "/",
    Component: MainApp,
    children: [
      {
        path: "/",
        Component: () => <div data-testid="outlet-content" />,
      },
      {
        path: "/automations",
        Component: () => <div data-testid="outlet-content" />,
      },
      {
        path: "/automations/:id",
        Component: () => <div data-testid="outlet-content" />,
      },
      {
        path: "/conversations",
        Component: () => <div data-testid="outlet-content" />,
      },
      {
        path: "/conversations/:id",
        Component: () => <div data-testid="outlet-content" />,
      },
      {
        path: "/composer",
        Component: () => <textarea data-testid="composer" />,
      },
      {
        path: "/settings",
        Component: () => <div data-testid="outlet-content" />,
      },
      {
        path: "/settings/connections",
        Component: () => <div data-testid="connections-page" />,
      },
      {
        path: "/team",
        Component: () => <div data-testid="team-page" />,
      },
    ],
  },
]);

describe("root layout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useConfigMock.mockReturnValue({
      isLoading: false,
      data: {
        maintenance_start_time: null,
        faulty_models: [],
        error_message: null,
        updated_at: new Date().toISOString(),
      },
    });
    useSettingsMock.mockReturnValue({
      data: {
        language: "en",
        user_consents_to_analytics: true,
      },
    });
  });

  it("shows a loading spinner while config is loading", () => {
    useConfigMock.mockReturnValue({ isLoading: true, data: null });

    render(
      <QueryClientProvider client={new QueryClient()}>
        <RouterStub initialEntries={["/"]} />
      </QueryClientProvider>,
    );

    expect(screen.getByTestId("loading-spinner")).toBeInTheDocument();
  });

  it("does not render the analytics consent modal when analytics consent is missing", () => {
    useSettingsMock.mockReturnValue({
      data: {
        language: "en",
        user_consents_to_analytics: null,
      },
    });

    render(
      <QueryClientProvider client={new QueryClient()}>
        <RouterStub initialEntries={["/"]} />
      </QueryClientProvider>,
    );

    expect(screen.getByTestId("sidebar")).toBeInTheDocument();
    expect(screen.getByTestId("outlet-content")).toBeInTheDocument();
    // The analytics consent popup was removed from onboarding: a missing
    // (null) consent value must no longer surface the consent form.
    expect(
      screen.queryByTestId("user-capture-consent-form"),
    ).not.toBeInTheDocument();
  });

  it("mounts OnboardingHost unconditionally, not only behind the onboarding-preview query param", () => {
    // Regression: OnboardingHost owns its own show/hide logic (completion
    // flag, Cloud LLM state, preview mode). Root layout must always mount
    // it so a real first-run user - who never has
    // `?previewOnboardingStep=` in the URL - gets a chance to see the
    // welcome modal at all.
    render(
      <QueryClientProvider client={new QueryClient()}>
        <RouterStub initialEntries={["/"]} />
      </QueryClientProvider>,
    );

    expect(screen.getByTestId("onboarding-host-stub")).toBeInTheDocument();
  });

  it("renders an identical root-layout className across routes so navigation never shifts the outer container", () => {
    const paths = [
      "/",
      "/automations/abc-123",
      "/conversations/abc-123",
      "/settings",
    ];

    const classNames = paths.map((path) => {
      const { unmount } = render(
        <QueryClientProvider client={new QueryClient()}>
          <RouterStub initialEntries={[path]} />
        </QueryClientProvider>,
      );
      const { className } = screen.getByTestId("root-layout");
      unmount();
      return className;
    });

    expect(new Set(classNames).size).toBe(1);
  });

  it("returns the user to the page they were on after GitHub re-authorized", async () => {
    // Arrange: the note left when the app went to GitHub from /team.
    sessionStorage.setItem(
      "neo-github-reconnect-return",
      JSON.stringify({ path: "/team", at: Date.now() }),
    );

    // Act: GitHub's callback always lands on Settings > Connections.
    render(
      <QueryClientProvider client={new QueryClient()}>
        <RouterStub initialEntries={["/settings/connections"]} />
      </QueryClientProvider>,
    );

    // Assert
    expect(await screen.findByTestId("team-page")).toBeInTheDocument();
    expect(sessionStorage.getItem("neo-github-reconnect-return")).toBeNull();
  });

  it("sends what is typed right after Ctrl+K to the command menu, not the composer behind it", async () => {
    // Arrange
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <RouterStub initialEntries={["/composer"]} />
      </QueryClientProvider>,
    );
    const composer = screen.getByTestId("composer");
    await user.click(composer);

    // Act: the menu's code arrives only after the query was typed.
    await user.keyboard("{Control>}k{/Control}secretx{Backspace}");
    commandMenuChunk.arrive();
    const search = await screen.findByRole("combobox", {
      name: "COMMAND_MENU$SEARCH_LABEL",
    });
    await waitFor(() => expect(search).toHaveFocus());
    await user.keyboard("s");

    // Assert
    expect(search).toHaveValue("secrets");
    expect(composer).toHaveValue("");
  });
});
