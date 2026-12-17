import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { WebhookTriggerPanel } from "#/components/features/automations/detail/webhook-trigger-panel";
import {
  __resetActiveStoreForTests,
  setActiveSelection,
  setRegisteredBackends,
} from "#/api/backend-registry/active-store";
import { ActiveBackendProvider } from "#/contexts/active-backend-context";
import AutomationService from "#/api/automation-service/automation-service.api";
import {
  displaySuccessToast,
  displayWarningToast,
} from "#/utils/custom-toast-handlers";
import {
  rememberWebhookSecret,
  WEBHOOK_EVENT_KEY_EXPR,
} from "#/utils/automation-webhook";

vi.mock("#/api/automation-service/automation-service.api", () => ({
  default: {
    createCustomWebhook: vi.fn(),
    listCustomWebhooks: vi.fn(),
    rotateWebhookSecret: vi.fn(),
    sendWebhookTestEvent: vi.fn(),
  },
}));

vi.mock("#/utils/custom-toast-handlers", () => ({
  displayErrorToast: vi.fn(),
  displaySuccessToast: vi.fn(),
  displayWarningToast: vi.fn(),
}));

const HOOK = {
  id: "w1",
  org_id: "o",
  name: "Deploy watch",
  source: "deploy-watch-ab12",
  webhook_url:
    "http://localhost:8000/api/automation/v1/events/o/deploy-watch-ab12",
  event_key_expr: "type",
  signature_header: "X-Signature-256",
  enabled: true,
};

function renderPanel(source: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ActiveBackendProvider>
        <WebhookTriggerPanel
          automationId="a1"
          automationName="Deploy watch"
          source={source}
        />
      </ActiveBackendProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  __resetActiveStoreForTests();
  setRegisteredBackends([
    {
      id: "local-1",
      name: "Local",
      host: "http://localhost:8000",
      apiKey: "k",
      kind: "local",
    },
  ]);
  setActiveSelection({ backendId: "local-1" });
  vi.mocked(AutomationService.listCustomWebhooks).mockResolvedValue([HOOK]);
});

afterEach(() => {
  __resetActiveStoreForTests();
  vi.clearAllMocks();
});

describe("WebhookTriggerPanel", () => {
  it.each([
    ["http://localhost:8000", 1],
    ["http://192.168.1.20:8000", 1],
    ["https://neo-agent-server.fly.dev", 0],
  ])("mentions a tunnel only when %s needs one", async (origin, notes) => {
    vi.mocked(AutomationService.listCustomWebhooks).mockResolvedValue([
      { ...HOOK, webhook_url: `${origin}/api/automation/v1/events/o/x` },
    ]);

    renderPanel(HOOK.source);

    await screen.findByTestId("webhook-url");
    expect(
      screen.queryAllByText("AUTOMATIONS$WEBHOOK$REACHABILITY"),
    ).toHaveLength(notes);
  });

  it("shows the secret once after creation and sends a signed test event", async () => {
    const user = userEvent.setup();
    rememberWebhookSecret(HOOK.source, "whsec_fresh");
    vi.mocked(AutomationService.sendWebhookTestEvent).mockResolvedValue(1);

    renderPanel(HOOK.source);

    expect(await screen.findByTestId("webhook-url")).toHaveTextContent(
      HOOK.webhook_url,
    );
    expect(screen.getByTestId("webhook-secret")).toHaveTextContent(
      "whsec_fresh",
    );
    await user.click(screen.getByTestId("webhook-send-test"));
    expect(AutomationService.sendWebhookTestEvent).toHaveBeenCalledWith({
      webhook_url: HOOK.webhook_url,
      signature_header: "X-Signature-256",
      secret: "whsec_fresh",
    });
  });

  it("warns instead of reporting success when the test event started no run", async () => {
    const user = userEvent.setup();
    rememberWebhookSecret(HOOK.source, "whsec_fresh");
    vi.mocked(AutomationService.sendWebhookTestEvent).mockResolvedValue(0);

    renderPanel(HOOK.source);
    await user.click(await screen.findByTestId("webhook-send-test"));

    await waitFor(() =>
      expect(displayWarningToast).toHaveBeenCalledWith(
        "AUTOMATIONS$WEBHOOK$TEST_NO_RUN",
      ),
    );
    expect(displaySuccessToast).not.toHaveBeenCalled();
  });

  it("hides an unknown secret until a new one is generated", async () => {
    const user = userEvent.setup();
    vi.mocked(AutomationService.rotateWebhookSecret).mockResolvedValue(
      "whsec_rotated",
    );
    vi.mocked(AutomationService.listCustomWebhooks).mockResolvedValue([
      { ...HOOK, source: "other-hook" },
    ]);

    renderPanel("other-hook");

    await screen.findByTestId("webhook-url");
    expect(screen.queryByTestId("webhook-secret")).toBeNull();
    expect(screen.queryByTestId("webhook-send-test")).toBeNull();
    await user.click(screen.getByTestId("webhook-rotate-secret"));
    expect(AutomationService.rotateWebhookSecret).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "BUTTON$CONFIRM" }));
    await waitFor(() =>
      expect(screen.getByTestId("webhook-secret")).toHaveTextContent(
        "whsec_rotated",
      ),
    );
  });

  it("says an unregistered address can never start the automation, and registers it once", async () => {
    // Arrange: an automation imported from another install.
    vi.mocked(AutomationService.listCustomWebhooks).mockResolvedValue([]);
    vi.mocked(AutomationService.createCustomWebhook).mockImplementation(
      async () => {
        vi.mocked(AutomationService.listCustomWebhooks).mockResolvedValue([
          { ...HOOK, source: "imported-hook" },
        ]);
        return { ...HOOK, webhook_secret: "whsec_new" };
      },
    );
    renderPanel("imported-hook");
    const create = await screen.findByTestId("webhook-create-address");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "AUTOMATIONS$WEBHOOK$NOT_REGISTERED",
    );

    // Act
    await act(async () => {
      create.click();
      create.click();
    });

    // Assert
    expect(await screen.findByTestId("webhook-secret")).toHaveTextContent(
      "whsec_new",
    );
    expect(vi.mocked(AutomationService.createCustomWebhook).mock.calls).toEqual(
      [
        [
          {
            name: "Deploy watch",
            source: "imported-hook",
            event_key_expr: WEBHOOK_EVENT_KEY_EXPR,
          },
        ],
      ],
    );
  });

  it("offers no address for a source name the service would change or refuse", async () => {
    vi.mocked(AutomationService.listCustomWebhooks).mockResolvedValue([]);

    renderPanel("Deploy Watch");

    await screen.findByRole("alert");
    expect(screen.queryByTestId("webhook-create-address")).toBeNull();
  });

  it.each([
    ["is loading", () => new Promise<never>(() => {})],
    ["cannot be read", () => Promise.reject(new Error("offline"))],
    [
      "may be cut off",
      () =>
        Promise.resolve(
          Array.from({ length: 100 }, (_, i) => ({
            ...HOOK,
            id: `w${i}`,
            source: `hook-${i}`,
          })),
        ),
    ],
  ])("claims nothing while the webhook list %s", async (_name, list) => {
    vi.mocked(AutomationService.listCustomWebhooks).mockImplementation(list);

    const { container } = renderPanel("imported-hook");

    await waitFor(() =>
      expect(AutomationService.listCustomWebhooks).toHaveBeenCalled(),
    );
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });
    });
    expect(container).toBeEmptyDOMElement();
  });
});
