/**
 * Mock-LLM E2E (~3 min): the buttons that start or resume a Neo ME run are
 * pressed twice: a double click on Start migration, and Pause then Resume
 * pressed in two tabs at the same instant. Each must send its message once.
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
  getMockLLMRequests,
} from "../utils/mock-llm-helpers";
import {
  getFolderBrowserPathSegments,
  getFolderBrowserRootPath,
} from "../utils/folder-workspace-paths";

const BASE_DIR = join(realpathSync(tmpdir()), "e2e-neome-double");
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
  Boolean(process.env.MOCK_LLM_SKILL_REPOS_CONTAINER_DIR),
  "needs a local folder the agent server can read",
);

async function userTexts(
  request: import("@playwright/test").APIRequestContext,
  id: string,
) {
  const events = await (
    await request.get(
      `${BACKEND_URL}/api/conversations/${id}/events/search?limit=100&sort_order=TIMESTAMP_DESC`,
      { headers: { "X-Session-API-Key": SESSION_API_KEY } },
    )
  ).json();
  return [...(events.items ?? [])]
    .reverse()
    .filter((e: { source?: string }) => e.source === "user")
    .map(
      (e: {
        kind?: string;
        llm_message?: { content?: { text?: string }[] };
      }) =>
        e.llm_message
          ? (e.llm_message.content ?? []).map((c) => c.text ?? "").join(" ")
          : `<${e.kind}>`,
    ) as string[];
}

test.describe("Neo ME buttons pressed twice", () => {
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

  test("double Start and two-tab Resume each send one message", async ({
    page,
    request,
    context,
  }) => {
    test.setTimeout(8 * 60_000);
    await ensureMockLLMProfileViaAPI(request);
    await registerTrajectory(request, "dbl-1", [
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
      { text: "Waiting?" },
      { text: "Waiting?" },
      // Spare replies: the server's title request and receipts that land
      // after the agent went idle each take a turn; when the script runs
      // out the agent retries for minutes and never goes idle.
      { text: "Waiting?" },
      { text: "Waiting?" },
    ]);
    await activateTrajectory(request, "dbl-1");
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
    const plan = page.getByTestId("neome-plan");
    await expect(plan.getByText("Port server.js")).toBeVisible({
      timeout: 120_000,
    });
    await waitForAgentIdle(request, () => conversationId);

    await registerTrajectory(request, "dbl-2", [
      { text: "Starting the port now." },
      { text: "Starting the port now." },
      { text: "Starting the port now." },
      { text: "Resumed." },
      { text: "Resumed." },
      { text: "Resumed." },
      { text: "Resumed." },
      { text: "Resumed." },
      { text: "Resumed." },
      { text: "Resumed." },
    ]);
    await activateTrajectory(request, "dbl-2");
    const before = (await userTexts(request, conversationId!)).length;
    await page.getByTestId("neome-start-migration").dblclick();
    await waitForAgentIdle(request, () => conversationId);
    const afterStart = (await userTexts(request, conversationId!)).slice(
      before,
    );
    console.log(`[double] after Start: ${JSON.stringify(afterStart)}`);

    const tab2 = await context.newPage();
    await tab2.goto(page.url(), { waitUntil: "domcontentloaded" });
    await expect(tab2.getByTestId("neome-pause")).toBeVisible({
      timeout: 60_000,
    });
    const callsBeforePause = (await getMockLLMRequests(request)).length;
    await page.getByTestId("neome-pause").click();
    const resume1 = page.getByTestId("neome-resume");
    const resume2 = tab2.getByTestId("neome-resume");
    await expect(resume1).toBeVisible({ timeout: 60_000 });
    await expect(resume2).toBeVisible({ timeout: 60_000 });
    // Paused means stopped: the paused receipt must not start the agent
    // again (break/fix 2026-12-26: it did, and the run finished under
    // "Paused").
    await page.waitForTimeout(8_000);
    expect((await getMockLLMRequests(request)).length).toBe(callsBeforePause);
    const beforeResume = (await userTexts(request, conversationId!)).length;
    await Promise.all([
      resume1.evaluate((el: HTMLElement) => el.click()),
      resume2.evaluate((el: HTMLElement) => el.click()),
    ]);
    await page.waitForTimeout(3_000);
    await waitForAgentIdle(request, () => conversationId);
    const afterResume = (await userTexts(request, conversationId!)).slice(
      beforeResume,
    );
    console.log(`[double] after Resume: ${JSON.stringify(afterResume)}`);

    const startMessages = afterStart.filter((t) =>
      /Start the migration now/.test(t),
    );
    const resumeMessages = afterResume.filter((t) =>
      /Resume the modernization/.test(t),
    );
    expect(startMessages).toHaveLength(1);
    expect(resumeMessages).toHaveLength(1);

    // A later pause and a Resume from the other tab still act (a new event
    // names the new press).
    await waitForAgentIdle(request, () => conversationId);
    await page.getByTestId("neome-pause").click();
    await expect(resume2).toBeVisible({ timeout: 60_000 });
    const beforeSecond = (await userTexts(request, conversationId!)).length;
    await resume2.click();
    await expect
      .poll(
        async () =>
          (await userTexts(request, conversationId!))
            .slice(beforeSecond)
            .filter((t) => /Resume the modernization/.test(t)).length,
        { timeout: 60_000 },
      )
      .toBe(1);
  });
});
