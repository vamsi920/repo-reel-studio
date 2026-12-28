/**
 * Mock-LLM E2E: interruptions around a Neo Test run (attack round of
 * 2026-12-27): a reload the moment the run starts, a second tab opened while
 * it runs, and a double click on Run all. Every run must be answered once,
 * never with a false "install_failed", and never twice.
 *
 * Until 2026-12-27 no end-to-end test took the Test studio through a real
 * harness run: every studio test scripted the harness away.
 *
 * Flow (scripted model, real agent-server, real harness on a real folder):
 *   1. pick a tiny local folder; the agent describes, records the stack and
 *      sets a plan (a node:test unit suite and an npm-audit-shaped security
 *      suite), then calls run
 *   2. the page is reloaded while the unit suite is still running; the run
 *      is picked up again and answered exactly once
 *   3. the agent proves the unit tests with mutants and completes; the
 *      report is shown, also after another reload
 */

import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  test,
  expect,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { waitForAgentIdle } from "../modernize/neome-e2e-helpers";
import {
  activateTrajectory,
  BACKEND_URL,
  deleteConversation,
  dismissAnalyticsModal,
  ensureMockLLMProfileViaAPI,
  registerTrajectory,
  resetMockLLM,
  routeSessionApiKey,
  seedLocalStorage,
  SESSION_API_KEY,
} from "../utils/mock-llm-helpers";
import {
  getFolderBrowserPathSegments,
  getFolderBrowserRootPath,
} from "../utils/folder-workspace-paths";

const BASE_DIR = join(realpathSync(tmpdir()), "e2e-neotest-chaos");
const TOOL = "test_control";
const PREFIX = "[neotest result] ";

function call(command: string, payload: Record<string, unknown> = {}) {
  return {
    tool_call: {
      name: TOOL,
      arguments: { command, payload, rationale: "scripted e2e step" },
    },
  };
}

const MATH = `function add(a, b) {
  return a + b;
}
function isPositive(n) {
  return n > 0;
}
module.exports = { add, isPositive };
`;

const TESTS = `const test = require("node:test");
const assert = require("node:assert");
const { add, isPositive } = require("./math");
test("add adds", () => {
  assert.strictEqual(add(2, 3), 5);
  assert.strictEqual(add(-2, 3), 1);
});
test("isPositive", () => {
  assert.strictEqual(isPositive(1), true);
  assert.strictEqual(isPositive(0), false);
  assert.strictEqual(isPositive(-1), false);
});
`;

// Slow enough on the first run to reload the page in the middle of it.
const UNIT_COMMAND =
  "if [ ! -f .neotest/slow-done ]; then sleep 12; touch .neotest/slow-done; fi; node --test --test-reporter=junit --test-reporter-destination=.neotest/results/unit.xml math.test.js";
const AUDIT = JSON.stringify({
  auditReportVersion: 2,
  vulnerabilities: {},
  metadata: {
    vulnerabilities: {
      info: 0,
      low: 0,
      moderate: 0,
      high: 0,
      critical: 0,
      total: 0,
    },
  },
});

const PLAN = [
  {
    id: "unit",
    kind: "unit",
    name: "Unit tests",
    command: UNIT_COMMAND,
    results: [{ path: ".neotest/results/unit.xml", format: "junit" }],
    targets: ["math.js"],
  },
  {
    id: "security",
    kind: "security",
    name: "Dependency audit",
    command: `mkdir -p .neotest/results && echo '${AUDIT}' > .neotest/results/audit.json`,
    results: [{ path: ".neotest/results/audit.json", format: "npm_audit" }],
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

/** Studio receipts in the conversation, oldest first. */
async function receipts(
  request: APIRequestContext,
  conversationId: string,
): Promise<Record<string, unknown>[]> {
  const res = await request.get(
    `${BACKEND_URL}/api/conversations/${conversationId}/events/search?limit=100`,
    { headers: { "X-Session-API-Key": SESSION_API_KEY } },
  );
  const body = res.ok() ? await res.json() : { items: [] };
  const out: Record<string, unknown>[] = [];
  for (const event of body.items ?? []) {
    if (event?.source !== "user") continue;
    const text = (event?.llm_message?.content ?? [])
      .map((c: { text?: string }) => c?.text ?? "")
      .join("");
    if (!text.startsWith(PREFIX)) continue;
    try {
      out.push(JSON.parse(text.slice(PREFIX.length)));
    } catch {
      // not a receipt
    }
  }
  return out;
}

test.describe.configure({ mode: "serial" });

test.skip(
  Boolean(process.env.MOCK_LLM_SKILL_REPOS_CONTAINER_DIR),
  "needs a host folder the agent-server can read",
);

const PAD = Array.from({ length: 8 }, () => ({ text: "Noted." }));

async function startProject(
  page: Page,
  request: APIRequestContext,
  name: string,
  turns: unknown[],
  ids: string[],
) {
  const dir = join(BASE_DIR, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "math.js"), MATH);
  writeFileSync(join(dir, "math.test.js"), TESTS);
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name, version: "1.0.0", private: true }),
  );
  await ensureMockLLMProfileViaAPI(request);
  await registerTrajectory(request, name, turns as never);
  await activateTrajectory(request, name);
  await seedLocalStorage(page);
  await routeSessionApiKey(page);
  page.on("response", async (res) => {
    if (
      res.request().method() === "POST" &&
      /\/api\/conversations$/.test(new URL(res.url()).pathname) &&
      res.ok()
    ) {
      const body = await res.json().catch(() => null);
      if (body?.id) ids.push(String(body.id));
    }
  });
  await page.goto("/testing", { waitUntil: "domcontentloaded" });
  await dismissAnalyticsModal(page);
  await page.getByTestId("testing-pick-folder").click();
  await openFolder(page, dir);
}

