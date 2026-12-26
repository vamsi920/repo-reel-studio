/**
 * Mock-LLM E2E: a Neo ME step whose proof keeps failing.
 *
 * Break/fix 2026-12-24: when Neo ME refused the agent's "verify done" (its
 * own replay found no parity report), the agent was sent back with guidance,
 * tried again, and was refused again, with no limit and nothing on screen:
 * a run that cannot pass its checks kept spending until a person noticed.
 * After three refusals in a row for the same reason the studio now stops the
 * agent and asks the user with a card.
 *
 * Flow (all scripted, no real model): describe, discovery, plan, verify
 * marked done three times without a replay report; the card appears, the
 * page is reloaded (the card is still waiting), and it can be approved.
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
  getMockLLMRequests,
  registerTrajectory,
  resetMockLLM,
  routeSessionApiKey,
  seedLocalStorage,
} from "../utils/mock-llm-helpers";
import {
  getFolderBrowserPathSegments,
  getFolderBrowserRootPath,
} from "../utils/folder-workspace-paths";

const BASE_DIR = join(realpathSync(tmpdir()), "e2e-neome-proof-stuck");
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

test.describe.configure({ mode: "serial" });

test.describe("Neo ME: a proof that keeps failing", () => {
  let conversationId: string | null = null;
  test.beforeAll(() => {
    rmSync(BASE_DIR, { recursive: true, force: true });
    mkdirSync(TEST_DIR, { recursive: true });
    writeFileSync(
      `${TEST_DIR}/server.js`,
      "require('http').createServer((q, s) => s.end('ok')).listen(3000);\n",
    );
  });

  test("stops after three refusals and asks the user", async ({
    page,
    request,
  }) => {
    test.setTimeout(10 * 60_000);
    const done = call("update_progress", {
      step_id: "verify",
      status: "done",
      stats: { tests_total: 1, tests_passing: 1 },
    });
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
      call("set_plan", { steps: PLAN, current_step_id: "verify" }),
      call("update_progress", { step_id: "verify", status: "active" }),
      done,
      done,
      done,
      { text: "Parity keeps failing; a card asks you what to do." },
      { text: "Waiting?" },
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
    await page.getByTestId("neome-pick-folder").click();
    await openFolder(page, TEST_DIR);
    await expect(page.getByTestId("neome-studio")).toBeVisible({
      timeout: 60_000,
    });

    const card = page.getByTestId(
      "neome-approval-proof-stuck-parity_not_proven",
    );
    await expect(card).toBeVisible({ timeout: 180_000 });
    await expect(card).toHaveAttribute("data-status", "pending");
    // The agent stops: no new model call over three readings in a row.
    let last = -1;
    let steady = 0;
    await expect
      .poll(
        async () => {
          const n = (await getMockLLMRequests(request)).length;
          steady = n === last ? steady + 1 : 0;
          last = n;
          return steady;
        },
        { timeout: 180_000, intervals: [5_000] },
      )
      .toBeGreaterThanOrEqual(3);

    // A reload keeps the card waiting.
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(card).toHaveAttribute("data-status", "pending", {
      timeout: 60_000,
    });

    // Approving wakes the agent: script its replies so it ends cleanly
    // instead of retrying an empty mock model into the next spec.
    await registerTrajectory(request, "proof-after", [
      { text: "Understood, I will try another way." },
      { text: "Understood, I will try another way." },
      { text: "Understood, I will try another way." },
    ]);
    await activateTrajectory(request, "proof-after");
    await page
      .getByTestId("neome-approval-approve-proof-stuck-parity_not_proven")
      .click();
    await expect(card).toHaveAttribute("data-status", "approved");
    // The verify step is still not done: the card did not prove anything.
    await expect(
      page.getByTestId("neome-plan").getByText("Replay parity"),
    ).toBeVisible();
    await waitForAgentIdle(request, () => conversationId);
    expect(errors).toEqual([]);
  });

  test.afterAll(async ({ request }) => {
    if (conversationId)
      await deleteConversation(request, conversationId).catch(() => {});
    await resetMockLLM(request).catch(() => {});
    rmSync(BASE_DIR, { recursive: true, force: true });
  });
});
