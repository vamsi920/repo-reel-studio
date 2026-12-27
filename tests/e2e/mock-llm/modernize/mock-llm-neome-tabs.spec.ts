/**
 * Mock-LLM E2E: a Neo ME project open in two tabs, and a tab that loses its
 * network.
 *
 * Break/fix 2026-12-22: the same card answered in two tabs sent the agent two
 * contradicting answers (TypeScript from one tab, Modern JS from the other).
 * A tab now refuses to answer a card another tab already answered and shows
 * that answer instead.
 *
 * Flow (all scripted, no real model):
 *   1. a tiny folder on /modernize; the agent asks a first question
 *   2. a second tab opens the same project and picks another option; the
 *      first tab confirms: the second tab shows that answer, and only one
 *      answer reaches the agent. (A second tab that has not seen the answer
 *      yet is refused by the store: unit tests.)
 *   3. the browser goes offline, a second card is answered, it comes back:
 *      the answer still reaches the agent and the plan appears
 *   4. Start migration, then offline for 90 s while the agent reports its
 *      progress: once back online the studio shows the step done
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

const BASE_DIR = join(realpathSync(tmpdir()), "e2e-neome-tabs");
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

const H = { "X-Session-API-Key": SESSION_API_KEY };
test.describe.configure({ mode: "serial" });

test.describe("Neo ME: two tabs and a network cut", () => {
  let conversationId: string | null = null;
  test.beforeAll(() => {
    rmSync(BASE_DIR, { recursive: true, force: true });
    mkdirSync(TEST_DIR, { recursive: true });
    writeFileSync(
      `${TEST_DIR}/server.js`,
      "require('http').createServer((q, s) => s.end('ok')).listen(3000);\n",
    );
  });

  test("two tabs, offline card answer, offline during a run", async ({
    page,
    request,
    context,
  }) => {
    test.setTimeout(15 * 60_000);
    await ensureMockLLMProfileViaAPI(request);
    await registerTrajectory(request, "t1", [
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
      // Spare replies: the server's title request and receipts that land
      // after the agent went idle each take a turn; when the script runs
      // out the agent retries for minutes and never goes idle.
      { text: "Waiting?" },
      { text: "Waiting?" },
    ]);
    await activateTrajectory(request, "t1");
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

    // Second tab on the same project.
    const tab2 = await context.newPage();
    await routeSessionApiKey(tab2);
    tab2.on("pageerror", (e) => errors.push("tab2 " + String(e)));
    await tab2.goto(page.url(), { waitUntil: "domcontentloaded" });
    await expect(tab2.getByTestId("neome-option-target-js")).toBeVisible({
      timeout: 60_000,
    });

    await registerTrajectory(request, "t2", [
      call("ask_choice", {
        question_id: "deploy",
        title: "Where does it run?",
        kind: "single",
        options: [
          { id: "fly", label: "Fly" },
          { id: "k8s", label: "Kubernetes" },
        ],
      }),
      { text: "Where does it run?" },
      { text: "Waiting?" },
      { text: "Waiting?" },
      { text: "Waiting?" },
      // Spare replies: the server's title request and receipts that land
      // after the agent went idle each take a turn; when the script runs
      // out the agent retries for minutes and never goes idle.
      { text: "Waiting?" },
      { text: "Waiting?" },
    ]);
    await activateTrajectory(request, "t2");
    // Both tabs show the open card. The user picks differently in each,
    // then confirms in the first tab.
    await tab2.getByTestId("neome-option-target-js").click();
    await page.getByTestId("neome-option-target-ts").click();
    await page.getByTestId("neome-confirm-target").click();
    await expect(page.getByTestId("neome-option-deploy-fly")).toBeVisible({
      timeout: 120_000,
    });
    // The second tab now shows the answer instead of an open card.
    const card2 = tab2.getByTestId("neome-question-target");
    await expect(card2).toHaveAttribute("data-status", "answered");
    await expect(tab2.getByTestId("neome-confirm-target")).toBeHidden();
    await waitForAgentIdle(request, () => conversationId);
    const ev1 = JSON.stringify(
      await (
        await request.get(
          `${BACKEND_URL}/api/conversations/${conversationId}/events/search?limit=100`,
          { headers: H },
        )
      ).json(),
    );
    // One answer reaches the agent, the one given.
    expect(
      ev1.match(/question_id[^a-z]+target[^a-z]+selected[^a-z]+(ts|js)/g),
    ).toHaveLength(1);
    expect(ev1).not.toMatch(/question_id[^a-z]+target[^a-z]+selected[^a-z]+js/);
    await tab2.close();

    // Card answered while offline.
    await registerTrajectory(request, "t3", [
      call("set_plan", { steps: PLAN, current_step_id: "migrate" }),
      { text: "Plan ready. Click Start migration?" },
      { text: "Waiting?" },
      { text: "Waiting?" },
      // Spare replies: the server's title request and receipts that land
      // after the agent went idle each take a turn; when the script runs
      // out the agent retries for minutes and never goes idle.
      { text: "Waiting?" },
      { text: "Waiting?" },
    ]);
    await activateTrajectory(request, "t3");
    await context.setOffline(true);
    await page.getByTestId("neome-option-deploy-fly").click();
    await page.getByTestId("neome-confirm-deploy").click();
    await page.waitForTimeout(10_000);
    await context.setOffline(false);
    const plan = page.getByTestId("neome-plan");
    await expect(plan.getByText("Port server.js")).toBeVisible({
      timeout: 150_000,
    });
    await waitForAgentIdle(request, () => conversationId);

    // Offline during a run: the studio calls happen while the tab cannot hear them.
    await registerTrajectory(request, "t4", [
      call("update_progress", { step_id: "migrate", status: "active" }),
      { tool_call: { name: "terminal", arguments: { command: "sleep 3" } } },
      call("update_progress", {
        step_id: "migrate",
        status: "done",
        stats: { files_total: 1, files_done: 1 },
      }),
      { text: "Ported. Next the parity replay?" },
    ]);
    await activateTrajectory(request, "t4");
    const sent = page
      .waitForResponse(
        (r) =>
          r.request().method() === "POST" &&
          /events|messages|run/.test(r.url()),
        { timeout: 30_000 },
      )
      .catch(() => null);
    await page.getByTestId("neome-start-migration").click();
    await sent;
    await context.setOffline(true);
    await page.waitForTimeout(90_000);
    await context.setOffline(false);
    await expect(
      plan
        .locator("li", { hasText: "Port server.js" })
        .locator(".line-through"),
    ).toBeVisible({ timeout: 150_000 });
    expect(errors).toEqual([]);
  });

  test.afterAll(async ({ request }) => {
    if (conversationId)
      await deleteConversation(request, conversationId).catch(() => {});
    await resetMockLLM(request).catch(() => {});
    rmSync(BASE_DIR, { recursive: true, force: true });
  });
});