const runReceipts = (all: Record<string, unknown>[]) =>
  all.filter(
    (r) =>
      "report_md" in r ||
      [
        "studio_was_away",
        "install_failed",
        "start_failed",
        "already_running",
      ].includes(String(r.reason)),
  );

test.describe("Neo Test run interruptions", () => {
  const ids: string[] = [];

  test.beforeAll(() => {
    rmSync(BASE_DIR, { recursive: true, force: true });
  });

  test.afterAll(async ({ request }) => {
    for (const id of ids) await deleteConversation(request, id).catch(() => {});
    await resetMockLLM(request).catch(() => {});
    rmSync(BASE_DIR, { recursive: true, force: true });
  });

  test("a reload the moment the run starts is never reported as a broken workspace", async ({
    page,
    request,
  }) => {
    test.setTimeout(4 * 60_000);
    await startProject(
      page,
      request,
      "early-reload",
      [
        call("describe"),
        call("record_stack", {
          languages: ["JavaScript"],
          runners: ["node:test"],
          evidence: ["package.json"],
        }),
        call("set_plan", { suites: PLAN }),
        call("run"),
        { text: "Waiting for the run." },
        ...PAD,
      ],
      ids,
    );
    await expect(page.getByTestId("testing-stop-run"))
      .toBeVisible({ timeout: 120_000 })
      .catch(async (error) => {
        const all = await receipts(request, ids.at(-1)!);
        console.log(
          "RECEIPTS",
          JSON.stringify(all.map((r) => [r.action_id, r.status, r.reason])),
        );
        throw error;
      });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("testing-studio")).toBeVisible({
      timeout: 60_000,
    });
    const id = ids.at(-1)!;
    await expect
      .poll(async () => runReceipts(await receipts(request, id)).length, {
        timeout: 120_000,
      })
      .toBeGreaterThanOrEqual(1);
    await waitForAgentIdle(request, () => id);
    const got = runReceipts(await receipts(request, id));
    expect(got, JSON.stringify(got)).toHaveLength(1);
    expect(["install_failed", "start_failed"]).not.toContain(got[0].reason);
  });

  test("a second tab opened while the run works does not answer it again", async ({
    page,
    request,
    context,
  }) => {
    test.setTimeout(4 * 60_000);
    await startProject(
      page,
      request,
      "two-tabs",
      [
        call("describe"),
        call("record_stack", {
          languages: ["JavaScript"],
          runners: ["node:test"],
          evidence: ["package.json"],
        }),
        call("set_plan", { suites: PLAN }),
        call("run"),
        { text: "Waiting for the run." },
        ...PAD,
      ],
      ids,
    );
    await expect(page.getByTestId("testing-live-log"))
      .toContainText("Run run-", { timeout: 120_000 })
      .catch(async (error) => {
        const all = await receipts(request, ids.at(-1)!);
        console.log(
          "RECEIPTS",
          JSON.stringify(all.map((r) => [r.action_id, r.status, r.reason])),
        );
        throw error;
      });
    const second = await context.newPage();
    await routeSessionApiKey(second);
    await second.goto(page.url(), { waitUntil: "domcontentloaded" });
    await expect(second.getByTestId("testing-results")).toBeVisible({
      timeout: 120_000,
    });
    await expect(page.getByTestId("testing-results")).toBeVisible({
      timeout: 60_000,
    });
    const id = ids.at(-1)!;
    await waitForAgentIdle(request, () => id);
    await page.waitForTimeout(5_000);
    const got = runReceipts(await receipts(request, id));
    expect(got, JSON.stringify(got)).toHaveLength(1);
    expect(got[0]).toHaveProperty("report_md");
    // Neither tab may keep showing the finished run as running.
    for (const tab of [page, second]) {
      await expect(tab.getByTestId("testing-stop-run")).toBeHidden({
        timeout: 15_000,
      });
    }
    await second.close();
  });

  test("a double click on Run all starts one run", async ({
    page,
    request,
  }) => {
    test.setTimeout(4 * 60_000);
    await startProject(
      page,
      request,
      "double-run",
      [
        call("describe"),
        call("record_stack", {
          languages: ["JavaScript"],
          runners: ["node:test"],
          evidence: ["package.json"],
        }),
        call("set_plan", { suites: PLAN }),
        { text: "The plan is ready; press Run all when you like." },
        ...PAD,
      ],
      ids,
    );
    const runAll = page.getByTestId("testing-run-all");
    await expect(runAll).toBeEnabled({ timeout: 120_000 });
    const id = ids.at(-1)!;
    await waitForAgentIdle(request, () => id);
    await runAll.dblclick();
    await expect(page.getByTestId("testing-results")).toBeVisible({
      timeout: 120_000,
    });
    await page.waitForTimeout(3_000);
    const runs = await page.evaluate(() => {
      const raw = JSON.parse(
        localStorage.getItem("openhands-test-studio") ?? "{}",
      );
      const projects = Object.values(raw?.state?.projects ?? {}) as Array<{
        name: string;
        runs: unknown[];
      }>;
      return projects.find((p) => p.name === "double-run")?.runs.length ?? -1;
    });
    expect(runs).toBe(1);
  });
});
