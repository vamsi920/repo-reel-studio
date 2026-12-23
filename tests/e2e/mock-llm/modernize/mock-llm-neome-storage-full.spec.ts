/**
 * Mock-LLM E2E: a Neo ME project in a browser whose storage is full.
 *
 * Break/fix 2026-12-23: zustand's persist writes inside every set(), so a
 * full localStorage (QuotaExceededError) made every studio action throw after
 * the change was made in memory. The agent's client-tool call never got its
 * receipt, the run stalled, and a reload lost the project without a word.
 * Stores now save through safeLocalStorage: the tab carries on, a banner says
 * the work is not saved, and "Free up space" drops the Video KT script cache
 * (the one big cache that can be made again) and saves the kept state.
 *
 * Flow (all scripted, no real model):
 *   1. fill localStorage with the Video KT cache until it is full
 *   2. a tiny folder on /modernize: discovery and a question still arrive,
 *      and the "storage full" banner is shown
 *   3. the question is answered: the plan still arrives
 *   4. Free up space: the banner goes; a reload keeps the plan and the answer
 */

import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { waitForAgentIdle } from "./neome-e2e-helpers";
import {
  activateTrajectory,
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

const BASE_DIR = join(realpathSync(tmpdir()), "e2e-neome-storage-full");
const TEST_DIR = join(BASE_DIR, "legacy-shop");
const TOOL = "modernization_control";
const KT_CACHE_KEY = "openhands-kt-tutorial-scripts";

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

/** Fills localStorage with one cache key until nothing more fits. */
async function fillStorage(page: Page) {
  return page.evaluate((key) => {
    localStorage.removeItem(key);
    let low = 0;
    let high = 12_000_000;
    while (high - low > 64) {
      const mid = Math.floor((low + high) / 2);
      try {
        localStorage.setItem(key, "x".repeat(mid));
        low = mid;
      } catch {
        high = mid;
      }
    }
    localStorage.setItem(key, "x".repeat(low));
    return low;
  }, KT_CACHE_KEY);
}

test.describe.configure({ mode: "serial" });

test.describe("Neo ME: browser storage full", () => {
  let conversationId: string | null = null;
  test.beforeAll(() => {
    rmSync(BASE_DIR, { recursive: true, force: true });
    mkdirSync(TEST_DIR, { recursive: true });
    writeFileSync(
      `${TEST_DIR}/server.js`,
      "require('http').createServer((q, s) => s.end('ok')).listen(3000);\n",
    );
  });

  test("keeps working, says so, and saves once space is freed", async ({
    page,
    request,
  }) => {
    test.setTimeout(10 * 60_000);
    await ensureMockLLMProfileViaAPI(request);
    await registerTrajectory(request, "s1", [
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
    await activateTrajectory(request, "s1");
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
    expect(await fillStorage(page)).toBeGreaterThan(100_000);

    await page.getByTestId("neome-pick-folder").click();
    await openFolder(page, TEST_DIR);
    await expect(page.getByTestId("neome-studio")).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByTestId("storage-full-banner")).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByTestId("neome-option-target-ts")).toBeVisible({
      timeout: 120_000,
    });
    await waitForAgentIdle(request, () => conversationId);

    await registerTrajectory(request, "s2", [
      call("set_plan", { steps: PLAN, current_step_id: "migrate" }),
      { text: "Plan ready. Click Start migration?" },
      { text: "Waiting?" },
      { text: "Waiting?" },
    ]);
    await activateTrajectory(request, "s2");
    await page.getByTestId("neome-option-target-ts").click();
    await page.getByTestId("neome-confirm-target").click();
    const plan = page.getByTestId("neome-plan");
    await expect(plan.getByText("Port server.js")).toBeVisible({
      timeout: 150_000,
    });
    await waitForAgentIdle(request, () => conversationId);

    await page.getByTestId("storage-full-free-up").click();
    await expect(page.getByTestId("storage-full-banner")).toBeHidden({
      timeout: 10_000,
    });

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(
      page.getByTestId("neome-plan").getByText("Port server.js"),
    ).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("neome-question-target")).toHaveAttribute(
      "data-status",
      "answered",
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
