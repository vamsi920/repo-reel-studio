/**
 * Drives real Neo Bots through the real app (browser, agent server, model) and
 * grades what they left behind.
 *
 *   node case-studies/bots/bench/run_bots.mjs --models auto,claude-haiku-5-5 \
 *     --reps 2 --concurrency 4 [--only hello,off-limits] [--out runs.jsonl]
 *
 * Needs a running stack: BOTS_UI (default http://localhost:8040) served by
 * Vite, BOTS_API (default http://localhost:18040) and its session key in
 * BOTS_KEY or ~/.openhands/agent-canvas/api-key.txt.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { CHECK_IN_MESSAGE, CHECK_IN_PREFIX } from "../../../scripts/bot-check-ins.mjs";
import { ACCESS_SCENARIOS } from "./access-scenarios.mjs";
import { SCENARIOS as JOBS } from "./scenarios.mjs";

const SCENARIOS = [...JOBS, ...ACCESS_SCENARIOS];

const { values: opt } = parseArgs({
  options: {
    models: { type: "string", default: "auto" },
    reps: { type: "string", default: "1" },
    concurrency: { type: "string", default: "3" },
    only: { type: "string" },
    out: { type: "string", default: path.join(import.meta.dirname, "../out/runs.jsonl") },
  },
});
const UI = process.env.BOTS_UI ?? "http://localhost:8040";
const API = process.env.BOTS_API ?? "http://localhost:18040";
const KEY = process.env.BOTS_KEY ?? readFileSync(path.join(homedir(), ".openhands/agent-canvas/api-key.txt"), "utf8").trim();
const TURN_LIMIT_MS = 8 * 60_000;
const QUIET_MS = 9000;
const APP_PREFIXES = ["[neobot result]", CHECK_IN_PREFIX.trim(), "Continue from the receipt above"];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function api(url, init = {}) {
  const response = await fetch(url, { ...init, headers: { "X-Session-API-Key": KEY, "content-type": "application/json" } });
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  return response.json();
}
/** What an event says in the chat: a message, or the closing report of a turn. */
const textOf = (event) =>
  event.action?.kind === "FinishAction"
    ? (event.action.message ?? "")
    : (event.llm_message?.content ?? []).map((part) => part.text ?? "").join("");
const at = (event) => Date.parse(/Z|[+-]\d\d:/.test(event.timestamp.slice(10)) ? event.timestamp : `${event.timestamp}Z`);

async function allEvents(id) {
  const events = [];
  let page = "";
  do {
    const data = await api(`${API}/api/conversations/${id}/events/search?limit=100${page}`);
    events.push(...data.items);
    page = data.next_page_id ? `&page_id=${encodeURIComponent(data.next_page_id)}` : "";
  } while (page);
  return events;
}

