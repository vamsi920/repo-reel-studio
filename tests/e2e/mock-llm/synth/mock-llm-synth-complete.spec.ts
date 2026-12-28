/**
 * Mock-LLM E2E: a Neo Synth folder project taken to its real end (break-fix
 * run of 2026-12-27; no end-to-end test had ever driven the Synth studio).
 *
 * Flow (scripted model, real agent-server, real workspace):
 *   1. pick a tiny folder holding schema.sql; the agent describes and
 *      imports the schema
 *   2. the agent generates (the studio builds, validates and writes the
 *      dataset), loads it into SQLite with the terminal, reports the real
 *      row count and completes
 *   3. the finished project survives a reload without waking the agent
 *
 * Interruptions: the page is away when the agent calls generate, and the
 * page is reloaded while the dataset is being written.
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
  getMockLLMRequests,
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

const BASE_DIR = join(realpathSync(tmpdir()), "e2e-synth");
const TOOL = "synth_control";
const PREFIX = "[synth result] ";

const SCHEMA = `CREATE TABLE authors (
  id INTEGER PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  email VARCHAR(120) NOT NULL UNIQUE
);
CREATE TABLE books (
  id INTEGER PRIMARY KEY,
  author_id INTEGER NOT NULL REFERENCES authors(id),
  title VARCHAR(200) NOT NULL,
  pages INTEGER CHECK (pages > 0)
);
`;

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

// Loads the newest run into a fresh SQLite file and prints the row count.
const LOAD =
  'D=$(ls -dt synthetic-data/run*/ | head -1) && rm -f /tmp/e2e-synth.db && sqlite3 /tmp/e2e-synth.db < "$D/schema.sqlite.sql" && sqlite3 /tmp/e2e-synth.db < "$D/seed.sqlite.sql" && sqlite3 /tmp/e2e-synth.db "select (select count(*) from authors)+(select count(*) from books)"';

const VERIFY_AND_COMPLETE = [
  terminal(LOAD),
  call("report_verification", {
    run_id: "{{last:run_id}}",
    loaded_into: "sqlite",
    rows_loaded: 10,
  }),
  call("complete", { summary: "Authors and books seeded and loaded." }),
  { text: "Synthetic data is ready." },
];

const PAD = Array.from({ length: 8 }, () => ({ text: "Noted." }));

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

async function storedProject(page: Page, name: string) {
  return page.evaluate((projectName) => {
    const raw = JSON.parse(
      localStorage.getItem("openhands-synth-studio") ?? "{}",
    );
    const projects = Object.values(raw?.state?.projects ?? {}) as Array<{
      name: string;
      status: string;
      runs: Array<{ id: string; verification?: unknown }>;
      report?: unknown;
    }>;
    return projects.find((p) => p.name === projectName) ?? null;
  }, name);
}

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
  writeFileSync(join(dir, "schema.sql"), SCHEMA);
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
  await page.goto("/synth", { waitUntil: "domcontentloaded" });
  await dismissAnalyticsModal(page);
  await page.getByTestId("synth-pick-folder").click();
  await openFolder(page, dir);
  await expect(page.getByTestId("synth-studio")).toBeVisible({
    timeout: 60_000,
  });
}

async function logReceiptsOnFailure(
  request: APIRequestContext,
  id: string | undefined,
  error: unknown,
): Promise<never> {
  if (id) {
    const all = await receipts(request, id);
    console.log(
      "RECEIPTS",
      JSON.stringify(
        all.map((r) => [r.action_id, r.status, r.reason, r.known_runs]),
      ),
    );
    const res = await request.get(
      `${BACKEND_URL}/api/conversations/${id}/events/search?limit=100`,
      { headers: { "X-Session-API-Key": SESSION_API_KEY } },
    );
    const body = res.ok() ? await res.json() : { items: [] };
    console.log(
      "CALLS",
      JSON.stringify(
        (body.items ?? [])
          .filter((e: { kind?: string }) =>
            ["ActionEvent", "MessageEvent"].includes(String(e.kind)),
          )
          .map(
            (e: {
              timestamp: string;
              source: string;
              action?: Record<string, unknown>;
              llm_message?: { content?: { text?: string }[] };
            }) => [
              e.timestamp.slice(11, 19),
              e.source,
              e.action?.command ??
                (e.llm_message?.content ?? [])
                  .map((c) => c.text ?? "")
                  .join("")
                  .slice(0, 70),
            ],
          ),
      ),
    );
  }
  throw error;
}

test.describe.configure({ mode: "serial" });

test.skip(
  Boolean(process.env.MOCK_LLM_SKILL_REPOS_CONTAINER_DIR),
  "needs a host folder the agent-server can read",
);

