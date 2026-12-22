/**
 * Mock-LLM E2E: a Neo ME run of a stateless web app, all the way to complete.
 *
 * Until 2026-12-22 no test took Neo ME past the migrate step, and a web app
 * that keeps no data could never get there: the REA browser lane marked its
 * report "not on fresh data" whenever apps.json had no fixture, and verify
 * refused it (rea_not_fresh_data) on every try.
 *
 * Flow (scripted model, real agent-server, real replay harness; REA is a
 * stand-in CLI named in apps.json so the test needs no Chrome):
 *   1. pick a tiny local folder; the agent describes, records discovery and
 *      sets a plan with migrate / verify / report steps
 *   2. the user clicks Start migration; the agent ports the app
 *   3. the agent runs the parity harness (HTTP replay + REA lane)
 *   4. verify is accepted on the harness's own numbers, a checkpoint is taken,
 *      complete is accepted and the report is shown, also after a reload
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

const BASE_DIR = join(realpathSync(tmpdir()), "e2e-neome-complete");
const TEST_DIR = join(BASE_DIR, "hello-site");
const TOOL = "modernization_control";

function call(command: string, payload: Record<string, unknown> = {}) {
  return {
    tool_call: {
      name: TOOL,
      arguments: { command, payload, rationale: "scripted e2e step" },
    },
  };
}

function terminal(command: string) {
  return { tool_call: { name: "terminal", arguments: { command } } };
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

// Same behaviour in both apps: a page and a 404.
const SERVER = `const http = require("http");
http.createServer((q, s) => {
  s.setHeader("content-type", "text/html");
  if (q.url === "/") return s.end("<h1>hello</h1>");
  s.statusCode = 404;
  s.end("<p>not found</p>");
}).listen(Number(process.env.PORT), "127.0.0.1");
`;

// A stand-in for the REA CLI (same contract as the unit test's): captures
// the page's HTML and compares two captures by it.
const FAKE_REA = `import { readFileSync } from "node:fs";
const [cmd, a, b] = process.argv.slice(2);
if (cmd === "capture-browser-scenario") {
  const input = JSON.parse(readFileSync(a, "utf8"));
  const html = await (await fetch(input.start_url.url)).text();
  console.log(JSON.stringify({ evidence_id: "ev_" + Date.now(),
    normalized_result: { completeness: { status: "complete" }, dom: html, events: { items: [] } } }));
} else if (cmd === "compare-web-captures") {
  const x = JSON.parse(readFileSync(a, "utf8")), y = JSON.parse(readFileSync(b, "utf8"));
  const same = x.dom === y.dom;
  console.log(JSON.stringify({ evidence_id: "ev_cmp", normalized_result: {
    overall_status: same ? "unchanged" : "changed", alignment: { status: "aligned", failures: [] },
    steps: [{ step_id: "home", artifact_diffs: [] }] } }));
}
`;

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

test.describe("Neo ME run of a stateless web app", () => {
  let conversationId: string | null = null;

  test.beforeAll(() => {
    rmSync(BASE_DIR, { recursive: true, force: true });
    mkdirSync(join(TEST_DIR, "new"), { recursive: true });
    mkdirSync(join(TEST_DIR, "parity/scenarios"), { recursive: true });
    mkdirSync(join(TEST_DIR, "parity/browser"), { recursive: true });
    writeFileSync(join(TEST_DIR, "server.js"), SERVER);
    writeFileSync(join(TEST_DIR, "fake-rea.mjs"), FAKE_REA);
    // The ported app (what the scripted migrate step "wrote").
    writeFileSync(join(TEST_DIR, "new/server.js"), SERVER);
    writeFileSync(
      join(TEST_DIR, "parity/apps.json"),
      JSON.stringify({
        rea: {
          executable_path: "/usr/bin/true",
          command: `node ${join(TEST_DIR, "fake-rea.mjs")}`,
        },
        legacy: {
          cwd: ".",
          start: "node server.js",
          url: "http://127.0.0.1:5941",
        },
        target: {
          cwd: "new",
          start: "node server.js",
          url: "http://127.0.0.1:5942",
        },
      }),
    );
    writeFileSync(
      join(TEST_DIR, "parity/scenarios/pages.json"),
      JSON.stringify({
        name: "home and a missing page",
        steps: [
          { name: "home", path: "/" },
          { name: "missing", path: "/nope" },
        ],
      }),
    );
    writeFileSync(
      join(TEST_DIR, "parity/browser/home.json"),
      JSON.stringify({
        name: "home",
        start_url: { url: "{{BASE}}/" },
        actions: [
          {
            step_id: "home",
            action: "goto",
            destination: { url: "{{BASE}}/" },
            wait_until: "load",
          },
        ],
      }),
    );
  });

  test.afterAll(async ({ request }) => {
    if (conversationId) {
      await deleteConversation(request, conversationId).catch(() => {});
    }
    await resetMockLLM(request).catch(() => {});
    rmSync(BASE_DIR, { recursive: true, force: true });
  });

  test("goes from intake through verify to complete", async ({
    page,
    request,
  }) => {
    test.setTimeout(8 * 60_000);
    await ensureMockLLMProfileViaAPI(request);
    await registerTrajectory(request, "neome-plan", [
      call("describe"),
      call("describe"),
      call("record_discovery", {
        components: [
          {
            name: "Hello site",
            kind: "web",
            language: "JavaScript",
            framework: "Node.js",
            evidence: ["server.js"],
          },
        ],
      }),
      call("set_plan", { steps: PLAN, current_step_id: "migrate" }),
      { text: "The plan is ready. Click Start migration and I will begin?" },
      // Receipts that land after the agent stopped wake it once more.
      { text: "Noted. Waiting for you to click Start migration?" },
      { text: "Noted. Waiting for you to click Start migration?" },
      { text: "Noted. Waiting for you to click Start migration?" },
    ]);
    await activateTrajectory(request, "neome-plan");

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
    await expect(plan.getByText("Replay parity")).toBeVisible({
      timeout: 120_000,
    });
    // Let the agent read every receipt and stop before the next script.
    await waitForAgentIdle(request, () => conversationId);

    const harness = `cd ${TEST_DIR} && node .neome/replay.mjs --apps parity/apps.json parity/scenarios && node .neome/replay.mjs --rea --apps parity/apps.json parity/browser`;
    const done = (id: string, extra: Record<string, unknown> = {}) =>
      call("update_progress", { step_id: id, status: "done", ...extra });
    await registerTrajectory(request, "neome-to-complete", [
      call("update_progress", { step_id: "migrate", status: "active" }),
      done("migrate", { stats: { files_total: 1, files_done: 1 } }),
      call("update_progress", { step_id: "verify", status: "active" }),
      terminal(harness),
      done("verify", {
        stats: { tests_total: 2, tests_passing: 2, no_persistent_data: true },
      }),
      call("checkpoint", { label: "parity proven", step_id: "verify" }),
      done("report"),
      call("complete", {
        summary: "Ported the hello site; parity proven by the harness.",
      }),
      { text: "The migration is complete." },
      // Receipts the studio posts after catching up wake the agent again.
      { text: "Nothing else to do." },
      { text: "Nothing else to do." },
      { text: "Nothing else to do." },
      { text: "Nothing else to do." },
      { text: "Nothing else to do." },
    ]);
    await activateTrajectory(request, "neome-to-complete");
    await page.getByTestId("neome-start-migration").click();

    // Reload in the middle of the run: calls that land while the page is
    // away are applied from the history when it comes back (BF-399).
    await expect(
      plan
        .locator("li", { hasText: "Port server.js" })
        .locator(".line-through"),
    ).toBeVisible({ timeout: 120_000 });
    await page.reload({ waitUntil: "domcontentloaded" });
    const report = page.getByTestId("neome-report");
    await expect(report).toBeVisible({ timeout: 180_000 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(report).toBeVisible({ timeout: 60_000 });
    await expect(report).toContainText("parity proven by the harness");
    await expect(
      plan.locator("li", { hasText: "Replay parity" }).locator(".line-through"),
    ).toBeVisible();
    // Nothing left that offers to restart or says it is stuck.
    await expect(page.getByTestId("neome-continue")).toBeHidden();
    await expect(page.getByTestId("neome-stuck-notice")).toBeHidden();
  });
});
