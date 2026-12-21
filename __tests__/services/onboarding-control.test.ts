import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  handleOnboardingControlAction,
  RECEIPT_NEXT_STEP,
  withNextStep,
} from "#/services/onboarding-control";
import { useOnboardingCopilotStore } from "#/stores/onboarding-copilot-store";
import { useOnboardingStudioStore } from "#/stores/onboarding-studio-store";
import { useEventStore } from "#/stores/use-event-store";
import {
  ONBOARDING_CONTROL_COMMANDS,
  ONBOARDING_CONTROL_ACTION_KIND,
  ONBOARDING_RESULT_PREFIX,
} from "#/constants/onboarding-control";
import { ONBOARDING_CONTROL_CLIENT_TOOL } from "#/api/onboarding-control-client-tool";
import { completeOnboardingSessionForConversation } from "#/hooks/query/use-onboarding-session";
import type { OnboardingControlAction } from "#/types/agent-server/core";
import { ONBOARDING_SYSTEM_BRIEF } from "#/components/features/environment/copilot/onboarding-brief";

vi.mock("#/api/environment-service/environment-service.api", () => ({
  EnvironmentService: {
    probe: vi.fn(async () => ({
      ok: true,
      vantage: "edge" as const,
      latencyMs: 12,
      checks: [
        { id: "reachable", ok: true, labelKey: "PROBE$CHECK_REACHABLE" },
      ],
      probedAt: "2026-08-30T00:00:00.000Z",
    })),
    handoffPacket: vi.fn(async () => ({
      markdown: "# packet",
      allowlistCsv: "",
    })),
    assignTask: vi.fn(async () => undefined),
  },
  EnvironmentServiceError: class extends Error {},
}));

vi.mock(
  "#/api/conversation-service/agent-server-conversation-service.api",
  () => ({ default: { sendMessage: vi.fn(async () => undefined) } }),
);

const snapshot = vi.hoisted(() => ({
  value: {
    connections: [] as Record<string, unknown>[],
    can_write_connections: true as boolean | null,
  },
}));
vi.mock("#/lib/environment/connection-snapshot", () => ({
  snapshotConnections: vi.fn(async () => snapshot.value),
}));

const companyProfile = vi.hoisted(() => ({
  facts: [] as Record<string, unknown>[],
  mergeFacts: vi.fn(async () => []),
}));
vi.mock("#/lib/data-platform/repositories/company-profile-repository", () => ({
  companyProfileRepository: {
    get: vi.fn(async () => ({ facts: companyProfile.facts })),
    mergeFacts: companyProfile.mergeFacts,
  },
}));
vi.mock("#/lib/data-platform/repositories/repository-identity", () => ({
  resolveOrgId: vi.fn(async () => "org-1"),
}));

vi.mock("#/hooks/query/use-onboarding-session", () => ({
  completeOnboardingSessionForConversation: vi.fn(async () => undefined),
}));

function action(
  overrides: Partial<OnboardingControlAction>,
): OnboardingControlAction {
  return {
    kind: ONBOARDING_CONTROL_ACTION_KIND,
    command: "navigate",
    ...overrides,
  } as OnboardingControlAction;
}

let posted: string[];
const context = {
  postResult: (message: string) => posted.push(message),
  conversationId: "conv-1",
};

/** What an interview has learned before a plan is allowed. */
function seedCoreDiscovery() {
  useOnboardingStudioStore.getState().mergeFacts(
    (["stack", "delivery", "systems"] as const).map((section) => ({
      key: `${section}.seed`,
      section,
      text: `${section} answer`,
      confidence: "stated" as const,
      at: "2026-10-13T00:00:00.000Z",
    })),
  );
}

