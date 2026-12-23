/**
 * Mock-LLM E2E (local only): the agent-server is killed with SIGKILL in the
 * middle of a Neo ME run and started again, like a release or a crashed host.
 *
 *   1. kill -9 while a question card is open; after the restart the user's
 *      answer still reaches the agent and the plan appears
 *   2. kill -9 during a long terminal command; after the restart the studio
 *      says the run stopped and Continue finishes the step
 *   3. kill -9 while a model call is open (the provider hangs); after the
 *      restart, with the provider answering again, Continue finishes the next
 *      step
 *
 * Since the launcher restarts a crashed service by itself, the spec's
 * NEOME_AGENT_SERVER_RESTART executable may do nothing (`true`); it is still
 * required, so CI (which never sets it) skips this slow spec. A real restart
 * script that loses the race to the launcher only logs "address in use".
 */

import { execSync, spawn } from "node:child_process";
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { waitForAgentIdle } from "./neome-e2e-helpers";
import {
  activateTrajectory,
  BACKEND_URL,
  SESSION_API_KEY,
  deleteConversation,
  dismissAnalyticsModal,
  ensureMockLLMProfileViaAPI,
  registerTrajectory,
  resetMockLLM,
  routeSessionApiKey,
  seedLocalStorage,
  setChatInput,
  setMockLLMDelay,
} from "../utils/mock-llm-helpers";
import {
  getFolderBrowserPathSegments,
  getFolderBrowserRootPath,
} from "../utils/folder-workspace-paths";

const BASE_DIR = join(realpathSync(tmpdir()), "e2e-neome-killed");
const TEST_DIR = join(BASE_DIR, "legacy-shop");
const TOOL = "modernization_control";

function call(command: string, payload: Record<string, unknown> = {}) {
  return {
    tool_call: {
      name: TOOL,
      arguments: { command, payload, rationale: "scripted e2e step" },
    },
  };
}

const PLAN = [
  {
    id: "understand",
    phase: "understand",
    title: "Read the code",
    status: "done",
  },
  {
    id: "migrate",
    phase: "migrate",
    title: "Port server.js",
    status: "pending",
  },
  { id: "verify", phase: "verify", title: "Replay parity", status: "pending" },
  {
    id: "report",
    phase: "report",
    title: "Write the report",
    status: "pending",
  },
];

async function openFolder(page: Page, dir: string) {
  await expect(page.getByTestId("folder-browser-modal")).toBeVisible({
    timeout: 15_000,
  });
  const up = page.getByTestId("folder-browser-up");
  const current = page.getByTestId("folder-browser-current-path");
  await expect(current).not.toHaveText("", { timeout: 10_000 });
  while (!(await up.isDisabled())) {
    await up.click();
    await page.waitForTimeout(250);
  }
  await expect(current).toHaveText(getFolderBrowserRootPath(dir));
  for (const segment of getFolderBrowserPathSegments(dir)) {
    const entry = page.getByTestId(`folder-browser-entry-${segment}`);
    await expect(entry).toBeVisible({ timeout: 10_000 });
    await entry.click();
  }
  await expect(current).toHaveText(dir, { timeout: 5_000 });
  await page.getByTestId("folder-browser-use").click();
}

const RESTART = process.env.NEOME_AGENT_SERVER_RESTART ?? "";

/** kill -9 the agent-server, wait, then start it again (like a host restart). */
async function crashAndRestart(
  request: import("@playwright/test").APIRequestContext,
  downMs: number,
) {
  const pid = execSync("lsof -tiTCP:18000 -sTCP:LISTEN")
    .toString()
    .trim()
    .split("\n")[0];
  execSync(`kill -9 ${pid}`);
  await new Promise((r) => setTimeout(r, downMs));
  spawn(RESTART, [], { detached: true, stdio: "ignore" }).unref();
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
      { timeout: 90_000, intervals: [1_000] },
    )
    .toBe(200);
}

test.describe.configure({ mode: "serial" });
test.skip(!RESTART, "needs NEOME_AGENT_SERVER_RESTART");

