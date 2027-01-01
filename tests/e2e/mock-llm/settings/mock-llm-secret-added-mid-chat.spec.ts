/**
 * Mock-LLM E2E (local only): a secret saved on the Secrets page while a chat
 * is open must reach that chat, also after the agent-server restarts (a
 * release restarts the shared server exactly like this).
 *
 * A chat used to get only the secrets that existed when it started: the
 * agent asked for a key, the user saved it, came back, and the command still
 * saw an empty variable, with nothing on the page saying why.
 *
 * Needs BOT_AGENT_SERVER_PORT (the agent-server's own port) and is skipped
 * without it, like the other crash specs.
 *
 * @spec BF-760 — A secret saved after a chat started reaches that chat
 */

import { execSync } from "node:child_process";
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
const FIRST = "E2E_SECRET_FIRST";
const LATER = "E2E_SECRET_LATER";
const headers = { "X-Session-API-Key": SESSION_API_KEY };

async function terminalOutputs(request: APIRequestContext, id: string) {
  const res = await request.get(
    `${BACKEND_URL}/api/conversations/${id}/events/search?limit=100`,
    { headers },
  );
  const body = (await res.json()) as {
    items?: Array<{ kind?: string; observation?: unknown }>;
  };
  return (body.items ?? [])
    .filter((event) => /Observation/.test(String(event.kind)))
    .map((event) => JSON.stringify(event.observation))
    .join("\n");
}

async function serverUp(request: APIRequestContext) {
  await expect
    .poll(
      async () =>
        (
          await request
            .get(`${BACKEND_URL}/server_info`, { headers })
            .catch(() => null)
        )?.status() ?? 0,
      { timeout: 300_000, intervals: [2_000] },
    )
    .toBe(200);
}

const printLengths = (token: string, label: string) => [
  {
    tool_call: {
      name: "terminal",
      arguments: {
        command: `printf '${label} first=%s later=%s\\n' "\${#${FIRST}}" "\${#${LATER}}"`,
      },
    },
  },
  // Spare replies: the auto-title call may take one of them.
  { text: token },
  { text: token },
  { text: token },
];

test.describe.configure({ mode: "serial" });
test.skip(!PORT, "needs BOT_AGENT_SERVER_PORT");

test("a secret saved while a chat is open reaches it, also after a restart", async ({
  page,
  request,
}) => {
  test.setTimeout(12 * 60_000);
  let conversationId: string | null = null;
  try {
    const put = await request.put(`${BACKEND_URL}/api/settings/secrets`, {
      headers,
      data: { name: FIRST, value: "sk-test-breakfix" },
    });
    expect(put.status(), await put.text()).toBeLessThan(300);

    await seedLocalStorage(page);
    await page.addInitScript(() => {
      window.localStorage.setItem("neodevex-chat-view-mode", "transcript");
    });
    await ensureMockLLMProfile(page);
    await resetMockLLM(request);
    await registerTrajectory(
      request,
      "secret-one",
      printLengths("TOK_ONE", "one"),
    );
    await activateTrajectory(request, "secret-one");
    await routeSessionApiKey(page);
    await page.goto(APP_HOME_PATH, { waitUntil: "domcontentloaded" });
    await dismissAnalyticsModal(page);
    await waitForTestId(page, "home-chat-launcher");
    await setChatInput(page, "Print the lengths.");
    await page.getByTestId("submit-button").click();
    await waitForPath(page, /\/conversations\/.+/, 30_000);
    conversationId = getConversationIdFromURL(page);
    await waitForNonUserMessageText(page, "TOK_ONE", 90_000);
    expect(await terminalOutputs(request, conversationId!)).toContain(
      "one first=16 later=0",
    );

    await test.step("the user saves a second secret on the Secrets page", async () => {
      const chatUrl = page.url();
      await page.goto("/settings/secrets");
      await page.getByTestId("add-secret-button").click();
      await page.locator('input[name="secret-name"]').fill(LATER);
      await page.locator('[name="secret-value"]').fill("sk-test-breakfix");
      await page.getByTestId("submit-button").click();
      await expect(page.getByTestId("secrets-settings-screen")).toContainText(
        LATER,
        { timeout: 30_000 },
      );
      await page.goto(chatUrl);
    });

    await test.step("the open chat sees it on the next message", async () => {
      await registerTrajectory(
        request,
        "secret-two",
        printLengths("TOK_TWO", "two"),
      );
      await activateTrajectory(request, "secret-two");
      await setChatInput(page, "Print them again.");
      await page.getByTestId("submit-button").click();
      await waitForNonUserMessageText(page, "TOK_TWO", 90_000);
      expect(await terminalOutputs(request, conversationId!)).toContain(
        "two first=16 later=16",
      );
    });

    await test.step("and still after the agent-server restarts", async () => {
      const pid = execSync(`lsof -tiTCP:${PORT} -sTCP:LISTEN`)
        .toString()
        .trim()
        .split("\n")[0];
      execSync(`kill -9 ${pid}`);
      await page.waitForTimeout(5_000);
      await serverUp(request);
      await registerTrajectory(
        request,
        "secret-three",
        printLengths("TOK_THREE", "three"),
      );
      await activateTrajectory(request, "secret-three");
      await page.reload({ waitUntil: "domcontentloaded" });
      await setChatInput(page, "After the restart.");
      await page.getByTestId("submit-button").click();
      await waitForNonUserMessageText(page, "TOK_THREE", 120_000);
      expect(await terminalOutputs(request, conversationId!)).toContain(
        "three first=16 later=16",
      );
    });
  } finally {
    if (conversationId) {
      await deleteConversation(request, conversationId).catch(() => {});
    }
    for (const name of [FIRST, LATER]) {
      await request
        .delete(`${BACKEND_URL}/api/settings/secrets/${name}`, { headers })
        .catch(() => {});
    }
    await resetMockLLM(request);
  }
});
