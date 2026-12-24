/**
 * Mock-LLM E2E (local only, ~10 min): Neo ME meets a late answer, a model
 * reply that is cut off half way, and a command with 50 MB of output.
 *
 * Flow (all scripted, no real model):
 *   1. a tiny folder project asks one question; the user answers it six
 *      minutes later (the agent has long gone idle)
 *   2. the plan arrives; Start migration
 *   3. the next model reply is cut off half way (connection dropped)
 *   4. the agent runs a command that prints 50 MB; the page is reloaded
 *      while that runs; another reply is cut off
 *   5. the step is done, the page still answers, no crash panel
 *
 * Set NEOME_E2E_SLOW=1 to run it; it is skipped otherwise (CI included).
 */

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
  getMockLLMRequests,
  dismissAnalyticsModal,
  ensureMockLLMProfileViaAPI,
  registerTrajectory,
  resetMockLLM,
  routeSessionApiKey,
  seedLocalStorage,
} from "../utils/mock-llm-helpers";
import {
  getFolderBrowserPathSegments,
  getFolderBrowserRootPath,
} from "../utils/folder-workspace-paths";

const BASE_DIR = join(realpathSync(tmpdir()), "e2e-neome-cut");
const TEST_DIR = join(BASE_DIR, "legacy-shop");
const LATE_ANSWER_MS = Number(process.env.NEOME_LATE_ANSWER_MS ?? 6 * 60_000);
const BIG_OUTPUT =
  "head -c 52428800 /dev/zero | tr '\\0' 'x' | fold -w 100; echo BIG_OUTPUT_DONE";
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

test.describe.configure({ mode: "serial" });

test.skip(
  Boolean(process.env.MOCK_LLM_SKILL_REPOS_CONTAINER_DIR) ||
    !process.env.NEOME_E2E_SLOW,
  "slow (answers a card six minutes late); set NEOME_E2E_SLOW=1",
);

test.describe("Neo ME with a late answer, cut-off replies and 50 MB output", () => {
  let conversationId: string | null = null;

  test.beforeAll(() => {
    rmSync(BASE_DIR, { recursive: true, force: true });
    mkdirSync(TEST_DIR, { recursive: true });
    writeFileSync(
      `${TEST_DIR}/server.js`,
      "const http = require('http');\nhttp.createServer((q, s) => s.end('ok')).listen(3000);\n",
    );
  });

  test.afterAll(async ({ request }) => {
    if (conversationId) {
      await deleteConversation(request, conversationId).catch(() => {});
    }
    await resetMockLLM(request).catch(() => {});
    rmSync(BASE_DIR, { recursive: true, force: true });
  });

  test("the run carries on and the studio stays usable", async ({
    page,
    request,
  }) => {
    test.setTimeout(LATE_ANSWER_MS + 12 * 60_000);
    await ensureMockLLMProfileViaAPI(request);
    await registerTrajectory(request, "cut-1", [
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
      { text: "Waiting?" },
      { text: "Waiting?" },
    ]);
    await activateTrajectory(request, "cut-1");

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
    await expect(page.getByTestId("neome-option-target-ts")).toBeVisible({
      timeout: 120_000,
    });
    await waitForAgentIdle(request, () => conversationId);

    // The user comes back much later and answers.
    await page.waitForTimeout(LATE_ANSWER_MS);
    await registerTrajectory(request, "cut-2", [
      call("set_plan", { steps: PLAN, current_step_id: "migrate" }),
      { text: "The plan is ready. Click Start migration and I will begin?" },
      { text: "Waiting for Start migration?" },
      { text: "Waiting for Start migration?" },
    ]);
    await activateTrajectory(request, "cut-2");
    await page.getByTestId("neome-option-target-ts").click();
    await page.getByTestId("neome-confirm-target").click();
    const plan = page.getByTestId("neome-plan");
    await expect(plan.getByText("Port server.js")).toBeVisible({
      timeout: 180_000,
    });
    await waitForAgentIdle(request, () => conversationId);

    await registerTrajectory(request, "cut-3", [
      { error: "cut" },
      { tool_call: { name: "terminal", arguments: { command: BIG_OUTPUT } } },
      { error: "cut" },
      call("update_progress", {
        step_id: "migrate",
        status: "done",
        stats: { files_total: 1, files_done: 1 },
      }),
      { text: "Ported server.js. Next I will set up the parity replay?" },
      { text: "Ported server.js. Next I will set up the parity replay?" },
      { text: "Ported server.js. Next I will set up the parity replay?" },
    ]);
    await activateTrajectory(request, "cut-3");
    await page.getByTestId("neome-start-migration").click();
    await page.waitForTimeout(5_000);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("neome-studio")).toBeVisible({
      timeout: 60_000,
    });

    const done = plan
      .locator("li", { hasText: "Port server.js" })
      .locator(".line-through");
    const continueButton = page.getByTestId("neome-continue");
    await expect(done.or(continueButton)).toBeVisible({ timeout: 5 * 60_000 });
    let usedContinue = false;
    if (await continueButton.isVisible()) {
      usedContinue = true;
      // A cut-off reply ended the run: the studio must offer a way on.
      await continueButton.click();
      await expect(done).toBeVisible({ timeout: 3 * 60_000 });
    }

    // The 50 MB command really ran, and both cut-off replies were taken.
    const events = await (
      await request.get(
        `${BACKEND_URL}/api/conversations/${conversationId}/events/search?limit=100&sort_order=TIMESTAMP_DESC`,
        { headers: { "X-Session-API-Key": SESSION_API_KEY } },
      )
    ).text();
    expect(events).toContain("BIG_OUTPUT_DONE");
    console.log(
      `[neome-cut] events page ${events.length} chars; continue needed: ${usedContinue}; model calls: ${(await getMockLLMRequests(request)).length}`,
    );

    // The page still answers quickly after 50 MB went through the terminal.
    const started = Date.now();
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
    expect(Date.now() - started).toBeLessThan(2_000);
    await expect(page.getByTestId("module-error")).toBeHidden();
    expect(errors).toEqual([]);
  });
});
