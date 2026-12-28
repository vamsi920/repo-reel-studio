/**
 * Mock-LLM E2E: a Neo Test run of a tiny Node project, all the way to
 * complete, with the page reloaded while the harness is running.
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

const BASE_DIR = join(realpathSync(tmpdir()), "e2e-neotest-complete");
const TEST_DIR = join(BASE_DIR, "tiny-math");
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

// The Docker variant's agent-server cannot see this host folder.
test.skip(
  Boolean(process.env.MOCK_LLM_SKILL_REPOS_CONTAINER_DIR),
  "needs a host folder the agent-server can read",
);

test.describe("Neo Test run of a tiny Node project", () => {
  let conversationId: string | null = null;

  test.beforeAll(() => {
    rmSync(BASE_DIR, { recursive: true, force: true });
    mkdirSync(TEST_DIR, { recursive: true });
    writeFileSync(join(TEST_DIR, "math.js"), MATH);
    writeFileSync(join(TEST_DIR, "math.test.js"), TESTS);
    writeFileSync(
      join(TEST_DIR, "package.json"),
      JSON.stringify({ name: "tiny-math", version: "1.0.0", private: true }),
    );
  });

  test.afterAll(async ({ request }) => {
    if (conversationId) {
      await deleteConversation(request, conversationId).catch(() => {});
    }
    await resetMockLLM(request).catch(() => {});
    rmSync(BASE_DIR, { recursive: true, force: true });
  });

  test("goes from intake through a reloaded run and a proof to complete", async ({
    page,
    request,
  }) => {
    test.setTimeout(10 * 60_000);
    await ensureMockLLMProfileViaAPI(request);
    await registerTrajectory(request, "neotest-run", [
      call("describe"),
      call("record_stack", {
        languages: ["JavaScript"],
        runners: ["node:test"],
        evidence: ["package.json", "math.test.js"],
      }),
      call("set_plan", { suites: PLAN }),
      call("run"),
      { text: "The run has started; I will wait for its receipt." },
      // Receipts that land after the agent stopped wake it once more each.
      { text: "Noted." },
      { text: "Noted." },
      { text: "Noted." },
      { text: "Noted." },
      { text: "Noted." },
      { text: "Noted." },
      { text: "Noted." },
    ]);
    await activateTrajectory(request, "neotest-run");

    await seedLocalStorage(page);
    await routeSessionApiKey(page);
    page.on("response", (res) => {
      if (res.status() >= 400)
        console.log("HTTP", res.status(), res.request().method(), res.url());
    });
    page.on("requestfailed", (req) =>
      console.log("REQFAIL", req.method(), req.url(), req.failure()?.errorText),
    );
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

    await page.goto("/testing", { waitUntil: "domcontentloaded" });
    await dismissAnalyticsModal(page);
    await page.getByTestId("testing-pick-folder").click();
    await openFolder(page, TEST_DIR);

    const planCard = page.getByTestId("testing-plan");
    await expect(planCard.getByText("Dependency audit"))
      .toBeVisible({ timeout: 120_000 })
      .catch(async (error) => {
        console.log(
          "RECEIPTS",
          JSON.stringify(await receipts(request, conversationId!)),
        );
        throw error;
      });
    // The harness is going: reload while the unit suite still sleeps.
    await expect(page.getByTestId("testing-live-log")).toContainText(
      "Run run-",
      {
        timeout: 60_000,
      },
    );
    await page.waitForTimeout(3_000);
    await expect(page.getByTestId("testing-stop-run")).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });

    const results = page.getByTestId("testing-results");
    await expect(results)
      .toBeVisible({ timeout: 180_000 })
      .catch(async (error) => {
        console.log(
          "RECEIPTS",
          JSON.stringify(await receipts(request, conversationId!)),
        );
        console.log(
          "STORE",
          await page.evaluate(() => {
            const raw = JSON.parse(
              localStorage.getItem("openhands-test-studio") ?? "{}",
            );
            const projects = Object.values(raw?.state?.projects ?? {}) as Array<
              Record<string, unknown>
            >;
            return JSON.stringify(
              projects.map((p) => ({
                status: p.status,
                runs: p.runs,
                log: p.log,
              })),
            );
          }),
        );
        throw error;
      });
    await expect(page.getByTestId("testing-stop-run")).toBeHidden({
      timeout: 60_000,
    });
    await waitForAgentIdle(request, () => conversationId);

    // The run call was answered once, with the measured numbers.
    const afterRun = await receipts(request, conversationId!);
    const runReceipts = afterRun.filter(
      (r) => "report_md" in r || r.reason === "studio_was_away",
    );
    expect(
      afterRun.filter((r) => r.reason === "studio_was_away"),
      JSON.stringify(afterRun),
    ).toHaveLength(0);
    expect(runReceipts.length, JSON.stringify(afterRun)).toBe(1);

    const say = async (text: string) => {
      const input = page.getByTestId("chat-input");
      await input.click();
      await input.fill(text);
      await page.keyboard.press("Enter");
    };
    await registerTrajectory(request, "neotest-prove", [
      call("prove", { file: "math.js", suite_id: "unit", max_mutants: 3 }),
      { text: "Proving the tests; I will wait for the receipt." },
      ...Array.from({ length: 6 }, () => ({ text: "Noted." })),
    ]);
    await activateTrajectory(request, "neotest-prove");
    await say("Prove the unit tests.");
    await expect(page.getByTestId("testing-mutation")).toBeVisible({
      timeout: 180_000,
    });
    await waitForAgentIdle(request, () => conversationId);

    await registerTrajectory(request, "neotest-complete", [
      call("complete", {
        summary: "Two suites green; the unit tests killed the mutants.",
      }),
      { text: "Done." },
      ...Array.from({ length: 6 }, () => ({ text: "Nothing else to do." })),
    ]);
    await activateTrajectory(request, "neotest-complete");
    await say("Complete the report.");
    const report = page.getByTestId("testing-report");
    await expect(report).toBeVisible({ timeout: 120_000 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(report).toBeVisible({ timeout: 60_000 });
    await expect(report).toContainText("killed the mutants");
  });
});
