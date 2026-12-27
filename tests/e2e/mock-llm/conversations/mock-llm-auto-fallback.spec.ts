/**
 * Mock-LLM E2E: Auto mode moves a chat to another model when the provider
 * fails, also when the failure happened while the chat was not open.
 *
 * In Auto mode a provider error (429 / 5xx / timeout) makes Neo switch the
 * chat to another saved profile and carry on. That happened only in a tab
 * that received the error over the WebSocket. A user who closed the tab, or
 * reloaded at the wrong moment, came back to a chat stopped on "Service
 * unavailable", and the next message was routed to the same failing profile
 * again, because nothing had told the router it failed.
 *
 * Flow (scripted model, two profiles on the same mock server):
 *   1. every model call answers 503 (no SDK retries on these profiles)
 *   2. the user sends a message; the run stops on the error
 *   3. the provider is back (for the next call only)
 *   4. Neo switches the chat to the other profile and the reply arrives
 * Variant A keeps the chat open; variant B closes it before the error and
 * opens it again afterwards.
 */

import { test, expect, type APIRequestContext } from "@playwright/test";
import {
  activateTrajectory,
  BACKEND_URL,
  deleteConversation,
  dismissAnalyticsModal,
  ensureMockLLMAgentProfile,
  getConversationIdFromURL,
  MOCK_LLM_AGENT_URL,
  registerTrajectory,
  resetMockLLM,
  routeSessionApiKey,
  seedLocalStorage,
  SESSION_API_KEY,
  setChatInput,
  setMockLLMDelay,
  waitForNonUserMessageText,
  waitForPath,
  waitForTestId,
} from "../utils/mock-llm-helpers";
import { APP_HOME_PATH } from "../../support/app-paths";

const PROFILES = ["auto-fallback-a", "auto-fallback-b"] as const;
const REPLY = "AUTO_FALLBACK_REPLY_OK";
/** Every scripted answer waits this long, so the test can bring the provider
 * back between the error and the call that follows the switch. */
const CALL_DELAY_S = 5;

const headers = {
  "X-Session-API-Key": SESSION_API_KEY,
  "Content-Type": "application/json",
};

async function saveProfile(request: APIRequestContext, name: string) {
  const res = await request.post(
    `${BACKEND_URL}/api/profiles/${encodeURIComponent(name)}`,
    {
      headers,
      data: {
        include_secrets: true,
        llm: {
          model: "openai/mock-test-model",
          api_key: "mock-api-key-for-testing",
          base_url: MOCK_LLM_AGENT_URL,
          // One failed call is one error event: no minutes of SDK retries.
          num_retries: 0,
        },
      },
    },
  );
  expect(res.ok(), `save profile ${name}: ${res.status()}`).toBe(true);
}

async function setRoutingMode(
  request: APIRequestContext,
  mode: "auto" | "manual",
) {
  const res = await request.patch(`${BACKEND_URL}/api/settings`, {
    headers,
    data: {
      misc_settings_diff: { app_preferences: { model_routing_mode: mode } },
    },
  });
  expect(res.ok(), `PATCH routing mode: ${res.status()}`).toBe(true);
}

async function executionStatus(request: APIRequestContext, id: string) {
  const res = await request.get(`${BACKEND_URL}/api/conversations/${id}`, {
    headers,
  });
  const body = res.ok() ? await res.json() : null;
  return String(body?.execution_status ?? "").toLowerCase();
}

async function errorEventCount(request: APIRequestContext, id: string) {
  const res = await request.get(
    `${BACKEND_URL}/api/conversations/${id}/events/search?limit=100&sort_order=TIMESTAMP_DESC`,
    { headers },
  );
  const body = res.ok() ? await res.json() : null;
  const items = (body?.items ?? []) as { kind?: string }[];
  return items.filter((event) => event.kind === "ConversationErrorEvent")
    .length;
}

/** The provider is down: every call fails. */
async function providerDown(request: APIRequestContext) {
  await registerTrajectory(
    request,
    "auto-fallback-down",
    Array.from({ length: 30 }, () => ({ error: "service_unavailable" })),
  );
  await activateTrajectory(request, "auto-fallback-down");
}

async function providerBack(request: APIRequestContext) {
  await registerTrajectory(
    request,
    "auto-fallback-back",
    Array.from({ length: 4 }, () => ({ text: REPLY })),
  );
  await activateTrajectory(request, "auto-fallback-back");
}

test.describe("mock-LLM Auto mode fallback", () => {
  const conversationIds = new Set<string>();

  test.beforeAll(async ({ request }) => {
    for (const name of PROFILES) await saveProfile(request, name);
    await ensureMockLLMAgentProfile(request, PROFILES[0]);
    await setRoutingMode(request, "auto");
  });

  test.beforeEach(async ({ page, request }) => {
    await seedLocalStorage(page);
    await routeSessionApiKey(page);
    await resetMockLLM(request);
    await setMockLLMDelay(request, CALL_DELAY_S);
    await providerDown(request);
  });

  test.afterEach(async ({ request }) => {
    for (const id of Array.from(conversationIds)) {
      await deleteConversation(request, id).catch(() => {});
      conversationIds.delete(id);
    }
    await resetMockLLM(request).catch(() => {});
  });

  test.afterAll(async ({ request }) => {
    await setRoutingMode(request, "manual").catch(() => {});
    await ensureMockLLMAgentProfile(request, "mock-llm").catch(() => {});
    for (const name of PROFILES) {
      await request
        .delete(`${BACKEND_URL}/api/profiles/${encodeURIComponent(name)}`, {
          headers,
        })
        .catch(() => {});
    }
  });

  for (const away of [false, true]) {
    test(
      away
        ? "fails over when the error happened while the chat was closed"
        : "fails over while the chat is open",
      async ({ page, request }) => {
        test.setTimeout(360_000);
        await page.goto(APP_HOME_PATH, { waitUntil: "domcontentloaded" });
        await dismissAnalyticsModal(page);
        await waitForTestId(page, "home-chat-launcher");

        // The composer can repaint while the profiles load and drop the text.
        await expect(async () => {
          await setChatInput(page, "Say hello.");
          await expect(page.getByTestId("chat-input")).toHaveText(
            "Say hello.",
            { timeout: 2_000 },
          );
        }).toPass({ timeout: 30_000 });
        await page.getByTestId("submit-button").click();
        // The first conversation on a fresh stack takes a while to start.
        await waitForPath(page, /\/conversations\/.+/, 120_000);
        const id = getConversationIdFromURL(page);
        conversationIds.add(id);
        const chatUrl = page.url();

        if (away) await page.goto("about:blank");

        // The run stops on the provider error.
        await expect
          .poll(() => errorEventCount(request, id), {
            timeout: 120_000,
            intervals: [200],
          })
          .toBeGreaterThan(0);
        // The provider recovers before the next (delayed) call reads it.
        await providerBack(request);
        expect(await errorEventCount(request, id)).toBe(1);

        if (away) {
          await page.goto(chatUrl, { waitUntil: "domcontentloaded" });
        }

        await waitForNonUserMessageText(page, REPLY, 90_000);
        await expect
          .poll(() => executionStatus(request, id), { timeout: 30_000 })
          .not.toBe("error");
      },
    );
  }
});
