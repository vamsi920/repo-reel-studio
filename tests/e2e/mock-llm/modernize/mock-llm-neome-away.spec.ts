/**
 * Mock-LLM E2E (local only, ~15 min): Neo ME while the user is away for more
 * than ten minutes (BF-560).
 *
 * The page stops listening (tab closed, laptop asleep, a background tab the
 * browser froze) and the agent keeps working on the server: its studio calls
 * (progress, a new question) reach nobody. Studio catch-ups used to drop any
 * unanswered call older than ten minutes, so the user came back to a plan
 * that never moved and no question, while the agent waited for an answer.
 *
 * Flow (all scripted, no real model):
 *   1. a tiny folder project asks one question; answered; the plan arrives
 *   2. Start migration, then the user leaves the page at once
 *   3. meanwhile the agent marks the step done and asks a second question
 *   4. eleven minutes later the user opens the project again: the step shows
 *      done, the second question is shown, every call got exactly one
 *      receipt, the agent was not started by them, and answering reaches it
 *
 * Between the progress calls and the question the agent runs
 * NEOME_AWAY_WORK_STEPS terminal commands (default 30, about 60 events), so
 * the calls lie outside the newest 50 events a page load fetches and no
 * receipt is among them (BF-570).
 *
 * NEOME_AWAY_MS sets how long the user stays away (default 11 min; with
 * NEOME_AWAY_MS=60000 it checks only the 50-event window, in ~6 min).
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
  setMockLLMDelay,
} from "../utils/mock-llm-helpers";
import {
  getFolderBrowserPathSegments,
  getFolderBrowserRootPath,
} from "../utils/folder-workspace-paths";

const BASE_DIR = join(realpathSync(tmpdir()), "e2e-neome-away");
const TEST_DIR = join(BASE_DIR, "legacy-shop");
const AWAY_MS = Number(process.env.NEOME_AWAY_MS ?? 11 * 60_000);
const WORK_STEPS = Number(process.env.NEOME_AWAY_WORK_STEPS ?? 30);
const TOOL = "modernization_control";
const RESULT_PREFIX = "[neome result]";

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

type Ev = {
  id?: string;
  kind?: string;
  source?: string;
  tool_call_id?: string;
  action?: { command?: string };
  llm_message?: { content?: Array<{ text?: string }> };
};

test.describe.configure({ mode: "serial" });

test.skip(
  Boolean(process.env.MOCK_LLM_SKILL_REPOS_CONTAINER_DIR) ||
    !process.env.NEOME_E2E_SLOW,
  "slow (the user is away for eleven minutes); set NEOME_E2E_SLOW=1",
);

test.describe("Neo ME while the user is away", () => {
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

  test("calls made while away are applied once when the project is opened again", async ({
    page,
    request,
  }) => {
    test.setTimeout(AWAY_MS + 12 * 60_000);
    await ensureMockLLMProfileViaAPI(request);
    await registerTrajectory(request, "away-1", [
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
      // Spare replies: the server's conversation-title request and each
      // receipt take one turn.
      { text: "Waiting?" },
      { text: "Waiting?" },
      { text: "Waiting?" },
      { text: "Waiting?" },
    ]);
    await activateTrajectory(request, "away-1");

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

    await registerTrajectory(request, "away-2", [
      call("set_plan", { steps: PLAN, current_step_id: "migrate" }),
      { text: "The plan is ready. Click Start migration and I will begin?" },
      { text: "Waiting for Start migration?" },
      { text: "Waiting for Start migration?" },
    ]);
    await activateTrajectory(request, "away-2");
    await page.getByTestId("neome-option-target-ts").click();
    await page.getByTestId("neome-confirm-target").click();
    const plan = page.getByTestId("neome-plan");
    await expect(plan.getByText("Port server.js")).toBeVisible({
      timeout: 180_000,
    });
    await waitForAgentIdle(request, () => conversationId);

    // Everything the agent does from here happens while the user is away.
    await registerTrajectory(request, "away-3", [
      call("update_progress", { step_id: "migrate", status: "active" }),
      call("update_progress", {
        step_id: "migrate",
        status: "done",
        stats: { files_total: 1, files_done: 1 },
      }),
      // A real run keeps working: far more than the 50 events a page load
      // fetches lie between the progress calls and the question (BF-570).
      ...Array.from({ length: WORK_STEPS }, (_, n) => ({
        tool_call: {
          name: "terminal",
          arguments: { command: `echo work-${n}` },
        },
      })),
      call("ask_choice", {
        question_id: "style",
        title: "Keep callbacks or move to async/await?",
        kind: "single",
        options: [
          { id: "async", label: "async/await" },
          { id: "callbacks", label: "Keep callbacks" },
        ],
      }),
      { text: "Which style should the port use?" },
      { text: "Waiting?" },
      { text: "Waiting?" },
      { text: "Waiting?" },
    ]);
    await activateTrajectory(request, "away-3");
    const sent = page.waitForResponse(
      (res) =>
        res.request().method() === "POST" &&
        /\/events$/.test(new URL(res.url()).pathname),
      { timeout: 30_000 },
    );
    // Each model reply waits a second, so every call lands after the page
    // has gone.
    await setMockLLMDelay(request, 1);
    await page.getByTestId("neome-start-migration").click();
    await sent;
    const studioUrl = page.url();
    await page.goto("about:blank");
    const leftAt = Date.now();
    const before = (await getMockLLMRequests(request)).length;
    // The agent works through its calls and goes idle, nobody answering.
    await waitForAgentIdle(request, () => conversationId);
    const whileAway = (await getMockLLMRequests(request)).length - before;
    await setMockLLMDelay(request, 0);
    const left = AWAY_MS - (Date.now() - leftAt);
    if (left > 0) await new Promise((r) => setTimeout(r, left));
    const callsAtReturn = (await getMockLLMRequests(request)).length;
    // about:blank refuses the seeded localStorage script: not the app's error.
    errors.length = 0;
    await page.goto(studioUrl, { waitUntil: "domcontentloaded" });
    console.log(
      `[neome-away] model calls while away: ${whileAway}; away for ${Math.round((Date.now() - leftAt) / 1000)} s`,
    );

    // Back: the step is done and the question asked while away shows.
    const done = plan
      .locator("li", { hasText: "Port server.js" })
      .locator(".line-through");
    await expect(done).toBeVisible({ timeout: 90_000 });
    await expect(page.getByTestId("neome-option-style-async")).toBeVisible({
      timeout: 30_000,
    });

    // Every studio call got exactly one receipt (none lost, none doubled).
    // The whole history: the work while away is far more than one page.
    const read = async () => {
      const all: Ev[] = [];
      let pageId: string | null = null;
      do {
        const query = `limit=100${pageId ? `&page_id=${pageId}` : ""}`;
        const page = (await (
          await request.get(
            `${BACKEND_URL}/api/conversations/${conversationId}/events/search?${query}`,
            { headers: { "X-Session-API-Key": SESSION_API_KEY } },
          )
        ).json()) as { items: Ev[]; next_page_id?: string | null };
        all.push(...page.items);
        pageId = page.next_page_id ?? null;
      } while (pageId && all.length < 2_000);
      return all;
    };
    // Receipts carry the call's own ids (step_id, question_id).
    const receiptsFor = (items: Ev[], marker: string) =>
      items.filter(
        (e) =>
          e.source === "user" &&
          (e.llm_message?.content ?? []).some(
            (c) =>
              (c.text ?? "").startsWith(RESULT_PREFIX) &&
              (c.text ?? "").includes(marker),
          ),
      ).length;
    await expect
      .poll(async () => receiptsFor(await read(), '"step_id":"migrate"'), {
        timeout: 30_000,
      })
      .toBe(2);
    // ask_choice answers pending_user; its real answer comes from the card.
    await page.waitForTimeout(5_000);
    const items = await read();
    expect(receiptsFor(items, '"step_id":"migrate"')).toBe(2);
    // One pending_user receipt for the question, none doubled.
    expect(receiptsFor(items, '"question_id":"style"')).toBe(1);
    // Calls older than ten minutes are recorded without starting the agent:
    // opening an old project never spends. Younger ones are answered
    // normally, as for a reload (BF-399).
    if (AWAY_MS > 10 * 60_000)
      expect((await getMockLLMRequests(request)).length).toBe(callsAtReturn);

    // Answering the card asked while away reaches the agent.
    await registerTrajectory(request, "away-4", [
      { text: "Porting with async/await." },
      { text: "Porting with async/await." },
    ]);
    await activateTrajectory(request, "away-4");
    const callsBefore = (await getMockLLMRequests(request)).length;
    await page.getByTestId("neome-option-style-async").click();
    await page.getByTestId("neome-confirm-style").click();
    await expect
      .poll(async () => (await getMockLLMRequests(request)).length, {
        timeout: 60_000,
      })
      .toBeGreaterThan(callsBefore);
    const last = JSON.stringify((await getMockLLMRequests(request)).at(-1));
    expect(last).toContain("async");

    await expect(page.getByTestId("module-error")).toBeHidden();
    expect(errors).toEqual([]);
  });
});