beforeEach(() => {
  posted = [];
  useOnboardingCopilotStore.setState({
    open: false,
    seedPrompt: null,
    pendingCredentialRequest: null,
  });
  useOnboardingStudioStore.getState().reset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("onboarding_control tool schema", () => {
  /**
   * The security property is a negative one, so it has to be tested as such:
   * no parameter anywhere in this schema may accept a credential value. That
   * is what makes "the agent never sees a secret" structural rather than a
   * convention someone has to keep remembering.
   */
  it("has no parameter that invites a credential value", () => {
    const properties = (
      ONBOARDING_CONTROL_CLIENT_TOOL.parameters as {
        properties: Record<string, { type: string }>;
      }
    ).properties;

    const suspicious = Object.keys(properties).filter((name) =>
      /secret|token|password|credential|api_?key/i.test(name),
    );
    expect(suspicious).toEqual([]);
  });

  it("refuses unknown parameters", () => {
    expect(
      (
        ONBOARDING_CONTROL_CLIENT_TOOL.parameters as {
          additionalProperties: boolean;
        }
      ).additionalProperties,
    ).toBe(false);
  });

  it("ships every command at once", () => {
    // The agent-server caches a client tool's schema per name for its process
    // lifetime and rejects re-registration with a different one, so growing
    // this enum later breaks running servers. The test exists to make that a
    // deliberate decision rather than an accident.
    const enumerated = (
      ONBOARDING_CONTROL_CLIENT_TOOL.parameters as {
        properties: { command: { enum: string[] } };
      }
    ).properties.command.enum;
    expect(enumerated).toEqual([...ONBOARDING_CONTROL_COMMANDS]);
  });
});

describe("handleOnboardingControlAction", () => {
  it("focuses a workbench view without moving the browser", async () => {
    // The original implementation called navigate() here, which threw the
    // user out of the conversation mid-sentence. `navigate` now only changes
    // which panel is in focus.
    await handleOnboardingControlAction(
      action({ command: "navigate", payload: { view: "network" } }),
      context,
    );
    expect(useOnboardingStudioStore.getState().view).toBe("network");
    const payload = JSON.parse(posted[0].replace(ONBOARDING_RESULT_PREFIX, ""));
    expect(payload.status).toBe("focused");
  });

  it("returns corrective guidance for an unknown command", async () => {
    // The agent-server validates parameter names but not enum values, so a
    // bad command arrives intact; the agent can only recover if we say what
    // is valid instead of failing silently.
    await handleOnboardingControlAction(
      action({ command: "definitely_not_a_command" }),
      context,
    );
    const payload = JSON.parse(posted[0].replace(ONBOARDING_RESULT_PREFIX, ""));
    expect(payload.reason).toBe("unknown_command");
    expect(payload.valid_commands).toContain("run_probe");
  });

  it("requests credentials by field name and stores no value", async () => {
    await handleOnboardingControlAction(
      action({
        command: "request_credentials",
        provider_id: "pinecone",
        fields: ["apiKey"],
      }),
      context,
    );

    const pending =
      useOnboardingCopilotStore.getState().pendingCredentialRequest;
    expect(pending?.providerId).toBe("pinecone");
    expect(pending?.fields).toEqual(["apiKey"]);

    // The whole store, serialised, must contain no value-shaped slot -- the
    // request carries names only, and there is nowhere for a value to land.
    const snapshot = JSON.stringify(useOnboardingCopilotStore.getState());
    expect(snapshot).not.toMatch(/"value"|"credentials"|"secret"/i);

    // Nothing is reported yet: the credential sheet posts the receipt once
    // the value has gone browser -> edge function and come back verified.
    expect(posted).toEqual([]);
  });

  it("ignores field names the manifest does not mark secret", async () => {
    await handleOnboardingControlAction(
      action({
        command: "request_credentials",
        provider_id: "pinecone",
        // indexHost is configuration, not a credential; asking for it through
        // the secret path would store it encrypted and unreadable.
        fields: ["indexHost"],
      }),
      context,
    );
    const pending =
      useOnboardingCopilotStore.getState().pendingCredentialRequest;
    expect(pending?.fields).toEqual(["apiKey"]);
  });

  it("rejects an unknown provider rather than opening an empty form", async () => {
    await handleOnboardingControlAction(
      action({ command: "request_credentials", provider_id: "not-a-provider" }),
      context,
    );
    const payload = JSON.parse(posted[0].replace(ONBOARDING_RESULT_PREFIX, ""));
    expect(payload.reason).toBe("unknown_provider");
    expect(
      useOnboardingCopilotStore.getState().pendingCredentialRequest,
    ).toBeNull();
  });

  it("refuses egress targets outside the registry", async () => {
    // Otherwise run_probe is a port scanner the agent can be talked into
    // operating from inside the customer's network.
    await handleOnboardingControlAction(
      action({
        command: "run_probe",
        probe_kind: "egress",
        targets: ["internal-payroll.corp"],
      }),
      context,
    );
    const payload = JSON.parse(posted[0].replace(ONBOARDING_RESULT_PREFIX, ""));
    expect(payload.status).toBe("rejected");
    expect(payload.rejected).toEqual(["internal-payroll.corp"]);
  });

  it("probes a known host and labels the vantage it came from", async () => {
    await handleOnboardingControlAction(
      action({
        command: "run_probe",
        probe_kind: "egress",
        targets: ["api.github.com", "internal-payroll.corp"],
      }),
      context,
    );
    const payload = JSON.parse(posted[0].replace(ONBOARDING_RESULT_PREFIX, ""));
    expect(payload.status).toBe("ok");
    expect(payload.vantage).toBe("edge");
    expect(payload.vantage_note).toMatch(/not the customer/i);
    expect(payload.rejected_targets).toEqual(["internal-payroll.corp"]);
  });

  it("delegates a runtime-vantage probe instead of answering from the wrong network", async () => {
    await handleOnboardingControlAction(
      action({
        command: "run_probe",
        probe_kind: "egress",
        targets: ["api.github.com"],
        vantage: "runtime",
      }),
      context,
    );
    const payload = JSON.parse(posted[0].replace(ONBOARDING_RESULT_PREFIX, ""));
    expect(payload.status).toBe("delegated");
    expect(payload.run).toContain("environment-preflight.mjs");
  });

  it("never applies a profile change itself", async () => {
    await handleOnboardingControlAction(
      action({
        command: "propose_profile_change",
        payload: { patch: { mode: "air-gapped" } },
        rationale: "no outbound access",
      }),
      context,
    );
    const payload = JSON.parse(posted[0].replace(ONBOARDING_RESULT_PREFIX, ""));
    expect(payload.status).toBe("awaiting_user");
    expect(payload.patch_keys).toEqual(["mode"]);
  });

  it("ends the onboarding session so a finished conversation is never resumed forever", async () => {
    // Without this, the session row stayed `status: "active"` after
    // complete_setup, and the partial unique index on "one active session
    // per org" permanently pinned every future visit to this same finished
    // conversation.
    await handleOnboardingControlAction(
      action({ command: "complete_setup" }),
      context,
    );
    expect(completeOnboardingSessionForConversation).toHaveBeenCalledWith(
      "conv-1",
    );
    const payload = JSON.parse(posted[0].replace(ONBOARDING_RESULT_PREFIX, ""));
    expect(payload.status).toBe("completed");
  });

  it("still completes setup for a caller that has no conversation id to end", async () => {
    await handleOnboardingControlAction(action({ command: "complete_setup" }), {
      postResult: (message: string) => posted.push(message),
    });
    expect(completeOnboardingSessionForConversation).not.toHaveBeenCalled();
    const payload = JSON.parse(posted[0].replace(ONBOARDING_RESULT_PREFIX, ""));
    expect(payload.status).toBe("completed");
  });

  it("waits for the session-completed write before rendering the summary card, so the card's own cache invalidation cannot race ahead of it", async () => {
    // The summary card mounts and invalidates/refetches the onboarding-session
    // query as soon as it is pushed. If that push happened before this write
    // landed, the refetch could observe (and cache, for staleTime) the
    // session as still "active".
    const order: string[] = [];
    vi.mocked(completeOnboardingSessionForConversation).mockImplementation(
      async () => {
        await Promise.resolve();
        order.push("session-completed");
      },
    );
    const originalPushCard = useOnboardingStudioStore.getState().pushCard;
    const pushCardSpy = vi
      .spyOn(useOnboardingStudioStore.getState(), "pushCard")
      .mockImplementation((card) => {
        order.push("summary-card-pushed");
        return originalPushCard(card);
      });

    await handleOnboardingControlAction(
      action({ command: "complete_setup" }),
      context,
    );

    expect(order).toEqual(["session-completed", "summary-card-pushed"]);
    pushCardSpy.mockRestore();
  });
});

describe("the interview loop", () => {
  it("records facts and defaults an unlabelled one to inferred", async () => {
    // An inferred fact played back as something the user said is how the agent
    // starts confidently telling people things they never told it, so the
    // unsafe direction has to be the one that requires an explicit claim.
    await handleOnboardingControlAction(
      action({
        command: "record_discovery",
        payload: {
          facts: [
            {
              key: "lang",
              section: "stack",
              text: "Mostly Go",
              confidence: "stated",
            },
            { key: "mono", section: "stack", text: "Probably a monorepo" },
          ],
        },
      }),
      context,
    );

    const facts = useOnboardingStudioStore.getState().facts;
    expect(facts).toHaveLength(2);
    expect(facts.find((fact) => fact.key === "lang")?.confidence).toBe(
      "stated",
    );
    expect(facts.find((fact) => fact.key === "mono")?.confidence).toBe(
      "inferred",
    );
  });

  it("corrects a fact in place instead of contradicting itself", async () => {
    const record = (text: string) =>
      handleOnboardingControlAction(
        action({
          command: "record_discovery",
          payload: { facts: [{ key: "vcs", section: "stack", text }] },
        }),
        context,
      );

    await record("They use GitLab");
    await record("Actually GitHub Enterprise");

    const facts = useOnboardingStudioStore.getState().facts;
    expect(facts).toHaveLength(1);
    expect(facts[0].text).toBe("Actually GitHub Enterprise");
  });

  it.each([
    "CI uses ghp_abcdefghijklmnopqrstuvwxyz012345",
    "The registry token is Zk3vQ9mT7xW2pL8nR5sB1cY6dF4gH0jA for all builds",
    "Tests use postgres://ci:S3cretPw9@db.acme.internal/app",
  ])("refuses to store a pasted credential: %s", async (text) => {
    // The interview is exactly where someone answers "how do builds
    // authenticate?" by pasting the token.
    await handleOnboardingControlAction(
      action({
        command: "record_discovery",
        payload: {
          facts: [
            {
              key: "ci-auth",
              section: "delivery",
              text,
            },
          ],
        },
      }),
      context,
    );

    const payload = JSON.parse(posted[0].replace(ONBOARDING_RESULT_PREFIX, ""));
    expect(payload.status).toBe("rejected");
    expect(payload.reason).toBe("looks_like_credential");
    expect(useOnboardingStudioStore.getState().facts).toEqual([]);
  });

  // Case study round 3: rejecting an unknown section ("llm") only made the
  // agent retry the same fact, six times in one session.
  it("keeps a fact in an unknown section under org instead of refusing it", async () => {
    await handleOnboardingControlAction(
      action({
        command: "record_discovery",
        payload: {
          facts: [
            { key: "x", section: "astrology", text: "Mercury retrograde" },
          ],
        },
      }),
      context,
    );
    const payload = JSON.parse(posted[0].replace(ONBOARDING_RESULT_PREFIX, ""));
    expect(payload.status).toBe("recorded");
    expect(useOnboardingStudioStore.getState().facts).toEqual([
      expect.objectContaining({ key: "x", section: "org" }),
    ]);
  });

  it("tells the agent what exists instead of freezing it into the schema", async () => {
    await handleOnboardingControlAction(
      action({ command: "describe" }),
      context,
    );
    const payload = JSON.parse(posted[0].replace(ONBOARDING_RESULT_PREFIX, ""));
    expect(payload.providers.length).toBeGreaterThan(30);
    expect(payload.providers[0]).toHaveProperty("secret_fields");
    expect(payload.commands).toContain("record_discovery");
  });

  it("tells the agent what is already connected and what needs reconnecting", async () => {
    snapshot.value = {
      connections: [
        { provider: "github", status: "ok", needs_reconnect: false },
        { provider: "jira-cloud", status: "expired", needs_reconnect: true },
      ],
      can_write_connections: false,
    };

    await handleOnboardingControlAction(
      action({ command: "describe" }),
      context,
    );

    const payload = JSON.parse(posted[0].replace(ONBOARDING_RESULT_PREFIX, ""));
    expect(payload.connections).toHaveLength(2);
    expect(payload.connections[1]).toMatchObject({
      provider: "jira-cloud",
      needs_reconnect: true,
    });
    expect(payload.can_write_connections).toBe(false);
  });

  it("says when a repeated record_discovery saved nothing new", async () => {
    const record = action({
      command: "record_discovery",
      payload: {
        facts: [
          {
            key: "ci",
            section: "delivery",
            text: "GitLab CI",
            confidence: "stated",
          },
        ],
      },
    });
    await handleOnboardingControlAction(record, context);
    await handleOnboardingControlAction(record, context);

    const receipt = JSON.parse(
      posted.at(-1)!.replace(ONBOARDING_RESULT_PREFIX, ""),
    );
    expect(receipt).toMatchObject({ status: "already_recorded", count: 0 });
  });

  it("refuses a plan before the interview has covered the basics", async () => {
    await handleOnboardingControlAction(
      action({
        command: "set_setup_plan",
        payload: { steps: [{ id: "a", title: "Connect source control" }] },
      }),
      context,
    );

    const receipt = JSON.parse(
      posted.at(-1)!.replace(ONBOARDING_RESULT_PREFIX, ""),
    );
    expect(receipt).toMatchObject({
      status: "rejected",
      reason: "discovery_incomplete",
      missing_sections: ["stack", "delivery", "systems"],
    });
    expect(useOnboardingStudioStore.getState().steps).toEqual([]);
  });

  it("plans, then advances to the next outstanding step", async () => {
    seedCoreDiscovery();
    await handleOnboardingControlAction(
      action({
        command: "set_setup_plan",
        payload: {
          steps: [
            { id: "a", title: "Connect source control" },
            { id: "b", title: "Connect an issue tracker" },
          ],
        },
      }),
      context,
    );
    expect(useOnboardingStudioStore.getState().currentStepId).toBe("a");

    await handleOnboardingControlAction(
      action({
        command: "advance_plan",
        payload: { stepId: "a", status: "done" },
      }),
      context,
    );
    expect(useOnboardingStudioStore.getState().currentStepId).toBe("b");
  });

  // Case study S2 (case-studies/onboarding): "in_progress" used to count as
  // done, a connection step finished with nothing connected, and
  // complete_setup closed the session anyway.
  describe("does not let unfinished work count as finished", () => {
    const plan = () => {
      seedCoreDiscovery();
      return handleOnboardingControlAction(
        action({
          command: "set_setup_plan",
          payload: {
            steps: [
              {
                id: "scm",
                title: "Reconnect GitHub",
                capability: "source-control",
              },
              { id: "talk", title: "Agree on conventions" },
            ],
          },
        }),
        context,
      );
    };
    const lastReceipt = () =>
      JSON.parse(posted.at(-1)!.replace(ONBOARDING_RESULT_PREFIX, ""));

    it("treats in_progress as started, and rejects a status it does not know", async () => {
      await plan();
      await handleOnboardingControlAction(
        action({
          command: "advance_plan",
          payload: { stepId: "talk", status: "in_progress" },
        }),
        context,
      );
      expect(
        useOnboardingStudioStore.getState().steps.find((s) => s.id === "talk")
          ?.status,
      ).toBe("active");

      await handleOnboardingControlAction(
        action({
          command: "advance_plan",
          payload: { stepId: "talk", status: "almost" },
        }),
        context,
      );
      expect(lastReceipt()).toMatchObject({
        status: "rejected",
        reason: "invalid_status",
      });
    });

    it("refuses to finish a connection step until that connection works", async () => {
      await plan();
      snapshot.value = {
        connections: [
          {
            capability: "source-control",
            status: "revoked",
            needs_reconnect: true,
          },
        ],
        can_write_connections: true,
      };
      await handleOnboardingControlAction(
        action({
          command: "advance_plan",
          payload: { stepId: "scm", status: "done" },
        }),
        context,
      );
      expect(lastReceipt()).toMatchObject({
        status: "rejected",
        reason: "not_verified",
      });

      snapshot.value = {
        connections: [
          {
            capability: "source-control",
            status: "ok",
            needs_reconnect: false,
          },
        ],
        can_write_connections: true,
      };
      await handleOnboardingControlAction(
        action({
          command: "advance_plan",
          payload: { stepId: "scm", status: "done" },
        }),
        context,
      );
      expect(lastReceipt()).toMatchObject({ status: "advanced" });
      snapshot.value = { connections: [], can_write_connections: true };
    });

    it("does not let another provider's connection finish the step", async () => {
      await plan();
      useOnboardingStudioStore.getState().pushCard({
        id: "form:gitlab-self-managed:default",
        kind: "form",
        capability: "source-control",
        providerId: "gitlab-self-managed",
        instanceKey: "default",
        fields: "all",
        status: "open",
      });
      snapshot.value = {
        connections: [
          {
            provider: "github",
            capability: "source-control",
            status: "ok",
            needs_reconnect: false,
          },
        ],
        can_write_connections: true,
      };

      await handleOnboardingControlAction(
        action({
          command: "advance_plan",
          payload: { stepId: "scm", status: "done" },
        }),
        context,
      );

      expect(lastReceipt()).toMatchObject({
        status: "rejected",
        reason: "not_verified",
      });
      snapshot.value = { connections: [], can_write_connections: true };
    });

    // A bank's GitLab on gitlab.<bank>.internal: the Edge Function cannot
    // call it, so its row says "error"; the check from the agent's runtime
    // is what counts.
    it("counts a private-network connection that passed from the runtime", async () => {
      await plan();
      snapshot.value = {
        connections: [
          {
            provider: "gitlab-self-managed",
            capability: "source-control",
            status: "error",
            needs_reconnect: false,
          },
        ],
        can_write_connections: true,
      };
      useOnboardingStudioStore.getState().recordRuntimeCheck({
        providerId: "gitlab-self-managed",
        capability: "source-control",
        instanceKey: "default",
        ok: true,
        scheme: "https",
        envNames: ["GITLAB_SELF_MANAGED_ACCESS_TOKEN"],
        at: "2026-10-13T00:00:00.000Z",
      });

      await handleOnboardingControlAction(
        action({
          command: "advance_plan",
          payload: { stepId: "scm", status: "done" },
        }),
        context,
      );

      expect(lastReceipt()).toMatchObject({ status: "advanced" });
      snapshot.value = { connections: [], can_write_connections: true };
    });

    it("will not complete setup while steps are still open", async () => {
      await plan();
      await handleOnboardingControlAction(
        action({ command: "complete_setup" }),
        context,
      );
      expect(lastReceipt()).toMatchObject({
        status: "rejected",
        reason: "steps_outstanding",
      });
      expect(completeOnboardingSessionForConversation).not.toHaveBeenCalled();
    });
  });
});

// Case study S5 (case-studies/onboarding): facts lived only in one tab's
// localStorage, so a second session asked everything again.
describe("what the agent learns is kept on the org", () => {
  afterEach(() => {
    companyProfile.facts = [];
  });

  it("saves recorded facts to the company profile, accepting common section names", async () => {
    await handleOnboardingControlAction(
      action({
        command: "record_discovery",
        payload: {
          facts: [
            {
              key: "ci.system",
              section: "ci",
              text: "GitLab CI",
              confidence: "stated",
            },
            {
              key: "network.proxy",
              section: "proxy",
              text: "Authenticated proxy",
              confidence: "stated",
            },
          ],
        },
      }),
      context,
    );

    expect(companyProfile.mergeFacts).toHaveBeenCalledWith("org-1", [
      expect.objectContaining({ key: "ci.system", section: "delivery" }),
      expect.objectContaining({ key: "network.proxy", section: "network" }),
    ]);
    const receipt = JSON.parse(
      posted.at(-1)!.replace(ONBOARDING_RESULT_PREFIX, ""),
    );
    expect(receipt).toMatchObject({
      status: "recorded",
      count: 2,
      saved_to_company_profile: true,
    });
  });

  it("starts a new session from what earlier sessions learned", async () => {
    companyProfile.facts = [
      {
        key: "systems.scm",
        section: "systems",
        text: "Self-managed GitLab",
        confidence: "stated",
        at: "2026-10-13T00:00:00.000Z",
      },
    ];

    await handleOnboardingControlAction(
      action({ command: "describe" }),
      context,
    );

    const receipt = JSON.parse(
      posted.at(-1)!.replace(ONBOARDING_RESULT_PREFIX, ""),
    );
    expect(receipt.known_facts).toEqual([
      expect.objectContaining({
        key: "systems.scm",
        text: "Self-managed GitLab",
      }),
    ]);
    expect(receipt).toMatchObject({
      returning: true,
      known_sections: ["systems"],
    });
    expect(receipt.missing_sections).toContain("network");
  });
});

describe("the workbench, not the browser", () => {
  it("shows a provider picker as a card and stays put", async () => {
    await handleOnboardingControlAction(
      action({ command: "show_provider_picker", capability: "vector-store" }),
      context,
    );
    const cards = useOnboardingStudioStore.getState().cards;
    expect(cards.some((card) => card.kind === "picker")).toBe(true);
  });

  it("replaces a retried connection form rather than stacking dead ones", async () => {
    const open = () =>
      handleOnboardingControlAction(
        action({
          command: "open_connection_form",
          provider_id: "pinecone",
        }),
        context,
      );
    await open();
    await open();

    const forms = useOnboardingStudioStore
      .getState()
      .cards.filter((card) => card.kind === "form");
    expect(forms).toHaveLength(1);
  });
});

describe("receipts ask for the next step", () => {
  it("adds a next step to a receipt that has none, and keeps one that does", () => {
    const plain = withNextStep(
      `${ONBOARDING_RESULT_PREFIX}{"status":"planned"}`,
    );
    expect(JSON.parse(plain.slice(ONBOARDING_RESULT_PREFIX.length))).toEqual({
      status: "planned",
      next: RECEIPT_NEXT_STEP,
    });

    const own = `${ONBOARDING_RESULT_PREFIX}{"status":"completed","next":"Summarise."}`;
    expect(withNextStep(own)).toBe(own);
    expect(withNextStep("hello")).toBe("hello");
  });
});

// Case study rounds 2-5: work assigned to it-team@, security-team@ and
// iam-team@ addresses nobody had given the agent.
describe("tasks go only to people the user named", () => {
  const assign = (assigneeEmail: string) =>
    handleOnboardingControlAction(
      action({
        command: "assign_task",
        payload: { requirementId: "proxy-password", assigneeEmail },
      }),
      context,
    );
  const lastReceipt = () =>
    JSON.parse(posted.at(-1)!.replace(ONBOARDING_RESULT_PREFIX, ""));

  afterEach(() => {
    useEventStore.setState({ events: [] });
  });

  it("refuses an address the user never gave", async () => {
    await assign("iam-team@northwind.internal");

    expect(lastReceipt()).toMatchObject({
      status: "rejected",
      reason: "assignee_not_given_by_user",
    });
  });

  it("assigns to an address the user typed", async () => {
    useEventStore.setState({
      events: [
        {
          id: "u1",
          timestamp: "2026-10-13T00:00:00.000Z",
          source: "user",
          llm_message: {
            role: "user",
            content: [
              {
                type: "text",
                text: "Ask Sam at sam.iam@northwind.example for the proxy password.",
              },
            ],
          },
        },
      ] as never,
    });

    await assign("sam.iam@northwind.example");

    expect(lastReceipt()).toMatchObject({ status: "assigned" });
  });
});

describe("onboarding brief", () => {
  it("tells the agent not to name its commands to the person", () => {
    // Live, the agent told the user "Describe came back" (BF-292).
    expect(ONBOARDING_SYSTEM_BRIEF).toMatch(
      /never name your commands, tools or receipts/i,
    );
  });
});
