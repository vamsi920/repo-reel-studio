/**
 * Mock-LLM E2E (local only): a chat whose MCP tool stops working across an
 * agent-server restart (a release restarts the shared server exactly like
 * this) must not leave the user's next message on "Sending…" forever.
 *
 * After a restart the server reconnects every tool of a chat before it takes
 * a message. When one does not answer it replies with a ServerErrorEvent
 * ("Connection closed"), and the page used to show only that, keep the
 * message on "Sending…" and drop it on reload. Now the message fails with a
 * Retry at once, the banner names the tool and links to the MCP page, and
 * once the tool works again Retry carries the chat on.
 *
 * Needs BOT_AGENT_SERVER_PORT (the agent-server's own port) and is skipped
 * without it, like the other crash specs.
 *
 * @spec NB-022 — A broken tool never blocks a chat
 */

import { execSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test, expect, type APIRequestContext } from "@playwright/test";
import {
  BACKEND_URL,
  SESSION_API_KEY,
  activateTrajectory,
  deleteConversation,
  dismissAnalyticsModal,
  ensureMockLLMProfile,
  getConversationIdFromURL,
  registerTrajectory,
  resetMockLLM,
  routeSessionApiKey,
  seedLocalStorage,
  setChatInput,
  waitForNonUserMessageText,
  waitForPath,
  waitForTestId,
} from "../utils/mock-llm-helpers";
import { APP_HOME_PATH } from "../../support/app-paths";

const PORT = process.env.BOT_AGENT_SERVER_PORT ?? "";
const TOOL = "e2e_echo_tool";
const FIRST_TOKEN = "MCP_RESTART_FIRST_7731";
const AFTER_TOKEN = "MCP_RESTART_AFTER_7731";
const SERVER_SCRIPT = resolve(
  "tests/e2e/mock-llm/scripts/mock-mcp-echo-server.mjs",
);

const headers = { "X-Session-API-Key": SESSION_API_KEY };

async function serverUp(request: APIRequestContext) {
  await expect
    .poll(
      async () => {
        const res = await request
          .get(`${BACKEND_URL}/server_info`, { headers })
          .catch(() => null);
        return res?.status() ?? 0;
      },
      { timeout: 300_000, intervals: [2_000] },
    )
    .toBe(200);
}

test.describe.configure({ mode: "serial" });
test.skip(!PORT, "needs BOT_AGENT_SERVER_PORT");

test("a chat whose tool broke across a restart says so, and Retry carries on once it works", async ({
  page,
  request,
}) => {
  test.setTimeout(12 * 60_000);
  const dir = mkdtempSync(join(tmpdir(), "mcp-restart-"));
  const modeFile = join(dir, "mode");
  writeFileSync(modeFile, "ok");
  let conversationId: string | null = null;
  try {
    const created = await request.post(
      `${BACKEND_URL}/api/settings/mcp/${TOOL}`,
      {
        headers,
        data: {
          command: "node",
          args: [SERVER_SCRIPT],
          env: { BF_MCP_MODE_FILE: modeFile },
        },
      },
    );
    expect(created.status(), await created.text()).toBe(201);

    await seedLocalStorage(page);
    await ensureMockLLMProfile(page);
    await resetMockLLM(request);
    await registerTrajectory(request, "mcp-restart-first", [
      { tool_call: { name: "bf_echo", arguments: { text: "one" } } },
      { text: FIRST_TOKEN },
    ]);
    await activateTrajectory(request, "mcp-restart-first");

    await routeSessionApiKey(page);
    await page.goto(APP_HOME_PATH, { waitUntil: "domcontentloaded" });
    await dismissAnalyticsModal(page);
    await waitForTestId(page, "home-chat-launcher");
    await setChatInput(page, "Use the echo tool.");
    await page.getByTestId("submit-button").click();
    await waitForPath(page, /\/conversations\/.+/, 30_000);
    conversationId = getConversationIdFromURL(page);
    await waitForNonUserMessageText(page, FIRST_TOKEN, 90_000);

    await test.step("the tool breaks and the agent-server restarts", async () => {
      writeFileSync(modeFile, "exit");
      const pid = execSync(`lsof -tiTCP:${PORT} -sTCP:LISTEN`)
        .toString()
        .trim()
        .split("\n")[0];
      execSync(`kill -9 ${pid}`);
      await page.waitForTimeout(5_000);
      await serverUp(request);
    });

    await test.step("the next message fails with Retry and the tool is named", async () => {
      await page.reload({ waitUntil: "domcontentloaded" });
      await setChatInput(page, "Echo again.");
      await page.getByTestId("submit-button").click();
      await expect(page.getByTestId("chat-message-retry")).toBeVisible({
        timeout: 120_000,
      });
      const banner = page.getByTestId("error-message-banner");
      await expect(banner).toContainText("A tool is not responding", {
        timeout: 60_000,
      });
      await expect(banner).toContainText(TOOL);
      await expect(page.getByTestId("error-message-banner-reauth")).toHaveText(
        "Open MCP servers",
      );
    });

    await test.step("once the tool works again, Retry carries the chat on", async () => {
      writeFileSync(modeFile, "ok");
      await registerTrajectory(request, "mcp-restart-after", [
        { text: AFTER_TOKEN },
        { text: AFTER_TOKEN },
      ]);
      await activateTrajectory(request, "mcp-restart-after");
      await page.getByTestId("chat-message-retry").click();
      await waitForNonUserMessageText(page, AFTER_TOKEN, 120_000);
      await expect(page.getByTestId("chat-message-retry")).toHaveCount(0);
    });
  } finally {
    if (conversationId) {
      await deleteConversation(request, conversationId).catch(() => {});
    }
    await request
      .delete(`${BACKEND_URL}/api/settings/mcp/${TOOL}`, { headers })
      .catch(() => {});
    await resetMockLLM(request);
    rmSync(dir, { recursive: true, force: true });
  }
});
