import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import EnvironmentOverviewScreen from "#/routes/environment-overview";
import { createEmptyProfile } from "#/lib/environment/types/profile";
import type { ReadinessReport } from "#/lib/environment/types/requirements";
import type { ConnectionRecord } from "#/lib/data-platform/repositories/connections-repository";
import { useOnboardingCopilotStore } from "#/stores/onboarding-copilot-store";

const state = vi.hoisted(() => ({
  supabaseConfigured: true,
  readiness: null as ReadinessReport | null,
  connections: [] as ConnectionRecord[],
}));

vi.mock("#/lib/data-platform/client", () => ({
  get isSupabaseConfigured() {
    return state.supabaseConfigured;
  },
  supabase: null,
}));

vi.mock("#/hooks/query/use-environment-profile", () => ({
  useEnvironmentProfile: () => ({
    data: createEmptyProfile("org-1", "2026-08-30T00:00:00.000Z"),
  }),
}));

vi.mock("#/hooks/query/use-connections", () => ({
  useConnections: () => ({ data: state.connections }),
}));

const listProfiles = vi.hoisted(() => vi.fn());
vi.mock("#/api/profiles-service/profiles-service.api", () => ({
  default: { listProfiles },
}));

const probe = vi.hoisted(() => vi.fn());
vi.mock("#/api/environment-service/environment-service.api", () => ({
  EnvironmentService: { probe },
}));

vi.mock("#/hooks/query/use-environment-readiness", () => ({
  useEnvironmentReadiness: () => state.readiness,
}));

function baseReport(overrides: Partial<ReadinessReport> = {}): ReadinessReport {
  return {
    score: 55,
    items: [],
    blocking: [],
    degrading: [],
    unknown: [],
    byCapability: { "source-control": "ok", llm: "missing" },
    generatedAt: "2026-08-30T00:00:00.000Z",
    ...overrides,
  };
}

function renderScreen() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <EnvironmentOverviewScreen />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function connectionRecord(
  overrides: Partial<ConnectionRecord>,
): ConnectionRecord {
  return {
    id: "conn-1",
    orgId: "org-1",
    capability: "source-control",
    providerId: "github",
    instanceKey: "default",
    displayName: null,
    config: {},
    redactedSummary: {},
    requestedScopes: [],
    grantedScopes: [],
    status: "ok",
    lastProbe: null,
    lastProbeAt: null,
    expiresAt: null,
    createdBy: null,
    createdAt: "2026-08-30T00:00:00.000Z",
    updatedAt: "2026-08-30T00:00:00.000Z",
    ...overrides,
  };
}

beforeEach(() => {
  state.supabaseConfigured = true;
  state.readiness = baseReport();
  state.connections = [];
  listProfiles.mockResolvedValue({ profiles: [], active_profile: null });
  probe.mockReset();
  probe.mockResolvedValue({ ok: true, checks: [] });
  useOnboardingCopilotStore.setState({ open: false, seedPrompt: null });
});

