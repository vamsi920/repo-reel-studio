/**
 * Mock-LLM E2E (local only): the bot's own chat is cut off by a SIGKILL of
 * the agent-server while it runs a command (a release or a crashed host does
 * exactly this). The agent-server marks that run ERROR on restart. The bot
 * page must say what happened and offer a Continue that really starts the
 * bot again; a "Failed" badge alone left the user guessing.
 *
 * Needs BOT_AGENT_SERVER_PORT (the agent-server's own port) and is skipped
 * without it, like the teammate crash spec.
 */

import { execSync } from "node:child_process";
import { test, expect } from "@playwright/test";
import {
  activateTrajectory,
  BACKEND_URL,
  SESSION_API_KEY,
  dismissAnalyticsModal,
  ensureMockLLMProfileViaAPI,
  registerTrajectory,
  resetMockLLM,
  routeSessionApiKey,
  seedLocalStorage,
} from "../utils/mock-llm-helpers";

const PORT = process.env.BOT_AGENT_SERVER_PORT ?? "";

async function serverUp(request: import("@playwright/test").APIRequestContext) {
  await expect
    .poll(
      async () => {
        const res = await request
          .get(`${BACKEND_URL}/server_info`, {
            headers: { "X-Session-API-Key": SESSION_API_KEY },
          })
          .catch(() => null);
        return res?.status() ?? 0;
      },
      { timeout: 300_000, intervals: [2_000] },
    )
    .toBe(200);
}

test.describe.configure({ mode: "serial" });
test.skip(!PORT, "needs BOT_AGENT_SERVER_PORT");

test("a bot cut off by a server crash says so and continues on one click", async ({
  page,
  request,
}) => {
  test.setTimeout(10 * 60_000);
  await resetMockLLM(request);
  await ensureMockLLMProfileViaAPI(request);
  await registerTrajectory(request, "bot-lead-killed", [
    {
      tool_call: {
        name: "terminal",
        arguments: { command: "sleep 90 && echo LEAD_CHECK_DONE" },
      },
    },
    // After Continue the bot answers.
    ...Array.from({ length: 6 }, () => ({ text: "LEAD_RESUMED_OK" })),
  ]);
  await activateTrajectory(request, "bot-lead-killed");

  await seedLocalStorage(page);
  await routeSessionApiKey(page);
  await page.goto("/bots", { waitUntil: "domcontentloaded" });
  await dismissAnalyticsModal(page);
  await page.getByTestId("bot-goal-input").fill("[break-fix] long check");
  await page.getByTestId("bot-goal-create").click();

  // The bot's command is running.
  await expect(page.getByText(/sleep 90/).first()).toBeVisible({
    timeout: 120_000,
  });
  await page.waitForTimeout(8_000);

  const pid = execSync(`lsof -tiTCP:${PORT} -sTCP:LISTEN`)
    .toString()
    .trim()
    .split("\n")[0];
  execSync(`kill -9 ${pid}`);
  // The launcher restarts the crashed agent-server by itself.
  await page.waitForTimeout(5_000);
  await serverUp(request);

  const continueButton = page.getByTestId("error-message-banner-continue");
  await expect(continueButton).toBeVisible({ timeout: 180_000 });
  await expect(page.getByTestId("error-message-banner")).toContainText(
    /restarted/i,
  );
  await continueButton.click();
  await expect(page.getByText("LEAD_RESUMED_OK").first()).toBeVisible({
    timeout: 180_000,
  });
  await expect(continueButton).toHaveCount(0);
});
