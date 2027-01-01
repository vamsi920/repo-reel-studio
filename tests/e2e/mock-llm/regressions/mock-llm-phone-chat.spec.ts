/**
 * Mock-LLM E2E: a chat job on a phone (375 px), interrupted by a reload.
 *
 * Found on 2026-12-31 (BF-770): below 360 px the composer dropped the whole
 * agent status control, so a phone user could neither Stop nor Resume the
 * agent. The same control had already set the shared "agent loading" flag
 * during its first render (before the composer was measured) and nothing
 * cleared it after it unmounted, so the Files / Terminal panel sat on
 * "Loading..." for good.
 *
 * Flow:
 *   1. Start a chat at 375 px with a scripted reply.
 *   2. Ask for a command that runs ~45 s: Stop is reachable.
 *   3. Reload in the middle of the command.
 *   4. Open the panel: the Files tab is usable, not covered by a loader.
 *   5. Back to the chat and Stop: the agent really pauses.
 */

import { test, expect } from "@playwright/test";
import {
  seedLocalStorage,
  routeSessionApiKey,
  dismissAnalyticsModal,
  waitForTestId,
  waitForPath,
  getConversationIdFromURL,
  waitForNonUserMessageText,
  deleteConversation,
  resetMockLLM,
  registerTrajectory,
  activateTrajectory,
  ensureMockLLMProfile,
  setChatInput,
  BACKEND_URL,
  SESSION_API_KEY,
} from "../utils/mock-llm-helpers";
import { APP_HOME_PATH } from "../../support/app-paths";

const READY_TOKEN = "PHONE_CHAT_READY_770";
const LONG_COMMAND =
  "for i in $(seq 1 45); do echo line $i; sleep 1; done; echo phone-done";

test.describe.configure({ mode: "serial" });

test.describe("mock-LLM chat on a phone", () => {
  let conversationId: string | null = null;

  test.afterEach(async ({ request }) => {
    if (conversationId) {
      try {
        await deleteConversation(request, conversationId);
      } catch {
        // best-effort cleanup
      }
      conversationId = null;
    }
    await resetMockLLM(request);
  });

  // @spec BF-770 — phone: Stop/Resume reachable, panel never stuck on Loading
  test("Stop is reachable and the panel loads after a reload mid-command", async ({
    browser,
    request,
  }) => {
    test.setTimeout(300_000);

    const setupPage = await browser.newPage();
    await seedLocalStorage(setupPage);
    await ensureMockLLMProfile(setupPage);
    await setupPage.close();

    const context = await browser.newContext({
      viewport: { width: 375, height: 812 },
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    await seedLocalStorage(page);
    await routeSessionApiKey(page);

    await resetMockLLM(request);
    await registerTrajectory(
      request,
      "phone-ready",
      Array.from({ length: 4 }, () => ({ text: READY_TOKEN })),
    );
    await activateTrajectory(request, "phone-ready");

    await page.goto(APP_HOME_PATH, { waitUntil: "domcontentloaded" });
    await dismissAnalyticsModal(page);
    await waitForTestId(page, "home-chat-launcher");
    await setChatInput(page, "Say you are ready.");
    await page.getByTestId("submit-button").click();
    await waitForPath(page, /\/conversations\/.+/, 30_000);
    conversationId = getConversationIdFromURL(page);
    await waitForNonUserMessageText(page, READY_TOKEN, 60_000);

    await registerTrajectory(request, "phone-run", [
      {
        tool_call: {
          name: "terminal",
          arguments: { command: LONG_COMMAND, timeout: 120 },
        },
      },
      ...Array.from({ length: 4 }, () => ({ text: "PHONE_CHAT_DONE_770" })),
    ]);
    await activateTrajectory(request, "phone-run");
    await setChatInput(page, "Run the long command.");
    await page.getByTestId("submit-button").click();
    await expect(
      page
        .getByTestId("chat-interface")
        .getByText(/seq 1 45/)
        .first(),
    ).toBeVisible({ timeout: 60_000 });

    await test.step("Stop is reachable on a phone", async () => {
      await expect(page.getByTestId("stop-button")).toBeVisible({
        timeout: 15_000,
      });
    });

    await test.step("after a reload the panel is usable, not stuck loading", async () => {
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByTestId("right-panel-toggle").click({ timeout: 30_000 });
      await waitForPath(page, /\/panel$/, 15_000);
      // A trial click fails while the loading overlay still covers the tab.
      await page
        .getByTestId("files-tab-refresh")
        .click({ trial: true, timeout: 20_000 });
      await page.getByTestId("conversation-mobile-panel-back").click();
    });

    await test.step("Stop pauses the agent", async () => {
      const stop = page.getByTestId("stop-button");
      await expect(stop).toBeVisible({ timeout: 30_000 });
      await stop.click();
      await expect
        .poll(
          async () => {
            const response = await request.get(
              `${BACKEND_URL}/api/conversations/${conversationId}`,
              { headers: { "X-Session-API-Key": SESSION_API_KEY } },
            );
            return (await response.json()).execution_status;
          },
          { timeout: 30_000 },
        )
        .toBe("paused");
      await expect(page.getByTestId("play-button")).toBeVisible({
        timeout: 15_000,
      });
    });

    await context.close();
  });
});
