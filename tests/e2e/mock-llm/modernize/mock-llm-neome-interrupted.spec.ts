/**
 * Mock-LLM E2E: a Neo ME run that is interrupted in the middle.
 *
 * The owner's real Neo ME run (2026-12-21) stopped half way through a
 * migration while the hosted server and its model calls failed for a couple
 * of minutes. When the model provider errors out, the agent-server marks the
 * conversation ERROR and stops; the studio used to keep showing a running
 * migration with only a Pause button, so nothing a user could click got it
 * going again.
 *
 * Flow (all scripted, no real model):
 *   1. pick a tiny local folder on /modernize; the studio starts a conversation
 *   2. the agent calls describe, record_discovery and set_plan
 *   3. the user clicks Start migration; the model provider now answers 500
 *      to every call (the scripted turns are used up), so the run ends in ERROR
 *   4. the studio says the run stopped and offers Continue
 *   5. the provider is back; Continue sets the run going and the agent
 *      finishes the migrate step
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

const BASE_DIR = join(realpathSync(tmpdir()), "e2e-neome-interrupted");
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

// The Docker variant's agent-server cannot see this host folder.
test.skip(
  Boolean(process.env.MOCK_LLM_SKILL_REPOS_CONTAINER_DIR),
  "needs a host folder the agent-server can read",
);

test.describe("Neo ME run interrupted by a model outage", () => {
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

  test("the studio offers Continue after the run errors, and Continue works", async ({
    page,
    request,
  }) => {
    test.setTimeout(8 * 60_000);
    await ensureMockLLMProfileViaAPI(request);
    // Two describes first: the conversation title request may take one turn.
    await registerTrajectory(request, "neome-before-outage", [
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
      // Receipts that land after the agent stopped (the studio catching up
      // on calls made before its socket opened) wake it once more.
      { text: "Noted. Waiting for you to click Start migration?" },
      { text: "Noted. Waiting for you to click Start migration?" },
      { text: "Noted. Waiting for you to click Start migration?" },
    ]);
    await activateTrajectory(request, "neome-before-outage");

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
    // Let the agent read every receipt and stop before the outage starts.
    await waitForAgentIdle(request, () => conversationId);

    // From here on the provider fails: every model call answers 500.
    await registerTrajectory(request, "neome-outage", [
      { error: "service_unavailable" },
    ]);
    await activateTrajectory(request, "neome-outage");
    await page.getByTestId("neome-start-migration").click();

    // The studio must notice that the run is no longer going and say so.
    const cont = page.getByTestId("neome-continue");
    await expect(cont).toBeVisible({ timeout: 5 * 60_000 });

    // The provider is back.
    await registerTrajectory(request, "neome-after-outage", [
      call("update_progress", { step_id: "migrate", status: "active" }),
      call("update_progress", {
        step_id: "migrate",
        status: "done",
        stats: { files_total: 1, files_done: 1 },
      }),
      { text: "Ported server.js. Next I will set up the parity replay?" },
    ]);
    await activateTrajectory(request, "neome-after-outage");
    // Still offered after a reload: the way out does not depend on the tab
    // that watched the error happen.
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(cont).toBeVisible({ timeout: 60_000 });
    await cont.dblclick();

    await expect(
      plan
        .locator("li", { hasText: "Port server.js" })
        .locator(".line-through"),
    ).toBeVisible({ timeout: 120_000 });
    await expect(cont).toBeHidden();
    // One click's worth of messages, even after a double click.
    const events = await request.get(
      `${BACKEND_URL}/api/conversations/${conversationId}/events/search?limit=100`,
      { headers: { "X-Session-API-Key": SESSION_API_KEY } },
    );
    expect(events.ok()).toBe(true);
    const sent =
      JSON.stringify(await events.json()).split(
        "You stopped before the migration was complete",
      ).length - 1;
    expect(sent).toBe(1);
  });
});