describe("Environment overview", () => {
  it("renders a tile for every capability the product can use", () => {
    renderScreen();
    const grid = screen.getByTestId("capability-grid");
    // One per capability, so an unconfigured capability is visibly absent
    // rather than simply not mentioned.
    expect(within(grid).getAllByRole("link")).toHaveLength(11);
    expect(
      screen.getByTestId("capability-tile-source-control"),
    ).toHaveAttribute("data-status", "ok");
    expect(screen.getByTestId("capability-tile-llm")).toHaveAttribute(
      "data-status",
      "missing",
    );
  });

  it("falls back to 'not checked' for a capability with no evidence", () => {
    renderScreen();
    expect(screen.getByTestId("capability-tile-secrets")).toHaveAttribute(
      "data-status",
      "unknown",
    );
  });

  it("separates blocking, degrading and unchecked into their own panels", () => {
    state.readiness = baseReport({
      blocking: [
        {
          id: "a",
          featureId: "conversation.start",
          featureNameKey: "REQUIREMENT$FEATURE_CONVERSATION_START",
          node: { kind: "env-pair", id: "bridge-key-drift" },
          severity: "blocking",
          status: "unsatisfied",
        },
      ],
      degrading: [
        {
          id: "b",
          featureId: "memory.vector-search",
          featureNameKey: "REQUIREMENT$FEATURE_MEMORY_SEARCH",
          node: { kind: "pg-extension", name: "vector" },
          severity: "degrading",
          status: "unsatisfied",
          degradesToKey: "REQUIREMENT$DEGRADE_MEMORY_SEARCH",
        },
      ],
    });
    renderScreen();

    expect(
      within(screen.getByTestId("environment-blocking")).getByText(
        "AGENT_BRIDGE_API_KEY = AGENT_BRIDGE_API_KEY",
      ),
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId("environment-degrading")).getByText(
        "extension vector",
      ),
    ).toBeInTheDocument();
  });

  it("offers to hand a blocking item to the agent", () => {
    state.readiness = baseReport({
      blocking: [
        {
          id: "a",
          featureId: "conversation.start",
          featureNameKey: "REQUIREMENT$FEATURE_CONVERSATION_START",
          node: { kind: "egress", host: "api.github.com", port: 443 },
          severity: "blocking",
          status: "unsatisfied",
        },
      ],
    });
    renderScreen();
    expect(screen.getByTestId("fix-with-agent-a")).toBeInTheDocument();
  });

  it("says beside the score how many required checks were not done", () => {
    const item = {
      featureId: "conversation.start",
      featureNameKey: "REQUIREMENT$FEATURE_CONVERSATION_START",
      status: "unknown" as const,
    };
    state.readiness = baseReport({
      score: 100,
      unknown: [
        {
          ...item,
          id: "a",
          severity: "blocking",
          node: { kind: "egress", host: "api.github.com", port: 443 },
        },
        {
          ...item,
          id: "b",
          severity: "degrading",
          node: { kind: "egress", host: "example.com", port: 443 },
        },
      ],
    });
    renderScreen();

    expect(screen.getByTestId("readiness-unchecked")).toHaveAttribute(
      "data-count",
      "1",
    );
  });

  it("says everything has been checked when nothing is unknown, not that items are unprobed", () => {
    // Regression: the unknown panel's empty state used to reuse
    // ENVIRONMENT$UNKNOWN_HELP ("These have not been probed yet...") -- the
    // same copy shown as a footer hint when the list is non-empty -- so an
    // install with zero unknown items still claimed things were unprobed.
    state.readiness = baseReport({ unknown: [] });
    renderScreen();
    const panel = screen.getByTestId("environment-unknown");
    expect(
      within(panel).getByText("ENVIRONMENT$UNKNOWN_EMPTY"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("readiness-unchecked")).not.toBeInTheDocument();
    expect(
      within(panel).queryByText("ENVIRONMENT$UNKNOWN_HELP"),
    ).not.toBeInTheDocument();
  });

  it("explains itself instead of rendering an empty board without Supabase", () => {
    state.supabaseConfigured = false;
    renderScreen();
    expect(
      screen.getByTestId("environment-overview-unconfigured"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("capability-grid")).not.toBeInTheDocument();
  });

  it("shows the default instance's provider on a tile, not an unrelated second instance for the same capability", () => {
    // An org can have more than one connection for the same capability (e.g.
    // a second GitHub Enterprise instance). The connections query has no
    // secondary ordering, so which record comes back first is arbitrary --
    // matching on capability alone could pick the non-default instance's
    // logo/name next to a status pip that (via useEnvironmentReadiness)
    // always reflects the "default" instance.
    state.connections = [
      connectionRecord({
        id: "conn-ghes",
        providerId: "github-enterprise",
        instanceKey: "acme-ghes",
      }),
      connectionRecord({
        id: "conn-github",
        providerId: "github",
        instanceKey: "default",
      }),
    ];
    renderScreen();

    const tile = screen.getByTestId("capability-tile-source-control");
    expect(within(tile).getByText("CONNECTOR$GITHUB_NAME")).toBeInTheDocument();
    expect(
      within(tile).queryByText("CONNECTOR$GHES_NAME"),
    ).not.toBeInTheDocument();
  });

  it("seeds the fix-with-agent copilot with the already-known connection diagnosis instead of a generic prompt", async () => {
    // Regression: the CTA used to seed only the feature/requirement label,
    // even though the page already knows the provider, account and missing
    // scopes for a broken connection (visible on the same page's Connections
    // tab) -- forcing the onboarding agent to ask the user to re-explain a
    // failure the app already diagnosed.
    state.connections = [
      connectionRecord({
        providerId: "github",
        displayName: "vamsi920",
        status: "error",
        requestedScopes: ["read:user", "repo"],
        grantedScopes: [],
      }),
    ];
    state.readiness = baseReport({
      blocking: [
        {
          id: "a",
          featureId: "repositories.browse",
          featureNameKey: "REQUIREMENT$FEATURE_REPOSITORIES_BROWSE",
          node: { kind: "capability", capability: "source-control" },
          severity: "blocking",
          status: "unsatisfied",
        },
      ],
    });
    renderScreen();

    await userEvent.click(screen.getByTestId("fix-with-agent-a"));

    const seed = useOnboardingCopilotStore.getState().seedPrompt;
    expect(seed).toContain("CONNECTOR$GITHUB_NAME");
    expect(seed).toContain("vamsi920");
    expect(seed).toContain("read:user, repo");
  });

  it.each([
    ["anthropic/claude-sonnet-5-5", "CONNECTOR$ANTHROPIC_NAME"],
    ["gemini/gemini-4-argon", "CONNECTOR$GEMINI_NAME"],
    ["groq/some-model", "groq"],
  ])(
    "names the provider of the active model %s as %s",
    async (model, expected) => {
      listProfiles.mockResolvedValue({
        profiles: [
          { name: "other", model: "openai/gpt-5.5" },
          { name: "main", model },
        ],
        active_profile: "main",
      });

      renderScreen();

      const tile = screen.getByTestId("capability-tile-llm");
      expect(await within(tile).findByText(expected)).toBeInTheDocument();
    },
  );

  it("runs every check the platform can do from one button", async () => {
    renderScreen();

    await userEvent.click(screen.getByTestId("run-environment-checks"));

    await waitFor(() => expect(probe).toHaveBeenCalledTimes(3));
    expect(probe).toHaveBeenCalledWith(
      "pg-extensions",
      expect.arrayContaining(["vector", "pg_cron", "pg_net"]),
    );
    expect(probe).toHaveBeenCalledWith("deployment-defects");
    expect(probe).toHaveBeenCalledWith(
      "egress",
      expect.arrayContaining(["api.github.com"]),
    );
  });
});
