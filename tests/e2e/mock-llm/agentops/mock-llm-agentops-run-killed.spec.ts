/**
 * Mock-LLM E2E (local only): Neo Trace follows a run through a crash of the
 * agent-server in the middle of a tool call (a release restarts the shared
 * server exactly like this), and through the user's follow-up afterwards.
 *
 * Neo Trace must never keep a run that the runtime no longer works on as
 * "running", or its tool call as executing: an hour-long run that looks
 * alive after a restart is what made the owner's stuck Neo ME run hard to
 * read. After the follow-up the same run must finish and say so.
 *
 * Needs BOT_AGENT_SERVER_PORT (the agent-server's own port) and is skipped
 * without it, like the other crash specs.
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
const READY_TOKEN = "TRACE_KILL_READY_5521";
const RESUMED_TOKEN = "TRACE_KILL_RESUMED_5521";
const LONG_COMMAND =
  "for i in $(seq 1 120); do echo tick $i; sleep 1; done; echo trace-done";

type StoredRun = { status?: string; toolCallCount?: number };
type StoredSpan = { kind?: string; status?: string };

async function agentOps<T>(request: APIRequestContext, path: string) {
  const res = await request.get(`${BACKEND_URL}/api/agentops${path}`, {
    headers: { "X-Session-API-Key": SESSION_API_KEY },
  });
  if (!res.ok()) return null;
  return (await res.json()) as T;
}

async function runOf(request: APIRequestContext, id: string) {
  const body = await agentOps<{ run?: StoredRun } & StoredRun>(
    request,
    `/runs/${id}`,
  );
  return body?.run ?? body ?? null;
}

async function toolSpanStatuses(request: APIRequestContext, id: string) {
  const body = await agentOps<{ spans?: StoredSpan[] } | StoredSpan[]>(
    request,
    `/runs/${id}/spans`,
  );
  const spans = Array.isArray(body) ? body : (body?.spans ?? []);
  return spans.filter((s) => s.kind === "tool").map((s) => s.status);
}

async function serverUp(request: APIRequestContext) {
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

test("Neo Trace shows a run cut off by a server crash as stopped, then finished after a follow-up", async ({
  page,
  request,
}) => {
  test.setTimeout(12 * 60_000);
  let conversationId: string | null = null;
  try {
    await seedLocalStorage(page);
    await ensureMockLLMProfile(page);
    await resetMockLLM(request);
    await registerTrajectory(
      request,
      "trace-kill-ready",
      Array.from({ length: 4 }, () => ({ text: READY_TOKEN })),
    );
    await activateTrajectory(request, "trace-kill-ready");

    await routeSessionApiKey(page);
    await page.goto(APP_HOME_PATH, { waitUntil: "domcontentloaded" });
    await dismissAnalyticsModal(page);
    await waitForTestId(page, "home-chat-launcher");
    await setChatInput(page, "Say you are ready.");
    await page.getByTestId("submit-button").click();
    await waitForPath(page, /\/conversations\/.+/, 30_000);
    conversationId = getConversationIdFromURL(page);
    await waitForNonUserMessageText(page, READY_TOKEN, 60_000);

    await registerTrajectory(request, "trace-kill-run", [
      {
        tool_call: {
          name: "terminal",
          arguments: { command: LONG_COMMAND, timeout: 200 },
        },
      },
      ...Array.from({ length: 6 }, () => ({ text: RESUMED_TOKEN })),
    ]);
    await activateTrajectory(request, "trace-kill-run");
    await setChatInput(page, "Run the long command.");
    await page.getByTestId("submit-button").click();

    const id = conversationId;
    await test.step("mid-command Neo Trace shows the run working", async () => {
      await expect
        .poll(async () => (await runOf(request, id))?.status, {
          timeout: 90_000,
        })
        .toBe("running");
      await expect
        .poll(async () => toolSpanStatuses(request, id), { timeout: 60_000 })
        .toContain("executing");
    });

    await test.step("kill -9 the agent-server mid-command", async () => {
      const pid = execSync(`lsof -tiTCP:${PORT} -sTCP:LISTEN`)
        .toString()
        .trim()
        .split("\n")[0];
      execSync(`kill -9 ${pid}`);
      await page.waitForTimeout(5_000);
      await serverUp(request);
    });

    await test.step("Neo Trace no longer calls it running or executing", async () => {
      await expect
        .poll(async () => (await runOf(request, id))?.status, {
          timeout: 120_000,
        })
        .not.toMatch(/^(running|waiting_for_confirmation)$/);
      await expect
        .poll(async () => toolSpanStatuses(request, id), { timeout: 60_000 })
        .not.toContain("executing");
      await page.goto(`/agentops/runs/${id}`, {
        waitUntil: "domcontentloaded",
      });
      await expect(page.getByTestId("agentops-run-detail")).toBeVisible({
        timeout: 60_000,
      });
      await expect(page.getByTestId("run-status-running")).toHaveCount(0);
    });

    await test.step("a follow-up message finishes the same run", async () => {
      await page.goto(`/conversations/${id}`, {
        waitUntil: "domcontentloaded",
      });
      await setChatInput(page, "Please continue.");
      await page.getByTestId("submit-button").click();
      await waitForNonUserMessageText(page, RESUMED_TOKEN, 180_000);
      await expect
        .poll(async () => (await runOf(request, id))?.status, {
          timeout: 120_000,
        })
        .toBe("finished");
    });
  } finally {
    if (conversationId) {
      await deleteConversation(request, conversationId).catch(() => {});
    }
    await resetMockLLM(request);
  }
});