test.describe("Neo ME survives an agent-server crash", () => {
  let conversationId: string | null = null;

  test.beforeAll(() => {
    rmSync(BASE_DIR, { recursive: true, force: true });
    mkdirSync(TEST_DIR, { recursive: true });
    writeFileSync(
      `${TEST_DIR}/server.js`,
      "require('http').createServer((q, s) => s.end('ok')).listen(3000);\n",
    );
  });

  test("crash with a card open, then crash during a long command", async ({
    page,
    request,
  }) => {
    test.setTimeout(15 * 60_000);
    await ensureMockLLMProfileViaAPI(request);
    await registerTrajectory(request, "neome-k1", [
      call("describe"),
      call("describe"),
      call("record_discovery", {
        components: [
          {
            name: "Shop server",
            kind: "backend",
            language: "JavaScript",
            framework: "Node.js",
            evidence: ["server.js"],
          },
        ],
      }),
      call("ask_choice", {
        question_id: "target",
        title: "Target stack?",
        kind: "single",
        options: [
          { id: "ts", label: "TypeScript" },
          { id: "js", label: "Modern JS" },
        ],
      }),
      { text: "Pick a target stack?" },
      { text: "Waiting for your pick?" },
      { text: "Waiting for your pick?" },
    ]);
    await activateTrajectory(request, "neome-k1");
    await seedLocalStorage(page);
    await routeSessionApiKey(page);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("response", async (res) => {
      if (
        res.request().method() === "POST" &&
        /\/api\/conversations$/.test(new URL(res.url()).pathname) &&
        res.ok()
      ) {
        const body = await res.json().catch(() => null);
        if (body?.id) conversationId = String(body.id);
      }
    });
    await page.goto("/modernize", { waitUntil: "domcontentloaded" });
    await dismissAnalyticsModal(page);
    await page.getByTestId("neome-pick-folder").click();
    await openFolder(page, TEST_DIR);
    await expect(page.getByTestId("neome-studio")).toBeVisible({
      timeout: 60_000,
    });
    const option = page.getByTestId("neome-option-target-ts");
    await expect(option).toBeVisible({ timeout: 120_000 });
    await waitForAgentIdle(request, () => conversationId);

    // Crash 1: card open.
    await crashAndRestart(request, 20_000);
    await registerTrajectory(request, "neome-k2", [
      call("set_plan", { steps: PLAN, current_step_id: "migrate" }),
      { text: "The plan is ready. Click Start migration?" },
      { text: "Waiting for Start migration?" },
      { text: "Waiting for Start migration?" },
    ]);
    await activateTrajectory(request, "neome-k2");
    await option.click();
    await page.getByTestId("neome-confirm-target").click();
    const plan = page.getByTestId("neome-plan");
    await expect(plan.getByText("Port server.js")).toBeVisible({
      timeout: 120_000,
    });
    await waitForAgentIdle(request, () => conversationId);

    // Crash 2: during a long command.
    await registerTrajectory(request, "neome-k3", [
      call("update_progress", { step_id: "migrate", status: "active" }),
      { tool_call: { name: "terminal", arguments: { command: "sleep 120" } } },
      { text: "Done waiting?" },
    ]);
    await activateTrajectory(request, "neome-k3");
    await page.getByTestId("neome-start-migration").click();
    await expect
      .poll(
        async () => {
          const r = await request.get(
            `${BACKEND_URL}/api/conversations/${conversationId}/events/search?limit=100&sort_order=TIMESTAMP_DESC`,
            { headers: { "X-Session-API-Key": SESSION_API_KEY } },
          );
          return JSON.stringify(await r.json()).includes("sleep 120");
        },
        { timeout: 120_000, intervals: [1_000] },
      )
      .toBe(true);
    await page.waitForTimeout(5_000);
    await crashAndRestart(request, 20_000);
    await registerTrajectory(request, "neome-k4", [
      call("update_progress", {
        step_id: "migrate",
        status: "done",
        stats: { files_total: 1, files_done: 1 },
      }),
      { text: "Ported server.js. Next the parity replay?" },
    ]);
    await activateTrajectory(request, "neome-k4");
    const cont = page.getByTestId("neome-continue");
    await expect(cont).toBeVisible({ timeout: 5 * 60_000 });
    await cont.click();
    await expect(
      plan
        .locator("li", { hasText: "Port server.js" })
        .locator(".line-through"),
    ).toBeVisible({ timeout: 120_000 });

    // Crash 3: during an open model call (the provider hangs).
    await waitForAgentIdle(request, () => conversationId);
    await registerTrajectory(request, "neome-k5", [
      call("update_progress", { step_id: "verify", status: "active" }),
      { text: "Starting the parity replay?" },
      { text: "Starting the parity replay?" },
    ]);
    await activateTrajectory(request, "neome-k5");
    await setMockLLMDelay(request, 600);
    await setChatInput(page, "Go on with the parity replay.");
    await page.getByTestId("submit-button").click();
    // The message is in the history, so the model call it starts is open.
    // (Reading the conversation itself would wait on that call's lock.)
    await expect
      .poll(
        async () => {
          const r = await request.get(
            `${BACKEND_URL}/api/conversations/${conversationId}/events/search?limit=20&sort_order=TIMESTAMP_DESC`,
            { headers: { "X-Session-API-Key": SESSION_API_KEY } },
          );
          return JSON.stringify(await r.json()).includes(
            "Go on with the parity replay.",
          );
        },
        { timeout: 60_000, intervals: [1_000] },
      )
      .toBe(true);
    await page.waitForTimeout(10_000);
    await setMockLLMDelay(request, 0);
    await crashAndRestart(request, 20_000);
    await registerTrajectory(request, "neome-k6", [
      call("update_progress", { step_id: "verify", status: "active" }),
      { text: "Replaying parity now?" },
      { text: "Replaying parity now?" },
    ]);
    await activateTrajectory(request, "neome-k6");
    await expect(cont).toBeVisible({ timeout: 5 * 60_000 });
    await cont.click();
    await expect(page.getByTestId("neome-step-verify")).toHaveAttribute(
      "data-status",
      "active",
      { timeout: 120_000 },
    );
    expect(errors).toEqual([]);
  });

  test.afterAll(async ({ request }) => {
    if (conversationId)
      await deleteConversation(request, conversationId).catch(() => {});
    await resetMockLLM(request).catch(() => {});
    rmSync(BASE_DIR, { recursive: true, force: true });
  });
});
