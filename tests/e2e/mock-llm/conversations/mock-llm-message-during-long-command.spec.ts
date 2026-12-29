/**
 * Mock-LLM E2E: a message sent while the agent runs a long command.
 *
 * The agent-server holds a conversation for the whole of a tool call, so a
 * message sent during a long command is only echoed back once the command
 * ends. Before the fix the chat called such a message failed after 150 s
 * ("Send timed out" + Retry) although the server had it, and the late echo
 * never cleared that bubble: Retry delivered the message a second time
 * (found live on 2026-12-29 with a 240 s command).
 *
 * Flow:
 *   1. Start a chat with a scripted reply.
 *   2. Ask for a command that runs longer than the 150 s send watchdog.
 *   3. While it runs, send a follow-up message.
 *   4. Past the watchdog: the bubble says it is delivered and waiting, no
 *      Retry is offered.
 *   5. After the command: the follow-up shows exactly once and is answered.
 */

import { test, expect } from "@playwright/test";
import {
  waitForAgentMessageContaining,
  waitForNonUserMessageText,
  seedLocalStorage,
  routeSessionApiKey,
  dismissAnalyticsModal,
  waitForTestId,
  waitForPath,
  getConversationIdFromURL,
  deleteConversation,
  resetMockLLM,
  registerTrajectory,
  activateTrajectory,
  ensureMockLLMProfile,
  setChatInput,
} from "../utils/mock-llm-helpers";
import { APP_HOME_PATH } from "../../support/app-paths";

const READY_TOKEN = "LONG_CMD_READY_7741";
const FOLLOW_UP_REPLY_TOKEN = "LONG_CMD_FOLLOW_UP_7741";
const FOLLOW_UP_MESSAGE = "Follow-up sent while the command runs";
/**
 * Longer than PENDING_MESSAGE_TIMEOUT_MS (150 s). It prints every second:
 * the terminal tool hands a silent command back to the agent early.
 */
const LONG_COMMAND =
  "for i in $(seq 1 175); do echo tick $i; sleep 1; done; echo long-command-done";

test.describe.configure({ mode: "serial" });

test.describe("mock-LLM message during a long command", () => {
  let conversationId: string | null = null;

  test.beforeEach(async ({ page }) => {
    await seedLocalStorage(page);
  });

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

  test("a follow-up sent mid-command is shown as delivered, never as failed, and arrives once", async ({
    page,
    request,
  }) => {
    test.setTimeout(420_000);
    await ensureMockLLMProfile(page);

    // Every slot of the first script is the same reply, so the title request
    // and the internal calls cannot take the agent's turn (BF-266).
    await resetMockLLM(request);
    await registerTrajectory(
      request,
      "long-cmd-ready",
      Array.from({ length: 4 }, () => ({ text: READY_TOKEN })),
    );
    await activateTrajectory(request, "long-cmd-ready");

    await routeSessionApiKey(page);
    await page.goto(APP_HOME_PATH, { waitUntil: "domcontentloaded" });
    await dismissAnalyticsModal(page);
    await waitForTestId(page, "home-chat-launcher");
    await setChatInput(page, "Say you are ready.");
    await page.getByTestId("submit-button").click();
    await waitForPath(page, /\/conversations\/.+/, 30_000);
    conversationId = getConversationIdFromURL(page);
    await waitForNonUserMessageText(page, READY_TOKEN, 60_000);

    // The chat exists now, so only the agent calls the model from here on.
    // Every reply after the command is the same token: the agent-server may
    // read the follow-up into the turn that answers the command (seen in CI)
    // or answer it in a turn of its own, and either is a delivered message.
    await registerTrajectory(request, "long-cmd-run", [
      {
        tool_call: {
          name: "terminal",
          arguments: { command: LONG_COMMAND, timeout: 240 },
        },
      },
      ...Array.from({ length: 4 }, () => ({ text: FOLLOW_UP_REPLY_TOKEN })),
    ]);
    await activateTrajectory(request, "long-cmd-run");

    await setChatInput(page, "Run the long command.");
    await page.getByTestId("submit-button").click();
    await expect(
      page
        .getByTestId("chat-interface")
        .getByText(/seq 1 175/)
        .first(),
    ).toBeVisible({ timeout: 60_000 });

    await setChatInput(page, FOLLOW_UP_MESSAGE);
    await page.getByTestId("submit-button").click();

    await test.step("past the send watchdog the follow-up waits, no Retry", async () => {
      await page.waitForTimeout(160_000);
      await expect(page.getByTestId("chat-message-retry")).toHaveCount(0);
      await expect(page.getByTestId("chat-message-sending")).toBeVisible();
    });

    await test.step("after the command the follow-up shows once and is answered", async () => {
      await waitForAgentMessageContaining(
        request,
        conversationId!,
        FOLLOW_UP_REPLY_TOKEN,
        90_000,
      );
      await expect(page.getByTestId("chat-message-sending")).toHaveCount(0, {
        timeout: 30_000,
      });
      await expect(page.getByTestId("chat-message-retry")).toHaveCount(0);
      await expect(
        page.getByTestId("chat-interface").getByText(FOLLOW_UP_MESSAGE),
      ).toHaveCount(1);
    });
  });
});
