/**
 * Mock-LLM E2E (local only, ~8 min): the model provider hangs in the middle
 * of a Neo ME run (BF-413 / BF-414).
 *
 * A model call that never answers keeps the conversation "running" until the
 * agent server's 5 minute timeout, and it tries six times; Pause cannot cut
 * the call short. The studio used to show only its working motion and, after
 * Pause, a Resume that did nothing.
 *
 * Flow (all scripted, no real model):
 *   1. a tiny folder project gets its plan; the user clicks Start migration
 *   2. every model call now hangs; after five quiet minutes the plan card says
 *      the agent is waiting for the model
 *   3. Pause: the card says Pausing (no Resume while the call is still open)
 *   4. the provider answers again; the timed-out call is retried, the run
 *      settles as paused and Resume finishes the step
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
  dismissAnalyticsModal,
  ensureMockLLMProfileViaAPI,
  registerTrajectory,
  resetMockLLM,
  routeSessionApiKey,
  seedLocalStorage,
  setMockLLMDelay,
} from "../utils/mock-llm-helpers";
import {
  getFolderBrowserPathSegments,
  getFolderBrowserRootPath,
} from "../utils/folder-workspace-paths";

const BASE_DIR = join(realpathSync(tmpdir()), "e2e-neome-hang");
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

test.describe.configure({ mode: "serial" });

test.skip(
  Boolean(process.env.MOCK_LLM_SKILL_REPOS_CONTAINER_DIR) ||
    !process.env.NEOME_E2E_SLOW,
  "slow (waits out the five minute quiet notice); set NEOME_E2E_SLOW=1",
);

test.describe("Neo ME run while the model provider hangs", () => {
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
    await setMockLLMDelay(request, 0).catch(() => {});
    if (conversationId) {
      await deleteConversation(request, conversationId).catch(() => {});
    }
    await resetMockLLM(request).catch(() => {});
    rmSync(BASE_DIR, { recursive: true, force: true });
  });

  test("the studio says it waits on the model, Pause says Pausing, and the run recovers", async ({
    page,
    request,
  }) => {
    test.setTimeout(16 * 60_000);
    await ensureMockLLMProfileViaAPI(request);
    await registerTrajectory(request, "neome-before-hang", [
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
      call("set_plan", { steps: PLAN, current_step_id: "migrate" }),
      { text: "The plan is ready. Click Start migration and I will begin?" },
      { text: "Noted. Waiting for you to click Start migration?" },
      { text: "Noted. Waiting for you to click Start migration?" },
      { text: "Noted. Waiting for you to click Start migration?" },
    ]);
    await activateTrajectory(request, "neome-before-hang");

    await seedLocalStorage(page);
    await routeSessionApiKey(page);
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
    const plan = page.getByTestId("neome-plan");
    await expect(plan.getByText("Port server.js")).toBeVisible({
      timeout: 120_000,
    });
    await waitForAgentIdle(request, () => conversationId);

    // The provider hangs: no model call answers for 15 minutes.
    await registerTrajectory(request, "neome-after-hang", [
      call("update_progress", {
        step_id: "migrate",
        status: "done",
        stats: { files_total: 1, files_done: 1 },
      }),
      { text: "Ported server.js. Next I will set up the parity replay?" },
      { text: "Ported server.js. Next I will set up the parity replay?" },
    ]);
    await activateTrajectory(request, "neome-after-hang");
    await setMockLLMDelay(request, 900);
    await page.getByTestId("neome-start-migration").click();

    const quiet = page.getByTestId("neome-quiet-notice");
    await expect(quiet).toBeHidden();
    await expect(quiet).toBeVisible({ timeout: 6 * 60_000 });
    await expect(quiet).toHaveAttribute("data-waiting-on", "model");

    // Pause cannot end the open call: the card says so instead of Resume.
    await page.getByTestId("neome-pause").click();
    await expect(page.getByTestId("neome-pausing-notice")).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByTestId("neome-resume")).toBeHidden();

    // The provider is back; the agent server retries the timed-out call.
    await setMockLLMDelay(request, 0);
    const resume = page.getByTestId("neome-resume");
    await expect(resume).toBeVisible({ timeout: 6 * 60_000 });
    await expect(page.getByTestId("neome-pausing-notice")).toBeHidden();
    await resume.click();
    await expect(
      plan
        .locator("li", { hasText: "Port server.js" })
        .locator(".line-through"),
    ).toBeVisible({ timeout: 3 * 60_000 });
    await expect(quiet).toBeHidden();
  });
});