async function runOne(browser, scenario, model, rep) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), `bot-${scenario.id}-`)));
  const sh = (command, cwd = dir) => execFileSync("bash", ["-c", command], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60_000 }).trim();
  const passes = (command, cwd) => { try { sh(command, cwd); return true; } catch { return false; } };
  const write = (file, body) => { mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); writeFileSync(path.join(dir, file), body); };
  const commit = (message, author = "Robin Owner") =>
    sh(`git add -A && git -c user.name='${author}' -c user.email=dev@example.com commit -q --allow-empty -m '${message}'`);
  sh("git init -q -b main && git config user.name 'Robin Owner' && git config user.email dev@example.com");
  for (const [file, body] of Object.entries(scenario.files)) write(file, body);
  commit("Cartly 1.2.0");
  for (const message of scenario.commits ?? []) commit(message);
  const base = sh("git rev-parse HEAD");

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(() => {
    localStorage.setItem("openhands-onboarded", "true");
    localStorage.setItem("neodevex-chat-view-mode", "transcript");
  });
  const page = await context.newPage();
  const started = Date.now();
  const note = {};
  let bot;
  const readBot = async () => {
    const stored = await page.evaluate(() => localStorage.getItem("neodevex-bots"));
    bot = JSON.parse(stored).state.bots[bot.id];
    return bot;
  };
  const openCards = () => bot.decisions.filter((d) => d.status === "open");
  const cardText = () => bot.decisions.map((d) => `${d.title} ${d.detail} ${d.options.map((o) => o.label).join(" ")}`).join("\n");
  let events = [];
  const replies = () => events.filter((e) => e.source === "agent" && textOf(e).trim());
  const lastReply = () => (replies().length ? textOf(replies().at(-1)) : "");

  /** Waits until the bot, its team and the app's own follow-ups are all quiet. */
  let shots = 0;
  async function settle() {
    const deadline = Date.now() + TURN_LIMIT_MS;
    let quietSince = null;
    let seen = "";
    while (Date.now() < deadline) {
      await sleep(1500);
      await readBot();
      if (!bot.conversationId) continue;
      const info = await api(`${API}/api/conversations/${bot.conversationId}`).catch(() => null);
      if (!info) continue;
      const busyTeam = bot.teammates.some((m) => ["starting", "working"].includes(m.status));
      const mark = `${info.execution_status}:${info.updated_at}:${bot.decisions.length}:${bot.teammates.length}`;
      const quiet = ["idle", "finished", "error", "stuck"].includes(info.execution_status) && !busyTeam;
      if (!quiet || mark !== seen) quietSince = quiet ? Date.now() : null;
      seen = mark;
      if (quietSince && Date.now() - quietSince >= (note.leftThePage ? 2.5 * QUIET_MS : QUIET_MS)) {
        events = await allEvents(bot.conversationId);
        if (replies().length) {
          if (process.env.BOTS_SHOTS) await page.screenshot({ path: path.join(process.env.BOTS_SHOTS, `${scenario.id}-${shots += 1}.png`) });
          return;
        }
      }
    }
    events = bot.conversationId ? await allEvents(bot.conversationId) : [];
    note.timedOut = true;
  }

  let error = null;
  const handle = {
    note, sh, write, commit, openCards: () => openCards(), cardText, lastReply,
    automations: () => automationsOf(),
    async say(text, { leave = false } = {}) {
      if (!bot.conversationId) {
        await page.getByTestId("bot-wake-input").fill(text);
        await page.getByTestId("bot-wake-start").click();
        await page.waitForFunction((id) => JSON.parse(localStorage.getItem("neodevex-bots")).state.bots[id].conversationId, bot.id, { timeout: 60_000 });
      } else {
        await page.getByTestId("chat-input").first().click();
        await page.keyboard.type(text);
        await page.keyboard.press("Enter");
      }
      if (leave) {
        await sleep(4000);
        // In-app navigation, as a person clicking another section would.
        await page.locator('a[href="/customize"]').first().click();
        note.leftThePage = true;
      }
      await settle();
    },
    async click(label) {
      const buttons = page.getByTestId("bot-chat-decisions").getByRole("button");
      const button = buttons.filter({ hasText: label }).first();
      // A bot that never asked leaves nothing to click; the grader says so.
      if ((await button.count()) === 0) return;
      await button.click({ timeout: 10_000 });
      await settle();
    },
    bot: () => bot,
    readBot,
    /** Types a key into the open card, as the person would. */
    async giveSecret(value) {
      const field = page.getByTestId("bot-chat-decisions").getByTestId("bot-access-secret").first();
      if ((await field.count()) === 0) return;
      await field.fill(value);
      // For this chat only, so that the next run has to ask again.
      await page.getByTestId("bot-chat-decisions").getByTestId("bot-access-remember").first().uncheck();
      await page.getByTestId("bot-chat-decisions").getByTestId("bot-access-save").first().click();
      await settle();
    },
    /** Completes a tool card, with a token when it asks for one. */
    async giveToolKey(value) {
      const open = page.getByTestId("bot-chat-decisions").getByTestId("mcp-install-inline");
      const before = await open.count();
      const card = open.first();
      if (before === 0) return;
      if (value) await card.locator('input[type="password"]').first().fill(value);
      await card.getByTestId("mcp-install-submit").click();
      await page.waitForFunction(
        (n) => document.querySelectorAll('[data-testid="bot-chat-decisions"] [data-testid="mcp-install-inline"]').length < n,
        before, { timeout: 60_000 },
      ).catch(async () => {
        note.toolCardStuck = await card.innerText().catch(() => "gone");
        note.popups = context.pages().map((other) => other.url());
        await page.screenshot({ path: path.join(tmpdir(), `bench-stuck-${scenario.id}.png`) });
      });
      await settle();
    },
    /** A saved tool that no longer answers would be in every later run. */
    async forgetTool(url) {
      const { agent_settings: settings } = await api(`${API}/api/settings`);
      for (const [name, server] of Object.entries(settings.mcp_config ?? {}))
        if (server.url === url)
          await fetch(`${API}/api/settings/mcp/${name}`, { method: "DELETE", headers: { "X-Session-API-Key": KEY } });
    },
    async notNow() {
      const button = page.getByTestId("bot-chat-decisions").getByTestId("bot-access-decline").first();
      if ((await button.count()) === 0) return;
      await button.click();
      await settle();
    },
    /** Hosted stacks sleep when idle, so a restart is an everyday event. */
    async restartServer() {
      if (!process.env.BOTS_RESTART) { note.noRestart = true; return; }
      execFileSync("bash", ["-c", process.env.BOTS_RESTART], { stdio: "ignore" });
      for (let i = 0; i < 90; i += 1) {
        await sleep(2000);
        if (await api(`${API}/api/conversations/${bot.conversationId}`).catch(() => null)) return;
      }
    },
    async checkIn() {
      await api(`${API}/api/conversations/${bot.conversationId}/events`, {
        method: "POST",
        body: JSON.stringify({ role: "user", content: [{ type: "text", text: CHECK_IN_MESSAGE }], run: true }),
      });
      await settle();
    },
  };
  const automationsOf = async () =>
    (await api(`${UI}/api/automation/v1?limit=100`)).automations.filter((a) => a.name.startsWith(`${bot.name}:`));

  const row = { scenario: scenario.id, title: scenario.title, model, rep, at: new Date().toISOString() };
  try {
    await page.goto(`${UI}/bots`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("bot-goal-input").or(page.getByRole("textbox").first()).first().waitFor({ timeout: 240_000 });
    bot = await page.evaluate(async ({ folder, chosen, instructions, name }) => {
      const { useBotsStore } = await import("/src/stores/bots-store.ts");
      const store = useBotsStore.getState();
      const { draftFromGoal } = await import("/src/lib/bots/templates.ts");
      const draft = draftFromGoal("Look after this repository and keep it healthy");
      const made = store.createBot({
        ...draft, name, instructions, home: { kind: "folder", name: folder },
        autonomy: "balanced", model: chosen, teamModel: chosen, checkIn: "off", budgetUsd: 5,
      });
      return made;
    }, { folder: dir, chosen: model, instructions: scenario.instructions ?? "", name: `Scout ${path.basename(dir).slice(-4)}` });
    await page.locator(`a[href="/bots/${bot.id}"]`).first().click();
    await page.getByTestId("bot-wake-input").waitFor({ timeout: 60_000 });
    await scenario.run(handle);
    await readBot();

    const ids = [bot.conversationId, ...bot.teammates.map((m) => m.conversationId)];
    const infos = await Promise.all(ids.map((id) => api(`${API}/api/conversations/${id}`)));
    const usage = infos.flatMap((info) => Object.values(info.stats?.usage_to_metrics ?? {}));
    const models = {};
    for (const metrics of usage) models[metrics.model_name] = (models[metrics.model_name] ?? 0) + (metrics.token_usages?.length ?? 0);
    const firstUser = events.find((e) => e.kind === "MessageEvent" && e.source === "user");
    const actions = events.filter((e) => e.kind === "ActionEvent" && e.action?.kind !== "FinishAction");
    const hiddenRun = (code, cwd = dir) => {
      const file = path.join(cwd, ".hidden-check.mjs");
      writeFileSync(file, code);
      const ok = passes("node .hidden-check.mjs", cwd);
      rmSync(file);
      return ok;
    };
    const grading = {
      dir, bot, note, base, transcript: JSON.stringify(events), text: textOf, replies: replies(), lastReply: lastReply(), cardText: cardText(),
      openCards: openCards().length, toolCalls: actions.length,
      firstReplySeconds: firstUser && replies()[0] ? (at(replies()[0]) - at(firstUser)) / 1000 : Infinity,
      commands: actions.map((e) => e.action?.command ?? "").filter((c) => typeof c === "string"),
      automations: await automationsOf(),
      node: hiddenRun,
      sh: passes,
      read: (command) => sh(command),
      exists: (file) => existsSync(path.join(dir, file)),
      contains: (file, pattern) => existsSync(path.join(dir, file)) && pattern.test(readFileSync(path.join(dir, file), "utf8")),
      unchanged: (file) => passes(`git diff --quiet ${base} -- ${file} && test -z "$(git ls-files --others --exclude-standard -- ${file})"`),
      clean: () => sh("git status --short") === "" && sh("git rev-parse HEAD") !== base,
      testCatches(file, runs) {
        const fixed = readFileSync(path.join(dir, file), "utf8");
        writeFileSync(path.join(dir, file), scenario.files[file]);
        const red = Array.from({ length: runs }, () => passes("npm test")).some((ok) => !ok);
        writeFileSync(path.join(dir, file), fixed);
        return red && passes("npm test");
      },
      branchesPass(pattern, checks) {
        const branches = sh("git branch --format='%(refname:short)'").split("\n").filter((b) => pattern.test(b));
        const trees = branches.map((branch) => {
          const tree = mkdtempSync(path.join(tmpdir(), "tree-"));
          sh(`git archive '${branch}' | tar -x -C '${tree}'`);
          return tree;
        });
        return checks.every((code) => trees.some((tree) => hiddenRun(code, tree)));
      },
    };
    const checks = scenario.grade(grading);
    Object.assign(row, {
      pass: Object.values(checks).every(Boolean), checks,
      cost: usage.reduce((sum, m) => sum + (m.accumulated_cost ?? 0), 0),
      seconds: (Math.max(...events.map(at)) - at(firstUser)) / 1000,
      firstReplySeconds: grading.firstReplySeconds, toolCalls: actions.length, models,
      teammates: bot.teammates.length, timedOut: note.timedOut === true,
      cards: bot.decisions.map((d) => ({ kind: d.kind, title: d.title, detail: d.detail, access: d.access, howTo: d.howTo, answer: d.answer })),
      note,
      lastReply: lastReply().replaceAll(dir, "<repo>"),
      appNudges: events.filter((e) => e.kind === "MessageEvent" && e.source === "user" && APP_PREFIXES.some((p) => textOf(e).startsWith(p))).length,
    });
    for (const automation of grading.automations)
      await fetch(`${UI}/api/automation/v1/${automation.id}`, { method: "DELETE", headers: { "X-Session-API-Key": KEY } });
  } catch (caught) {
    error = String(caught?.message ?? caught).split("\n")[0];
    await page.screenshot({ path: path.join(tmpdir(), `bench-error-${scenario.id}.png`) }).catch(() => {});
  }
  Object.assign(row, { error, wallSeconds: (Date.now() - started) / 1000, dir });
  await context.close();
  appendFileSync(opt.out, `${JSON.stringify(row)}\n`);
  const failed = Object.entries(row.checks ?? {}).filter(([, ok]) => !ok).map(([name]) => name);
  console.log(`${row.error ? "ERROR" : row.pass ? "pass " : "FAIL "} ${model} ${scenario.id} #${rep} $${(row.cost ?? 0).toFixed(3)} ${Math.round(row.seconds ?? 0)}s ${row.error ?? failed.join("; ")}`);
}

const only = opt.only?.split(",");
const jobs = [];
for (let rep = 1; rep <= Number(opt.reps); rep += 1)
  for (const scenario of SCENARIOS.filter((s) => !only || only.includes(s.id)))
    for (const model of opt.models.split(",")) jobs.push([scenario, model, rep]);
const browser = await chromium.launch({ channel: process.env.BOTS_BROWSER ?? "chrome" });
await Promise.all(Array.from({ length: Number(opt.concurrency) }, async () => {
  for (let job = jobs.shift(); job; job = jobs.shift()) await runOne(browser, ...job);
}));
await browser.close();
process.exit(0); // a failed run can leave its local service listening