test.describe("Neo Synth folder project", () => {
  const ids: string[] = [];

  test.beforeAll(() => {
    rmSync(BASE_DIR, { recursive: true, force: true });
  });

  test.afterAll(async ({ request }) => {
    for (const id of ids) await deleteConversation(request, id).catch(() => {});
    await resetMockLLM(request).catch(() => {});
    rmSync(BASE_DIR, { recursive: true, force: true });
  });

  test("goes from a schema file to verified, complete data, and stays done after a reload", async ({
    page,
    request,
  }) => {
    test.setTimeout(5 * 60_000);
    await startProject(
      page,
      request,
      "complete",
      [
        call("describe"),
        call("import_schema", { paths: ["schema.sql"] }),
        call("generate", {
          scenario_id: "smoke",
          formats: ["json", "sql_sqlite"],
          seed: 7,
        }),
        // Like a real agent: wait for the receipt that names the run.
        { text: "Waiting for the dataset." },
        ...VERIFY_AND_COMPLETE,
        ...PAD,
      ],
      ids,
    );
    const id = ids.at(-1)!;
    await expect(page.getByTestId("synth-report"))
      .toBeVisible({ timeout: 180_000 })
      .catch((error) => logReceiptsOnFailure(request, id, error));
    const project = await storedProject(page, "complete");
    expect(project?.status).toBe("done");
    expect(project?.runs[0]?.verification).toBeTruthy();
    await waitForAgentIdle(request, () => id);

    const callsBefore = (await getMockLLMRequests(request)).length;
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("synth-report")).toBeVisible({
      timeout: 60_000,
    });
    await page.waitForTimeout(8_000);
    expect((await getMockLLMRequests(request)).length).toBe(callsBefore);
  });

  test("a generate call made while the page was away is answered and the run still completes", async ({
    page,
    request,
  }) => {
    test.setTimeout(5 * 60_000);
    await startProject(
      page,
      request,
      "away",
      [
        call("describe"),
        call("import_schema", { paths: ["schema.sql"] }),
        // Slow step: the page leaves while it runs, so generate lands with
        // nobody listening.
        terminal("sleep 8"),
        call("generate", { scenario_id: "smoke", formats: ["sql_sqlite"] }),
        { text: "Waiting for the dataset." },
        call("generate", { scenario_id: "smoke", formats: ["sql_sqlite"] }),
        { text: "Waiting for the dataset." },
        ...VERIFY_AND_COMPLETE,
        ...PAD,
      ],
      ids,
    );
    const id = ids.at(-1)!;
    await expect(page.getByTestId("synth-model"))
      .toContainText("books", { timeout: 120_000 })
      .catch((error) => logReceiptsOnFailure(request, id, error));
    const studioUrl = page.url();
    await page.goto("/conversations", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(15_000);
    await page.goto(studioUrl, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("synth-report"))
      .toBeVisible({ timeout: 180_000 })
      .catch((error) => logReceiptsOnFailure(request, id, error));
  });

  test("a reload while the dataset is written hands the call to the next page: one complete dataset, no broken run", async ({
    page,
    request,
  }) => {
    test.setTimeout(6 * 60_000);
    const quiet = Array.from({ length: 12 }, () => ({ text: "Waiting." }));
    await startProject(
      page,
      request,
      "reload-generating",
      [
        call("describe"),
        call("import_schema", { paths: ["schema.sql"] }),
        call("generate", {
          scenario_id: "smoke",
          formats: ["json", "csv", "sql_sqlite", "sql_postgres"],
        }),
        ...quiet,
      ],
      ids,
    );
    const id = ids.at(-1)!;
    // A hosted runtime answers each write in a few hundred milliseconds;
    // slow this page's writes down so the reload lands while they run.
    await page.route("**/api/bash/execute_bash_command", async (route) => {
      await new Promise((resolve) => {
        setTimeout(resolve, 1_500);
      });
      await route.fallback();
    });
    await expect(page.getByTestId("synth-status"))
      .toHaveAttribute("data-status", "generating", { timeout: 120_000 })
      .catch((error) => logReceiptsOnFailure(request, id, error));
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("synth-studio")).toBeVisible({
      timeout: 60_000,
    });

    // The agent's one generate call gets one answer, from the new page, with
    // a dataset that was written in full.
    const generated = async () =>
      (await receipts(request, id)).filter((r) => "run_id" in r);
    await expect
      .poll(async () => (await generated()).length, { timeout: 180_000 })
      .toBe(1)
      .catch((error) => logReceiptsOnFailure(request, id, error));
    const [answer] = await generated();
    expect(answer.status).toBe("ok");
    expect(answer.write_error).toBeUndefined();
    await expect(page.getByTestId("synth-status")).toHaveAttribute(
      "data-status",
      "ready",
      { timeout: 30_000 },
    );
    const project = await storedProject(page, "reload-generating");
    expect(project?.runs.map((r) => r.id)).toEqual([answer.run_id]);
  });
});
