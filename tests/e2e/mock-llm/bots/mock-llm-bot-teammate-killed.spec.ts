/**
 * Mock-LLM E2E (local only): a bot hands a job to a teammate, and the
 * agent-server is killed with SIGKILL while the teammate's command runs (a
 * release or a crashed host does exactly this). Afterwards the bot must not
 * be told its teammate finished the job.
 *
 * The teammate's model calls come from a side script (requests that carry
 * the teammate brief), so the lead's and the teammate's steps never mix.
 * Needs BOT_AGENT_SERVER_PORT (the agent-server's own port) and is skipped
 * without it, like the Neo ME crash spec.
 */

import { execSync } from "node:child_process";
import { test, expect } from "@playwright/test";
import {
  activateTrajectory,
  BACKEND_URL,
  MOCK_LLM_BASE_URL,
  SESSION_API_KEY,
  dismissAnalyticsModal,
  ensureMockLLMProfileViaAPI,
  registerTrajectory,
  resetMockLLM,
  routeSessionApiKey,
  seedLocalStorage,
} from "../utils/mock-llm-helpers";

const PORT = process.env.BOT_AGENT_SERVER_PORT ?? "";
const TEAMMATE_MARKER = "<NEO_BOT_TEAMMATE>";

function bot(command: string, payload: Record<string, unknown> = {}) {
  return {
    tool_call: {
      name: "bot_control",
      arguments: { command, payload, rationale: "scripted e2e step" },
    },
  };
}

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

test("a teammate killed mid-command is not reported as finished", async ({
  page,
  request,
}) => {
  test.setTimeout(10 * 60_000);
  await resetMockLLM(request);
  await ensureMockLLMProfileViaAPI(request);
  await registerTrajectory(request, "bot-lead", [
    bot("describe"),
    bot("delegate", {
      role: "Engineer",
      task: "Run the long check and report.",
      isolation: "shared",
    }),
    { text: "LEAD_WAITING: waiting for your click." },
    // Woken by whatever the studio says about the teammate.
    ...Array.from({ length: 8 }, (_, i) => ({ text: `LEAD_WOKEN_${i}` })),
  ]);
  await activateTrajectory(request, "bot-lead");
  const side = await request.post(
    `${MOCK_LLM_BASE_URL}/admin/trajectory/side`,
    {
      data: {
        marker: TEAMMATE_MARKER,
        turns: [
          {
            tool_call: {
              name: "terminal",
              arguments: { command: "sleep 90 && echo MATE_CHECK_DONE" },
            },
          },
          // After Continue the teammate reports.
          { text: "MATE_REPORT: the check passed." },
          { text: "MATE_REPORT_AGAIN" },
          { text: "MATE_REPORT_AGAIN" },
        ],
      },
    },
  );
  expect(side.ok()).toBe(true);

  await seedLocalStorage(page);
  await routeSessionApiKey(page);
  await page.goto("/bots", { waitUntil: "domcontentloaded" });
  await dismissAnalyticsModal(page);
  await page
    .getByTestId("bot-goal-input")
    .fill("[break-fix] run the long check");
  await page.getByTestId("bot-goal-create").click();

  // A starter that asks first holds the hand-off for a click.
  const approve = page.getByRole("button", { name: "Approve" }).first();
  await expect(approve).toBeVisible({ timeout: 120_000 });
  await approve.click();
  const teammate = page.locator('li[data-testid^="bot-teammate-mate"]');
  await expect(teammate).toBeVisible({ timeout: 120_000 });
  // The teammate's command is running.
  await expect(teammate).toContainText(/working|starting/i, {
    timeout: 60_000,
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

  // The deck says the teammate broke off and offers a way on; the bot is
  // told it did not finish (never "finished").
  const continueButton = page.locator(
    '[data-testid^="bot-teammate-continue-"]',
  );
  await expect(continueButton).toBeVisible({ timeout: 120_000 });
  await expect(teammate).not.toContainText(/finished/i);
  await continueButton.click();
  // Started again, it reports, and the deck shows it finished.
  await expect(teammate).toContainText("MATE_REPORT", { timeout: 180_000 });
  await expect(teammate).toContainText(/finished/i, { timeout: 60_000 });
  await expect(continueButton).toHaveCount(0);
});
