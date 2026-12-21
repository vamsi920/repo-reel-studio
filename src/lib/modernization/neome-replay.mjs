#!/usr/bin/env node
// Neo ME differential replay harness. Installed by Neo ME at .neome/replay.mjs;
// do not edit -- Neo ME rewrites it and reads the report it writes.
//
// Sends every scenario step to the LEGACY app and to the TARGET app and
// compares what a user or client would observe: status code, redirect target,
// content type, and the visible text of HTML pages (plus their form fields:
// names, values, what is ticked or selected, button labels), the canonical
// JSON body, or the exact bytes of a binary one. Bodies of redirects are not
// compared (browsers never show them). Differences are bugs in the target.
//
// Usage (preferred): let the harness run both apps.
//   node .neome/replay.mjs --apps parity/apps.json parity/scenarios
// parity/apps.json:
// {
//   "fixture": "parity/fixture.sqlite",   // optional: copied into each "store"
//   "synth": { "sql": "parity/synth/fixture.sql" },   // Neo Synth rows, loaded into
//                                         // every SQLite store after the fixture
//   "rea": {},                            // the harness finds Chrome/Chromium itself
//                                         // ("executable_path" to name one), or
//                                         // { "not_applicable": "<why: e.g. a CLI tool>" }
//   "storeCompare": { "ignoreColumns": ["updated_at"] },   // optional
//   "legacy": { "cwd": ".", "start": ".venv/bin/flask --app flaskr run --port 5911",
//               "url": "http://127.0.0.1:5911", "store": "instance/flaskr.sqlite" },
//   "target": { "cwd": "express-app", "start": "node index.js",
//               "url": "http://127.0.0.1:5912", "store": "data/flaskr.sqlite",
//               "env": { "DB_PATH": "data/flaskr.sqlite" } }
// }
// Before EVERY scenario the harness, for each app: runs its optional "reset"
// command, copies the fixture over its "store" (removing -wal/-shm files),
// starts it with PORT set from its url (plus "env"), waits until the url
// answers (optional "readyPath"), replays the steps, then stops exactly that
// process group. Every scenario therefore starts from the same fresh data in
// both apps, and no app is left running. Logs: .neome/logs/<legacy|target>.log
//
// PostgreSQL, MySQL and other stores: no "fixture"/"store"; give each app a
// "reset" that recreates its database from the dump, and with synth rows
//   "synth": { "sql": "parity/synth/fixture.sql", "loaded_by": "reset" }
// where the reset also loads them. A reset gets the app's env plus
// NEOME_FIXTURE and NEOME_SYNTH_SQL (absolute paths), e.g.
//   "reset": "dropdb --if-exists legacy && createdb legacy && psql -q -v ON_ERROR_STOP=1 legacy < parity/base.sql && psql -q -v ON_ERROR_STOP=1 legacy < $NEOME_SYNTH_SQL"
// A reset that fails stops the scenario with its error.
//
// "start" must keep the app in the foreground. Nothing waits without a limit
// (seconds): NEOME_STEP_TIMEOUT_S 30, NEOME_START_TIMEOUT_S 90,
// NEOME_RESET_TIMEOUT_S 300, NEOME_CAPTURE_TIMEOUT_S 300,
// NEOME_BROWSER_CHECK_TIMEOUT_S 240.
//
// After every scenario the harness also compares the two SQLite stores table
// by table (same table name and columns on both sides; password/hash/token
// columns compared for presence only): what each app wrote must match, not
// only what it showed. The result is report.store.
//
// REA lane (real browser, evidence by REA: github.com/morluto/rea):
//   node .neome/replay.mjs --rea --apps parity/apps.json parity/browser
// parity/browser/*.json hold REA capture_browser_scenario inputs WITHOUT the
// "browser" key and with {{BASE}} for the app origin, e.g.
// { "name": "login", "start_url": { "url": "{{BASE}}/auth/login" },
//   "actions": [ { "step_id": "user", "action": "fill",
//                  "locator": { "kind": "css", "selector": "input[name=username]" },
//                  "value": { "source": "literal", "value": "alice" } },
//                { "step_id": "go", "action": "click",
//                  "locator": { "kind": "css", "selector": "input[type=submit]" } },
//                { "step_id": "home", "action": "goto",
//                  "destination": { "url": "{{BASE}}/" }, "wait_until": "load" } ] }
// Each scenario is captured against the legacy app and then the new app on
// the SAME port (REA refuses to compare different origins), each started on
// the fresh fixture, and compared with REA's compare-web-captures. Response
// header names are dropped before the comparison (servers differ there and
// users never see them); everything else is REA's verdict. Report:
// .neome/rea-report.json (--characterize: legacy vs itself,
// .neome/rea-characterize-report.json). Captures and evidence ids are kept
// under .neome/rea/. Before the first scenario the harness opens a page of its
// own with each installed browser until one works. When none does it writes
// the report with "blocked" and exits 3: that is the machine's
// limit, not a bug to chase.
//
// First, before any migration code exists, characterize the legacy app:
//   node .neome/replay.mjs --characterize --apps parity/apps.json parity/scenarios
// replays every scenario twice against the legacy app alone (fresh fixture
// each time) and writes .neome/characterize-report.json; both runs must be
// identical (otherwise a scenario or the fixture is non-deterministic).
//
// Or point it at apps you run yourself (you must then reset both apps to the
// same data before every scenario, e.g. by restarting them):
//   node .neome/replay.mjs --legacy http://127.0.0.1:5000 \
//     --target http://127.0.0.1:3000 \
//     --reset-legacy "<restore fixture + restart>" \
//     --reset-target "<restore fixture + restart>" parity/scenarios
//
// Scenario file (JSON):
// {
//   "name": "auth and posts",
//   "legacyData": false,            // true: runs on data the legacy app wrote
//   "normalize": [{ "pattern": "\\d{2}:\\d{2}", "replace": "<time>" }],
//   "steps": [
//     { "name": "login", "session": "alice", "method": "POST",
//       "path": "/auth/login", "form": { "username": "a", "password": "p" } },
//     { "name": "create", "session": "alice", "method": "POST",
//       "path": "/api/articles", "json": { "article": { "title": "t" } },
//       "headers": { "Authorization": "Token {{token}}" },
//       "capture": { "slug": { "json": "article.slug" } } },
//     { "name": "read", "path": "/api/articles/{{slug}}" }
//   ]
// }
// Steps run in order, per app, with one cookie jar per "session" label.
// "capture" takes a value from the response ({ "json": "a.b.0.c" },
// { "header": "location" } or { "regex": "...(group)..." }); "{{name}}" in
// path, headers and bodies is replaced with that app's own captured value,
// so generated ids/slugs may differ between the apps. A step whose captured
// value is missing is not sent and counts as a difference. JWTs, ISO timestamps
// and UUIDs are normalised automatically, and hidden fields named like a CSRF
// token or nonce are not compared; add "normalize" rules only for values that
// are legitimately random. Never normalise away real output.
//
// Writes .neome/replay-report.json (or --report <file>) and exits non-zero
// unless every step is identical.

import {
  copyFileSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { connect } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const VERSION = 1;

/* Nothing here may wait without a limit: an app that accepts a connection
   and never answers, or a browser that never finishes starting, otherwise
   holds the whole run (a browser start did, for 25 minutes, on a small
   hosted server). */
const seconds = (name, fallback) => {
  const value = Number(process.env[name]);
  return (Number.isFinite(value) && value > 0 ? value : fallback) * 1000;
};
const limits = () => ({
  /** One HTTP step, body included. */
  step: seconds("NEOME_STEP_TIMEOUT_S", 30),
  /** An app's start, from spawn to its first answer. */
  start: seconds("NEOME_START_TIMEOUT_S", 90),
  /** An app's reset command. */
  reset: seconds("NEOME_RESET_TIMEOUT_S", 300),
  /** One REA browser capture (or comparison). */
  capture: seconds("NEOME_CAPTURE_TIMEOUT_S", 300),
  /** Opening one tiny page of the harness's own with a browser. */
  // A 2 GB server with 250 MB free took 83 s for this and then worked.
  browserCheck: seconds("NEOME_BROWSER_CHECK_TIMEOUT_S", 240),
});

/** Every process as { pid, ppid, args }; empty when `ps` is missing. */
function processTable() {
  const r = spawnSync("ps", ["-eo", "pid=,ppid=,args="], {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  return (r.stdout ?? "")
    .split("\n")
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter(Boolean)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), args: m[3] }));
}

/** `pid` and everything started below it, also in other process groups. */
function processTree(pid, table = processTable()) {
  const tree = [pid];
  for (let i = 0; i < tree.length; i += 1) {
    for (const p of table) {
      if (p.ppid === tree[i] && !tree.includes(p.pid)) tree.push(p.pid);
    }
  }
  return tree;
}

function signal(pid, name) {
  try {
    process.kill(pid, name);
    return true;
  } catch {
    return false;
  }
}

/** Signals a process group we started plus the given members of its tree. */
function signalAll(groupPid, pids, name) {
  signal(-groupPid, name);
  for (const pid of pids) signal(pid, name);
}

/** Groups to end when the harness itself is told to stop. */
const running = new Set();
function killRunning() {
  for (const pid of running) signalAll(pid, processTree(pid), "SIGKILL");
  running.clear();
}

/**
 * Runs a shell command in its own process group. On the time limit the whole
 * tree is killed: Chrome is started in a group of its own, so killing only
 * the shell leaves it running and holding memory.
 */
function runShell(command, { cwd, env, timeoutMs }) {
  return new Promise((done) => {
    const child = spawn(command, {
      cwd,
      env,
      shell: true,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    running.add(child.pid);
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout.setEncoding("utf8").on("data", (d) => {
      stdout += d;
    });
    child.stderr.setEncoding("utf8").on("data", (d) => {
      stderr = `${stderr}${d}`.slice(-20_000);
    });
    let settled = false;
    const finish = (status) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      running.delete(child.pid);
      child.stdout.destroy();
      child.stderr.destroy();
      done({ status, stdout, stderr, timedOut });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      signalAll(child.pid, processTree(child.pid), "SIGKILL");
      setTimeout(() => finish(null), 500);
    }, timeoutMs);
    child.on("error", (error) => {
      stderr += String(error.message);
      finish(127);
    });
    child.on("close", finish);
    // "close" waits for the output pipes; a program the command left running
    // in the background keeps them open for ever.
    child.on("exit", (code) => setTimeout(() => finish(code), 1000));
  });
}

const lastLines = (text, n = 3) =>
  (text ?? "").trim().split("\n").slice(-n).join(" ").slice(0, 600);

/** Progress for whoever watches a long run; the CLI turns it on. */
let progress = () => {};

function parseArgs(argv) {
  const out = {
    legacy: process.env.PARITY_LEGACY,
    target: process.env.PARITY_TARGET,
    report: ".neome/replay-report.json",
    resetLegacy: process.env.PARITY_RESET_LEGACY,
    resetTarget: process.env.PARITY_RESET_TARGET,
    apps: undefined,
    paths: [],
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--legacy") out.legacy = argv[++i];
    else if (a === "--target") out.target = argv[++i];
    else if (a === "--report") out.report = argv[++i];
    else if (a === "--reset-legacy") out.resetLegacy = argv[++i];
    else if (a === "--reset-target") out.resetTarget = argv[++i];
    else if (a === "--apps") out.apps = argv[++i];
    else if (a === "--characterize") out.characterize = true;
    else if (a === "--rea") out.rea = true;
    else out.paths.push(a);
  }
  return out;
}

function scenarioFiles(paths) {
  const files = [];
  for (const p of paths.length ? paths : ["parity/scenarios"]) {
    const st = statSync(p);
    if (st.isDirectory()) {
      for (const f of readdirSync(p).sort()) {
        if (f.endsWith(".json")) files.push(join(p, f));
      }
    } else files.push(p);
  }
  return files;
}

const ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") {
      const code =
        e[1] === "x" || e[1] === "X"
          ? parseInt(e.slice(2), 16)
          : Number(e.slice(1));
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

export function visibleText(html) {
  return decodeEntities(
    html
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
}

export function formFields(html) {
  const names = new Set();
  for (const m of html.matchAll(
    /<(?:input|textarea|select)\b[^>]*\bname\s*=\s*(?:["']([^"']+)["']|([^\s"'>]+))/gi,
  )) {
    names.add(m[1] ?? m[2]);
  }
  return [...names].sort();
}

function attributes(source) {
  const out = {};
  for (const m of source.matchAll(
    /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,
  )) {
    const name = m[1].toLowerCase();
    out[name] ??= decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return out;
}

/** Hidden fields a framework fills with a new random value for every page. */
const GENERATED_FIELD =
  /csrf|xsrf|nonce|authenticity_?token|requestverificationtoken|^_?token$|^__(viewstate|eventvalidation)/i;
/** What a browser writes on a button whose value is not given. */
const DEFAULT_LABELS = { submit: "Submit", reset: "Reset" };

/**
 * What a page's controls hold: input values, ticked boxes, selected options
 * and the labels of <input> buttons. None of it is in the visible text, and a
 * user sees or submits all of it. (<button> labels and textarea contents are
 * visible text.)
 */
export function formControls(html, norm = (s) => s) {
  const source = html.replace(
    /<!--[\s\S]*?-->|<(script|style|template)\b[\s\S]*?<\/\1>/gi,
    " ",
  );
  const attrs = `((?:"[^"]*"|'[^']*'|[^'">])*)`;
  const controls = [];
  for (const [, raw] of source.matchAll(
    new RegExp(`<input\\b${attrs}>`, "gi"),
  )) {
    const a = attributes(raw);
    const type = (a.type || "text").toLowerCase();
    if (type === "hidden" && GENERATED_FIELD.test(a.name ?? "")) continue;
    const label = a.name || type;
    if (type === "checkbox" || type === "radio") {
      const state = "checked" in a ? " (checked)" : "";
      controls.push(`${label}=${norm(a.value ?? "on")}${state}`);
    } else {
      controls.push(`${label}=${norm(a.value ?? DEFAULT_LABELS[type] ?? "")}`);
    }
  }
  for (const [, raw] of source.matchAll(
    new RegExp(`<button\\b${attrs}>`, "gi"),
  )) {
    const a = attributes(raw);
    if (a.name) controls.push(`${a.name}=${norm(a.value ?? "")}`);
  }
  for (const [, raw, body] of source.matchAll(
    new RegExp(`<select\\b${attrs}>([\\s\\S]*?)</select>`, "gi"),
  )) {
    const a = attributes(raw);
    const options = [
      ...body.matchAll(new RegExp(`<option\\b${attrs}>([^<]*)`, "gi")),
    ].map(([, optionRaw, text]) => {
      const o = attributes(optionRaw);
      return {
        value: o.value ?? visibleText(text),
        selected: "selected" in o,
        disabled: "disabled" in o,
      };
    });
    let chosen = options.filter((o) => o.selected);
    if (!("multiple" in a)) {
      // One choice: the last one marked, else the first a browser can pick.
      chosen = chosen.length
        ? chosen.slice(-1)
        : options.filter((o) => !o.disabled).slice(0, 1);
    }
    controls.push(
      `${a.name || "select"}=${chosen.map((o) => norm(o.value)).join(", ")}`,
    );
  }
  return controls.sort();
}

function decodeWith(charset, bytes) {
  try {
    return new TextDecoder(charset, { fatal: true }).decode(bytes);
  } catch {
    // An unknown charset, or bytes that are not in it.
    return null;
  }
}

/**
 * A body as text, or null when it is not text. Decoding any bytes as UTF-8
 * turns each invalid one into the same U+FFFD, which made different images
 * and different Latin-1 pages look identical.
 */
function bodyText(bytes, contentType) {
  const charset = /charset\s*=\s*"?([^\s;"]+)/i.exec(contentType)?.[1];
  const text =
    (charset ? decodeWith(charset, bytes) : null) ?? decodeWith("utf-8", bytes);
  if (text !== null) return text;
  // Like a browser: a page of text that is not UTF-8 is read as Latin-1.
  return /^\s*text\/|json|xml|javascript/i.test(contentType)
    ? decodeWith("windows-1252", bytes)
    : null;
}

/** Identifies a binary body; `norm` sees each byte as one character. */
function binaryDigest(bytes, norm) {
  const content = Buffer.from(norm(bytes.toString("latin1")), "latin1");
  return `sha256:${createHash("sha256").update(content).digest("hex")} (${bytes.length} bytes)`;
}

const BUILTIN_RULES = [
  [/\b[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "<jwt>"],
  [
    /\b\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)?\b/g,
    "<timestamp>",
  ],
  [
    /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
    "<uuid>",
  ],
];

function normaliser(scenario) {
  const rules = [
    ...BUILTIN_RULES,
    ...(scenario.normalize ?? []).map((r) => [
      new RegExp(r.pattern, "g"),
      r.replace ?? "<normalized>",
    ]),
  ];
  return (s) => rules.reduce((acc, [re, rep]) => acc.replace(re, rep), s);
}

const BIG_INT_KEY = "<integer>";
const BIG_INT_MARK = "\u0001neome-integer:";

/**
 * JSON.parse that keeps integers a JavaScript number cannot hold. Python,
 * Java and SQLite use 64-bit ids; an app moved to Node that rounds them is a
 * real defect, and plain JSON.parse would round both sides and hide it. Such
 * an integer becomes { "<integer>": "<digits>" }; every other value is as
 * JSON.parse gives it.
 */
export function parseJson(text) {
  if (!/\d{16}/.test(text)) return JSON.parse(text);
  const marked = text.replace(
    /"[^"\\]*(?:\\.[^"\\]*)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g,
    (token) =>
      /^-?[1-9]\d{15,}$/.test(token) && BigInt(token) !== BigInt(Number(token))
        ? JSON.stringify(`${BIG_INT_MARK}${token}`)
        : token,
  );
  return JSON.parse(marked, (_key, value) =>
    typeof value === "string" && value.startsWith(BIG_INT_MARK)
      ? { [BIG_INT_KEY]: value.slice(BIG_INT_MARK.length) }
      : value,
  );
}

function canonicalJson(value, norm) {
  if (Array.isArray(value)) return value.map((v) => canonicalJson(v, norm));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canonicalJson(value[k], norm)]),
    );
  }
  return typeof value === "string" ? norm(value) : value;
}

function getPath(obj, path) {
  return path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

/** Names used as {{name}} anywhere in a step's request. */
function placeholders(value) {
  return [...(JSON.stringify(value) ?? "").matchAll(/\{\{(\w+)\}\}/g)].map(
    (m) => m[1],
  );
}

/**
 * Placeholders of a step that no response supplied. Sending "{{id}}" as it is
 * makes both apps answer the same 404, which would count as parity. Outside
 * the path only names an earlier step meant to capture count: a body may
 * hold {{braces}} of its own.
 */
function unresolvedPlaceholders(step, vars, declared) {
  const { path, headers, form, json, body } = step;
  const missing = [
    ...placeholders(path),
    ...placeholders([headers, form, json, body]).filter((n) => declared.has(n)),
  ].filter((n) => !(n in vars));
  return [...new Set(missing)];
}

function substitute(value, vars) {
  if (typeof value === "string") {
    return value.replace(/\{\{(\w+)\}\}/g, (_, k) =>
      k in vars ? String(vars[k]) : `{{${k}}}`,
    );
  }
  if (Array.isArray(value)) return value.map((v) => substitute(v, vars));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, substitute(v, vars)]),
    );
  }
  return value;
}

class CookieJar {
  constructor() {
    this.cookies = new Map();
  }
  store(headers) {
    const list =
      typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [];
    for (const line of list) {
      const [pair, ...attrs] = line.split(";");
      const eq = pair.indexOf("=");
      if (eq < 1) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const expired = attrs.some((a) => {
        const [k, v = ""] = a.trim().split("=");
        if (k.toLowerCase() === "max-age") return Number(v) <= 0;
        if (k.toLowerCase() === "expires") return Date.parse(v) < Date.now();
        return false;
      });
      if (expired || value === "") this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }
  header() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

function locationPath(location, base) {
  if (!location) return null;
  try {
    const u = new URL(location, base);
    const b = new URL(base);
    // The fragment counts: it is the page itself in a hash-routed app.
    return u.origin === b.origin ? `${u.pathname}${u.search}${u.hash}` : u.href;
  } catch {
    return location;
  }
}

async function runScenario(base, scenario) {
  const norm = normaliser(scenario);
  const jars = new Map();
  const vars = {};
  const declared = new Set();
  const observed = [];
  for (const raw of scenario.steps ?? []) {
    const unresolved = unresolvedPlaceholders(raw, vars, declared);
    for (const name of Object.keys(raw.capture ?? {})) declared.add(name);
    if (unresolved.length) {
      observed.push({
        name: raw.name,
        error: `not sent: no earlier step captured a value for ${unresolved.map((n) => `{{${n}}}`).join(", ")}; fix that step's "capture"`,
      });
      continue;
    }
    const step = substitute(raw, vars);
    const label = step.session ?? "default";
    if (!jars.has(label)) jars.set(label, new CookieJar());
    const jar = jars.get(label);
    const headers = { ...(step.headers ?? {}) };
    let body;
    if (step.form) {
      body = new URLSearchParams(step.form).toString();
      headers["Content-Type"] ??= "application/x-www-form-urlencoded";
    } else if (step.json !== undefined) {
      body = JSON.stringify(step.json);
      headers["Content-Type"] ??= "application/json";
    } else if (step.body !== undefined) body = step.body;
    const cookie = jar.header();
    if (cookie) headers.Cookie = cookie;
    let res;
    let bytes;
    try {
      res = await fetch(new URL(step.path, base), {
        method: step.method ?? "GET",
        headers,
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(limits().step),
      });
      bytes = Buffer.from(await res.arrayBuffer());
    } catch (error) {
      observed.push({
        name: step.name,
        error:
          error?.name === "TimeoutError"
            ? `no complete answer within ${limits().step / 1000}s`
            : String(error?.cause?.code ?? error?.message ?? error),
      });
      continue;
    }
    jar.store(res.headers);
    const contentType = res.headers.get("content-type") ?? "";
    const type = contentType.split(";")[0].trim().toLowerCase();
    const decoded = bodyText(bytes, contentType);
    const text = decoded ?? bytes.toString("utf8");
    const isRedirect = res.status >= 300 && res.status < 400;
    const location = locationPath(res.headers.get("location"), base);
    const view = {
      name: step.name,
      status: res.status,
      location: location === null ? null : norm(location),
      // A redirect's own body and type are never shown to anyone.
      type: isRedirect ? null : type || null,
    };
    if (!isRedirect) {
      if (decoded === null) view.binary = binaryDigest(bytes, norm);
      else if (type.includes("json")) {
        try {
          view.json = canonicalJson(parseJson(text), norm);
        } catch {
          view.text = norm(text.trim());
        }
      } else if (type.includes("html")) {
        view.text = norm(visibleText(text));
        view.fields = formFields(text);
        view.controls = formControls(text, norm);
      } else view.text = norm(text.trim());
    }
    for (const [name, spec] of Object.entries(step.capture ?? {})) {
      let value;
      if (spec.header) value = res.headers.get(spec.header);
      else if (spec.json) {
        try {
          value = getPath(parseJson(text), spec.json);
          value = value?.[BIG_INT_KEY] ?? value;
        } catch {
          value = undefined;
        }
      } else if (spec.regex) value = new RegExp(spec.regex).exec(text)?.[1];
      if (value !== undefined && value !== null) vars[name] = value;
    }
    observed.push(view);
  }
  return observed;
}

function diffStep(a, b) {
  const out = [];
  if (a.error)
    return [
      { field: "legacy_unreachable", legacy: a.error, target: b.error ?? null },
    ];
  if (b.error)
    return [{ field: "target_unreachable", legacy: null, target: b.error }];
  for (const f of ["status", "location", "type"]) {
    if (a[f] !== b[f]) out.push({ field: f, legacy: a[f], target: b[f] });
  }
  for (const f of ["text", "json", "fields", "controls", "binary"]) {
    const x = JSON.stringify(a[f] ?? null);
    const y = JSON.stringify(b[f] ?? null);
    if (x !== y)
      out.push({ field: f, legacy: x.slice(0, 600), target: y.slice(0, 600) });
  }
  return out;
}

async function runReset(command, { cwd, env }) {
  const r = await runShell(command, { cwd, env, timeoutMs: limits().reset });
  if (r.timedOut) {
    throw new Error(
      `reset did not finish within ${limits().reset / 1000}s: ${command}`,
    );
  }
  if (r.status !== 0) {
    throw new Error(
      `reset failed (exit ${r.status}): ${command}: ${lastLines(r.stderr || r.stdout)}`,
    );
  }
}

async function resetApp(command, base) {
  if (!command) return;
  await runReset(command, { env: process.env });
  for (let i = 0; i < 60; i += 1) {
    try {
      await fetch(base, {
        redirect: "manual",
        signal: AbortSignal.timeout(5000),
      });
      return;
    } catch {
      await sleep(500);
    }
  }
}

const sleep = (ms) =>
  new Promise((r) => {
    setTimeout(r, ms);
  });

/** Whether anything listens on the url's port, HTTP or not. */
function portTaken(url) {
  const { hostname, port, protocol } = new URL(url);
  return new Promise((done) => {
    const socket = connect({
      host: hostname.replace(/^\[|\]$/g, ""),
      port: Number(port) || (protocol === "https:" ? 443 : 80),
    });
    const end = (taken) => {
      socket.destroy();
      done(taken);
    };
    socket.setTimeout(1500, () => end(true));
    socket.once("connect", () => end(true));
    socket.once("error", () => end(false));
  });
}

const exited = (child) => child.exitCode !== null || child.signalCode !== null;

async function waitUntilAnswers(url, child, logTail) {
  const limit = limits().start;
  const deadline = Date.now() + limit;
  let hung = false;
  while (Date.now() < deadline) {
    if (exited(child)) {
      throw new Error(
        child.exitCode === 0
          ? `the start command ended (exit 0) before the app answered; it must keep the app in the foreground (no "&", no daemon or detach option)`
          : `app exited with ${child.exitCode === null ? child.signalCode : `code ${child.exitCode}`} before answering: ${logTail()}`,
      );
    }
    try {
      await fetch(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(
          Math.max(1000, Math.min(15_000, deadline - Date.now())),
        ),
      });
      return;
    } catch (error) {
      hung = error?.name === "TimeoutError";
      await sleep(300);
    }
  }
  throw new Error(
    `no answer from ${url} within ${limit / 1000}s${hung ? " (it accepts the connection but never answers; set readyPath to a cheap page)" : ""}: ${logTail()}`,
  );
}

const RUNNING_FILE = ".neome/running-apps.json";

const startedAt = (pid) =>
  (
    spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8" })
      .stdout ?? ""
  ).trim();

function readRunningApps(root) {
  try {
    const list = JSON.parse(readFileSync(resolve(root, RUNNING_FILE), "utf8"));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function writeRunningApps(root, list) {
  try {
    mkdirSync(resolve(root, ".neome"), { recursive: true });
    writeFileSync(resolve(root, RUNNING_FILE), JSON.stringify(list));
  } catch {
    // Only a convenience for the next run.
  }
}

/** Same process, not another one that got its number since. */
const isSame = (pid, started) => Boolean(started) && startedAt(pid) === started;

/**
 * Ends apps an earlier harness run left behind (it was killed outright).
 * Returns the harness that still owns the port, if one is running.
 */
function clearLeftovers(root) {
  const kept = [];
  for (const app of readRunningApps(root)) {
    if (app.harness === process.pid || isSame(app.harness, app.harnessStart)) {
      kept.push(app);
    } else if (isSame(app.pid, app.start)) {
      signalAll(app.pid, processTree(app.pid), "SIGKILL");
    }
  }
  writeRunningApps(root, kept);
  return kept.find((app) => app.harness !== process.pid)?.harness ?? null;
}

/** Starts one side of apps.json on fresh data; returns a stop function. */
export async function startManagedApp(side, name, { root, fixture, synthSql }) {
  const cwd = resolve(root, side.cwd ?? ".");
  const { port } = new URL(side.url);
  const env = {
    ...process.env,
    ...(port ? { PORT: port } : {}),
    ...(side.env ?? {}),
  };
  // A port something else already answers on would make the harness measure
  // that other server (seen with the Neo dev stack on 8000) and call it parity.
  // Before any reset: a reset must not run under a live app either.
  if (await portTaken(side.url)) {
    const other = clearLeftovers(root);
    for (let i = 0; i < 8 && (await portTaken(side.url)); i += 1) {
      await sleep(250);
    }
    if (await portTaken(side.url)) {
      throw new Error(
        other
          ? `another harness run (pid ${other}) is still using the apps: wait for it to finish, or stop it with kill ${other}. Never run two at once.`
          : `${side.url} already answers before ${name} was started: another process owns port ${port}. Pick a free port in apps.json.`,
      );
    }
  }
  if (side.reset) {
    await runReset(side.reset, {
      cwd,
      env: {
        ...env,
        ...(fixture ? { NEOME_FIXTURE: resolve(root, fixture) } : {}),
        ...(synthSql ? { NEOME_SYNTH_SQL: resolve(root, synthSql) } : {}),
      },
    });
  }
  if (fixture && side.store) {
    const store = resolve(cwd, side.store);
    mkdirSync(dirname(store), { recursive: true });
    for (const suffix of ["", "-wal", "-shm", "-journal"]) {
      rmSync(`${store}${suffix}`, { force: true });
    }
    copyFileSync(resolve(root, fixture), store);
    if (synthSql && isSqliteStore(store)) {
      // Neo Synth rows, the same ones in both apps, on top of the fixture.
      // -bail: a single failing INSERT must fail the start, not leave a
      // half-loaded store that only looks fresh.
      const load = spawnSync("sqlite3", ["-bail", store], {
        input: readFileSync(resolve(root, synthSql)),
        encoding: "utf8",
        timeout: limits().reset,
      });
      if (load.status !== 0) {
        throw new Error(
          `loading ${synthSql} into ${side.store} failed: ${load.error ? load.error.message : (load.stderr || "").trim().split("\n")[0]}`,
        );
      }
    }
  }
  mkdirSync(resolve(root, ".neome/logs"), { recursive: true });
  const log = createWriteStream(resolve(root, `.neome/logs/${name}.log`), {
    flags: "a",
  });
  let tail = "";
  const keep = (chunk) => {
    tail = `${tail}${chunk}`.slice(-2000);
  };
  const child = spawn(side.start, {
    cwd,
    shell: true,
    detached: true,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  running.add(child.pid);
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", keep);
    stream.pipe(log, { end: false });
  }
  child.on("error", (error) => keep(error.message));
  writeRunningApps(root, [
    ...readRunningApps(root),
    {
      pid: child.pid,
      start: startedAt(child.pid),
      harness: process.pid,
      harnessStart: startedAt(process.pid),
    },
  ]);
  const stop = async () => {
    // Always the whole tree, also when the shell itself is gone: a server it
    // started would keep the port and fail every later scenario.
    const tree = processTree(child.pid);
    signalAll(child.pid, tree, "SIGTERM");
    for (let i = 0; i < 20; i += 1) {
      if (exited(child) && !signal(-child.pid, 0)) break;
      await sleep(250);
    }
    signalAll(child.pid, tree, "SIGKILL");
    running.delete(child.pid);
    writeRunningApps(
      root,
      readRunningApps(root).filter((app) => app.pid !== child.pid),
    );
    for (let i = 0; i < 40 && (await portTaken(side.url)); i += 1) {
      await sleep(250);
    }
    log.end();
  };
  try {
    await waitUntilAnswers(
      new URL(side.readyPath ?? "/", side.url).href,
      child,
      () =>
        lastLines(tail) ||
        `it printed nothing (full log: .neome/logs/${name}.log)`,
    );
  } catch (error) {
    await stop();
    throw error;
  }
  return stop;
}

const SIDE_KEYS = ["cwd", "start", "url", "store", "env", "reset", "readyPath"];
const APP_KEYS = [
  "fixture",
  "legacy",
  "target",
  "synth",
  "rea",
  "storeCompare",
];
const SQLITE_SUFFIXES = [".sqlite", ".sqlite3", ".db"];

export function isSqliteStore(path) {
  return (
    Boolean(path) && SQLITE_SUFFIXES.some((s) => path.toLowerCase().endsWith(s))
  );
}

/** How the synth rows reach one app: the harness, its reset, or not at all. */
function synthReaches(apps, side) {
  if (!apps.synth?.sql) return false;
  if (apps.fixture && isSqliteStore(side.store)) return true;
  return apps.synth.loaded_by === "reset" && Boolean(side.reset);
}

/** Restored before every scenario; an app that names no store has none. */
const isReset = (apps, side) =>
  Boolean((apps.fixture && side.store) || side.reset || !side.store);

const STEP_KEYS = [
  "name",
  "session",
  "method",
  "path",
  "form",
  "json",
  "body",
  "headers",
  "capture",
];

/** Problems with parity/apps.json, in words that say how to fix them. */
export function validateApps(apps, { needTarget = true } = {}) {
  const errors = [];
  if (!apps || typeof apps !== "object" || Array.isArray(apps)) {
    return [
      'apps.json must be an object: { "fixture"?, "legacy": {...}, "target": {...} }',
    ];
  }
  for (const key of Object.keys(apps)) {
    if (!APP_KEYS.includes(key)) {
      errors.push(
        `apps.json: unknown key "${key}" (use ${APP_KEYS.map((k) => `"${k}"`).join(", ")})`,
      );
    }
  }
  if (apps.synth !== undefined) {
    if (typeof apps.synth?.sql !== "string") {
      errors.push(
        'apps.json: "synth" must be { "sql": "<path to the Neo Synth SQL file>" }',
      );
    } else if (
      apps.synth.loaded_by !== undefined &&
      apps.synth.loaded_by !== "reset"
    ) {
      errors.push(
        'apps.json: "synth.loaded_by" can only be "reset" (each app\'s own reset command loads the rows)',
      );
    } else {
      for (const name of needTarget ? ["legacy", "target"] : ["legacy"]) {
        const side = apps[name];
        if (side && typeof side === "object" && !synthReaches(apps, side)) {
          errors.push(
            `apps.json ${name}: the "synth" rows have no way in. For a SQLite store give "fixture" and this app's "store" (.sqlite, .sqlite3 or .db). For PostgreSQL, MySQL or another store set "synth": {"sql": ..., "loaded_by": "reset"} and let this app's "reset" recreate the database and load $NEOME_SYNTH_SQL into it.`,
          );
        }
      }
    }
  }
  if (apps.rea !== undefined) {
    const rea = apps.rea;
    const ok =
      rea &&
      typeof rea === "object" &&
      (typeof rea.not_applicable === "string"
        ? rea.not_applicable.trim().length > 0
        : rea.executable_path === undefined ||
          (typeof rea.executable_path === "string" &&
            rea.executable_path.startsWith("/")));
    if (
      ok &&
      typeof rea.not_applicable === "string" &&
      typeof apps.legacy?.url === "string" &&
      /^https?:\/\//.test(apps.legacy.url)
    ) {
      errors.push(
        'apps.json: "rea": {"not_applicable"} is only for apps with no HTTP surface (CLI tools, libraries). This app answers HTTP, so browsers reach it: set "rea": {} (the harness finds the browser itself) and add parity/browser scenarios.',
      );
    }
    if (!ok) {
      errors.push(
        'apps.json: "rea" must be {} (the harness finds Chrome/Chromium; optional "executable_path": "<absolute path>") or { "not_applicable": "<reason>" }',
      );
    }
  }
  if (apps.storeCompare !== undefined) {
    const sc = apps.storeCompare;
    if (!sc || typeof sc !== "object" || Array.isArray(sc)) {
      errors.push(
        'apps.json: "storeCompare" must be an object { "ignoreColumns"?: [..], "tableMap"?: {..} }',
      );
    }
  }
  for (const name of needTarget ? ["legacy", "target"] : ["legacy"]) {
    const side = apps[name];
    if (!side || typeof side !== "object") {
      errors.push(`apps.json: missing "${name}" app`);
      continue;
    }
    for (const key of Object.keys(side)) {
      if (!SIDE_KEYS.includes(key)) {
        errors.push(
          `apps.json ${name}: unknown key "${key}" (allowed: ${SIDE_KEYS.join(", ")})`,
        );
      }
    }
    if (typeof side.start !== "string")
      errors.push(`apps.json ${name}: "start" (shell command) is required`);
    if (typeof side.url !== "string" || !/^https?:\/\//.test(side.url)) {
      errors.push(
        `apps.json ${name}: "url" (e.g. "http://127.0.0.1:5911") is required`,
      );
    }
  }
  if (apps.fixture && typeof apps.fixture !== "string") {
    errors.push('apps.json: "fixture" must be a path');
  }
  return errors;
}

/** Problems with one scenario file. */
export function validateScenario(scenario, file) {
  const errors = [];
  if (!scenario || typeof scenario !== "object" || Array.isArray(scenario)) {
    return [
      `${file}: a scenario is an object { "name", "steps": [...] }, not ${Array.isArray(scenario) ? "a list" : typeof scenario}`,
    ];
  }
  for (const key of Object.keys(scenario)) {
    if (
      !["name", "legacyData", "synthData", "normalize", "steps"].includes(key)
    ) {
      errors.push(
        `${file}: unknown key "${key}" (allowed: name, legacyData, synthData, normalize, steps)`,
      );
    }
  }
  if (!Array.isArray(scenario.steps) || scenario.steps.length === 0) {
    errors.push(`${file}: "steps" must be a non-empty list`);
    return errors;
  }
  scenario.steps.forEach((step, i) => {
    if (!step || typeof step !== "object") {
      errors.push(`${file} step ${i + 1}: must be an object`);
      return;
    }
    for (const key of Object.keys(step)) {
      if (!STEP_KEYS.includes(key)) {
        errors.push(
          `${file} step ${i + 1}: unknown key "${key}" (allowed: ${STEP_KEYS.join(", ")})`,
        );
      }
    }
    if (typeof step.name !== "string")
      errors.push(`${file} step ${i + 1}: "name" is required`);
    if (typeof step.path !== "string" || !step.path.startsWith("/")) {
      errors.push(`${file} step ${i + 1}: "path" must start with "/"`);
    }
  });
  return errors;
}

function loadScenarios(files) {
  const errors = [];
  const scenarios = files.map((file) => {
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      errors.push(`${file}: not valid JSON (${error.message})`);
      return null;
    }
    errors.push(...validateScenario(parsed, file));
    return parsed;
  });
  if (!files.length) errors.push("no scenario files found");
  if (errors.length) throw new Error(errors.join("\n"));
  return scenarios;
}

/**
 * Characterization: every scenario twice against the LEGACY app alone, each
 * time on the fresh fixture. Identical runs prove the scenarios exercise the
 * legacy app deterministically before any migration code exists.
 */
export async function characterize({ apps, files, root = process.cwd() }) {
  const errors = validateApps(apps, { needTarget: false });
  if (errors.length) throw new Error(errors.join("\n"));
  const report = await replayManaged({
    apps: { ...apps, target: apps.legacy },
    files,
    root,
  });
  return { ...report, kind: "characterize", target: null };
}

const SECRET_COLUMN = /password|passwd|hash|token|secret|salt/i;

function sqliteJson(store, sql) {
  const out = execFileSync("sqlite3", ["-json", store, sql], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return out.trim() ? parseJson(out) : [];
}

/**
 * Every ordinary table of a SQLite store with its columns and rows.
 * @param {string} store
 * @returns {Record<string, { columns: string[], rows: Record<string, unknown>[] }>}
 */
export function snapshotSqlite(store) {
  const tables = {};
  const names = sqliteJson(
    store,
    "select name from sqlite_master where type='table' and name not like 'sqlite_%' order by name",
  ).map((r) => r.name);
  for (const name of names) {
    const columns = sqliteJson(
      store,
      `pragma table_info("${name.replace(/"/g, '""')}")`,
    ).map((c) => c.name);
    const rows = sqliteJson(
      store,
      `select * from "${name.replace(/"/g, '""')}"`,
    );
    tables[name] = { columns, rows };
  }
  return tables;
}

/**
 * Table-by-table comparison of what the two apps wrote. Only tables present
 * on both sides with the same column set are compared (others are listed as
 * skipped); secret-like columns count as present/absent only; rows are
 * normalised and compared as unordered sets.
 */
/**
 * @param {Record<string, { columns: string[], rows: Record<string, unknown>[] }>} legacy
 * @param {Record<string, { columns: string[], rows: Record<string, unknown>[] }>} target
 * @param {{ norm?: (s: string) => string, ignoreColumns?: string[], tableMap?: Record<string, string> }} [options]
 */
export function compareStores(
  legacy,
  target,
  { norm = (v) => v, ignoreColumns = [], tableMap = {} } = {},
) {
  const result = { compared: 0, identical: 0, skipped: [], differences: [] };
  for (const [name, left] of Object.entries(legacy)) {
    const targetName = tableMap[name] ?? name;
    const right = target[targetName];
    if (!right) {
      result.skipped.push({ table: name, reason: "missing_in_target" });
      continue;
    }
    const cols = left.columns.filter((c) => !ignoreColumns.includes(c));
    const rcols = right.columns.filter((c) => !ignoreColumns.includes(c));
    if ([...cols].sort().join(",") !== [...rcols].sort().join(",")) {
      result.skipped.push({
        table: name,
        reason: `columns differ: legacy [${cols.join(", ")}] target [${rcols.join(", ")}]`,
      });
      continue;
    }
    const canon = (rows) =>
      rows
        .map((row) =>
          JSON.stringify(
            Object.fromEntries(
              cols.sort().map((c) => {
                const v = row[c];
                if (SECRET_COLUMN.test(c))
                  return [c, v == null || v === "" ? null : "<secret>"];
                return [c, typeof v === "string" ? norm(v) : v];
              }),
            ),
          ),
        )
        .sort();
    const a = canon(left.rows);
    const b = canon(right.rows);
    result.compared += 1;
    if (a.length === b.length && a.every((row, i) => row === b[i])) {
      result.identical += 1;
    } else {
      const onlyLegacy = a.filter((r) => !b.includes(r)).slice(0, 3);
      const onlyTarget = b.filter((r) => !a.includes(r)).slice(0, 3);
      result.differences.push({
        table: name,
        legacyRows: a.length,
        targetRows: b.length,
        onlyLegacy,
        onlyTarget,
      });
    }
  }
  return result;
}

/**
 * Replays scenarios with both apps started fresh by the harness for every
 * scenario (see the header). `apps` is the parsed parity/apps.json.
 */
export async function replayManaged({ apps, files, root = process.cwd() }) {
  const errors = validateApps(apps);
  if (errors.length) throw new Error(errors.join("\n"));
  const shared = { root, fixture: apps.fixture, synthSql: apps.synth?.sql };
  const sides = { legacy: apps.legacy, target: apps.target };
  const storePath = (side) =>
    side.store ? resolve(root, side.cwd ?? ".", side.store) : null;
  const storesComparable =
    isSqliteStore(storePath(sides.legacy)) &&
    isSqliteStore(storePath(sides.target));
  const snapshots = {};
  const store = {
    applicable: storesComparable,
    compared: 0,
    identical: 0,
    skipped: [],
    differences: [],
  };
  return replay({
    legacy: apps.legacy.url,
    target: apps.target.url,
    files,
    around: async (which, run) => {
      let stop = async () => {};
      try {
        stop = await startManagedApp(sides[which], which, shared);
      } catch (error) {
        return [{ name: "start", error: String(error?.message ?? error) }];
      }
      try {
        const steps = await run();
        if (storesComparable) {
          try {
            snapshots[which] = snapshotSqlite(storePath(sides[which]));
          } catch (error) {
            snapshots[which] = { error: String(error?.message ?? error) };
          }
        }
        return steps;
      } finally {
        await stop();
      }
    },
    afterScenario: (scenario, norm) => {
      if (!storesComparable) return;
      const a = snapshots.legacy;
      const b = snapshots.target;
      if (!a || !b || a.error || b.error) {
        // Counted, so that an unread store can never look identical: the
        // studio and the exit code go by compared and identical.
        store.compared += 1;
        store.differences.push({
          scenario: scenario.name,
          table: "*",
          error: a?.error ?? b?.error ?? "no snapshot",
        });
        return;
      }
      const r = compareStores(a, b, {
        norm,
        ignoreColumns: apps.storeCompare?.ignoreColumns ?? [],
        tableMap: apps.storeCompare?.tableMap ?? {},
      });
      store.compared += r.compared;
      store.identical += r.identical;
      for (const sk of r.skipped) {
        if (!store.skipped.some((x) => x.table === sk.table))
          store.skipped.push(sk);
      }
      for (const d of r.differences)
        store.differences.push({ scenario: scenario.name, ...d });
    },
    freshData: isReset(apps, sides.legacy) && isReset(apps, sides.target),
    synthApplied:
      synthReaches(apps, sides.legacy) && synthReaches(apps, sides.target),
    store,
  });
}

/**
 * @param {{ legacy: string, target: string, files: string[],
 *   resetLegacy?: string, resetTarget?: string,
 *   around?: (which: "legacy" | "target", run: () => Promise<any[]>) => Promise<any[]>,
 *   freshData?: boolean }} options
 */
export async function replay({
  legacy,
  target,
  files,
  resetLegacy,
  resetTarget,
  around,
  freshData,
  afterScenario,
  synthApplied,
  store,
}) {
  const report = {
    version: VERSION,
    generatedAt: new Date().toISOString(),
    legacy,
    target,
    scenarios: 0,
    total: 0,
    identical: 0,
    legacyDataCases: 0,
    legacyDataIdentical: 0,
    synthDataCases: 0,
    synthDataIdentical: 0,
    synthApplied: Boolean(synthApplied),
    kind: "replay",
    /** Status codes the legacy app answered with, e.g. { "200": 9, "404": 2 }. */
    legacyStatuses: {},
    freshData: freshData ?? Boolean(resetLegacy && resetTarget),
    managedApps: Boolean(around),
    store: store ?? {
      applicable: false,
      compared: 0,
      identical: 0,
      skipped: [],
      differences: [],
    },
    /** @type {{ scenario: string, step: string, field: string, legacy: unknown, target: unknown }[]} */
    differences: [],
  };
  const scenarios = loadScenarios(files);
  for (const [index, file] of files.entries()) {
    const scenario = scenarios[index];
    report.scenarios += 1;
    progress(
      `[${index + 1}/${files.length}] ${scenario.name ?? file}: ${scenario.steps.length} step(s)`,
    );
    const wrap = around ?? ((_which, run) => run());
    const a = await wrap("legacy", async () => {
      await resetApp(resetLegacy, legacy);
      return runScenario(legacy, scenario);
    });
    const b = await wrap("target", async () => {
      await resetApp(resetTarget, target);
      return runScenario(target, scenario);
    });
    // A failed start yields one {name: "start", error} entry: every step of
    // that app then counts as unreachable.
    const align = (observed) => {
      const failed =
        observed.length === 1 && observed[0].name === "start"
          ? observed[0].error
          : null;
      return (scenario.steps ?? []).map((st, i) =>
        failed
          ? { name: st.name, error: failed }
          : (observed[i] ?? { name: st.name, error: "missing" }),
      );
    };
    const steps = align(a);
    const other = align(b);
    for (const step of steps) {
      if (typeof step.status === "number") {
        const key = String(step.status);
        report.legacyStatuses[key] = (report.legacyStatuses[key] ?? 0) + 1;
      }
    }
    steps.forEach((step, i) => {
      const diffs = diffStep(step, other[i]);
      report.total += 1;
      if (scenario.legacyData) report.legacyDataCases += 1;
      if (scenario.synthData) report.synthDataCases += 1;
      if (!diffs.length) {
        report.identical += 1;
        if (scenario.legacyData) report.legacyDataIdentical += 1;
        if (scenario.synthData) report.synthDataIdentical += 1;
      } else {
        for (const d of diffs)
          report.differences.push({
            scenario: scenario.name ?? file,
            step: step.name,
            ...d,
          });
      }
    });
    afterScenario?.(scenario, normaliser(scenario));
  }
  return report;
}

/* ───────────────────────────── REA lane ───────────────────────────── */

const REA_DEFAULT_CAPTURE = {
  at_end: ["dom", "url", "screenshot"],
  events: ["console", "page-errors", "network"],
};
const BROWSER_SCENARIO_KEYS = [
  "name",
  "start_url",
  "actions",
  "environment",
  "storage",
  "secrets",
  "capture",
];

const REA_NPX = "npx -y rea-agents@6.7.0";

/** The REA command for this machine: apps.rea.command, `rea` on PATH, or npx. */
export function resolveReaCommand(rea) {
  if (rea?.command) return rea.command;
  const probe = spawnSync("rea", ["--version"], {
    stdio: "ignore",
    shell: true,
    timeout: 30_000,
  });
  return probe.status === 0 ? "rea" : REA_NPX;
}

/** Raised when REA did not finish within its time limit. */
class CaptureTimeout extends Error {}

/**
 * Runs one REA command with a private temp folder and a time limit. REA
 * starts Chrome without a limit of its own and leaves it running when it is
 * killed; every browser process carries the temp folder in its arguments, so
 * exactly this run's browsers are ended afterwards.
 */
async function runRea(command, args, { cwd, timeoutMs = limits().capture }) {
  // Short on purpose: Chrome refuses to start when the path of its socket in
  // there is longer than 107 characters, and home folders can be deep.
  const base = tmpdir().length > 40 && existsSync("/tmp") ? "/tmp" : tmpdir();
  const tmp = mkdtempSync(join(base, "nme-"));
  try {
    // When memory runs out Linux must end the browser, not Neo's own server:
    // the whole backend went down for two minutes during a capture.
    const first =
      process.platform === "linux"
        ? "{ echo 1000 > /proc/self/oom_score_adj; } 2>/dev/null; "
        : "";
    const r = await runShell(
      `${first}${command} ${args.map((a) => `"${a}"`).join(" ")}`,
      {
        cwd,
        env: { ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp },
        timeoutMs,
      },
    );
    if (r.timedOut) {
      throw new CaptureTimeout(
        `rea ${args[0]}: not finished within ${timeoutMs / 1000}s; stopped`,
      );
    }
    let parsed = null;
    try {
      parsed = JSON.parse(r.stdout.trim());
    } catch {
      parsed = null;
    }
    if (!parsed || parsed.error || parsed.code) {
      const message =
        [parsed?.message, parsed?.details?.reason].filter(Boolean).join(" ") ||
        lastLines(r.stderr) ||
        `exit ${r.status} without an answer`;
      const issues = parsed?.details?.issues
        ? ` ${JSON.stringify(parsed.details.issues).slice(0, 600)}`
        : "";
      throw new Error(`rea ${args[0]}: ${message}${issues}`);
    }
    return parsed;
  } finally {
    for (const p of processTable()) {
      if (p.pid !== process.pid && p.args.includes(tmp)) {
        signal(p.pid, "SIGKILL");
      }
    }
    try {
      rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
    } catch {
      // A dying browser may still write there; the folder is only temporary.
    }
  }
}

/** Chrome/Chromium programs on this machine, the likeliest first. */
export function findBrowsers(home = homedir()) {
  const cache = (dir, ...tails) => {
    try {
      return readdirSync(dir)
        .filter((d) => /^chromium/.test(d))
        .sort()
        .reverse()
        .flatMap((d) => tails.map((t) => join(dir, d, t)));
    } catch {
      return [];
    }
  };
  return [
    // The Debian program itself; /usr/bin/chromium is a script around it.
    "/usr/lib/chromium/chromium",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/google-chrome",
    "/opt/google/chrome/chrome",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    ...cache(
      join(home, ".cache/ms-playwright"),
      "chrome-linux/chrome",
      "chrome-linux64/chrome",
      "chrome-linux/headless_shell",
    ),
  ].filter((path) => existsSync(path));
}

const LIGHT_BROWSER = ".neome/bin/browser";
const BROWSER_NOTE = ".neome/rea-browser.json";

/**
 * A small launcher around a browser for bare servers: no D-Bus (Chrome waits
 * for a bus that is not there), no GPU, no use of a tiny /dev/shm.
 */
function lightBrowser(root, executable) {
  const path = resolve(root, LIGHT_BROWSER);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    `#!/bin/sh\n# Written by Neo ME: starts the browser with what a small server can offer.\nexport DBUS_SESSION_BUS_ADDRESS=disabled:\nexec "${executable}" --disable-gpu --disable-dev-shm-usage --no-first-run --disable-extensions "$@"\n`,
    { mode: 0o755 },
  );
  return path;
}

/** Opens one tiny page of the harness's own through REA. */
async function openTestPage(rea, root) {
  const server = createServer((_req, res) => {
    res.setHeader("content-type", "text/html");
    res.end("<!doctype html><title>check</title><h1>browser check</h1>");
  });
  await new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", done);
  });
  const base = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}`;
  const input = join(mkdtempSync(join(tmpdir(), "nme-check-")), "input.json");
  try {
    writeFileSync(
      input,
      JSON.stringify({
        start_url: { url: `${base}/` },
        actions: [
          {
            step_id: "open",
            action: "goto",
            destination: { url: `${base}/` },
            wait_until: "load",
          },
        ],
        browser: {
          mode: "launch",
          executable_path: rea.executable_path,
          headless: true,
        },
        capture: { at_end: ["dom", "url"], events: ["console"] },
      }),
    );
    await runRea(
      rea.command,
      ["capture-browser-scenario", input, "--format", "json"],
      { cwd: root, timeoutMs: limits().browserCheck },
    );
  } finally {
    rmSync(dirname(input), { recursive: true, force: true });
    server.closeAllConnections?.();
    server.close();
  }
}

const MAX_BROWSER_ATTEMPTS = 5;
/** Crashes are quick to try again; these cost minutes each. */
const MAX_SLOW_ATTEMPTS = 2;
/** Below this the plain browser is not tried first (Linux only). */
const LOW_MEMORY_MB = 700;

/** Memory programs can still get, in MB; null where Linux does not tell. */
function freeMemoryMb() {
  try {
    const kb = /^MemAvailable:\s+(\d+)/m.exec(
      readFileSync("/proc/meminfo", "utf8"),
    )?.[1];
    return kb ? Math.round(Number(kb) / 1024) : null;
  } catch {
    return null;
  }
}

/**
 * Finds a browser REA can really drive here, before any app is started: the
 * one apps.json names, then the ones installed, each as it is and then
 * through the light launcher. Bounded, so a machine that cannot run a
 * browser says so within minutes instead of stalling every scenario.
 */
export async function findWorkingBrowser(rea, root) {
  const given = rea.executable_path;
  const programs = [...new Set([given, ...findBrowsers()])].filter(
    (path) => path && existsSync(path),
  );
  const attempts = [];
  if (given && !existsSync(given)) {
    attempts.push({ browser: given, error: "no such file", seconds: 0 });
  }
  let known = null;
  try {
    known = JSON.parse(readFileSync(resolve(root, BROWSER_NOTE), "utf8"));
  } catch {
    known = null;
  }
  const candidates = programs
    .flatMap((program) => [
      { program, light: false },
      { program, light: true },
    ])
    // What worked last time first; a stable sort keeps the rest in order.
    .sort(
      (a, b) =>
        Number(b.program === known?.program && b.light === known?.light) -
        Number(a.program === known?.program && a.light === known?.light),
    );
  const free = freeMemoryMb();
  if (free !== null && free < LOW_MEMORY_MB) {
    progress(`only ${free} MB of memory is free: the browser will be slow`);
    if (!known) candidates.sort((a, b) => Number(b.light) - Number(a.light));
  }
  let slow = 0;
  const commands = [...new Set([rea.command, resolveReaCommand(null)])];
  for (const command of commands) {
    for (const { program, light } of candidates) {
      if (attempts.length >= MAX_BROWSER_ATTEMPTS || slow >= MAX_SLOW_ATTEMPTS)
        break;
      const executable = light ? lightBrowser(root, program) : program;
      const label = `${program}${light ? " (light launcher)" : ""}`;
      progress(`browser check: ${label}`);
      const began = Date.now();
      try {
        await openTestPage({ command, executable_path: executable }, root);
        writeFileSync(
          resolve(root, BROWSER_NOTE),
          JSON.stringify({ program, light }),
        );
        return { command, executable_path: executable, label, attempts };
      } catch (error) {
        if (error instanceof CaptureTimeout) slow += 1;
        attempts.push({
          browser: label,
          error: `${error?.message ?? error}${free === null ? "" : ` (${free} MB of memory was free)`}`,
          seconds: Math.round((Date.now() - began) / 1000),
        });
      }
    }
  }
  if (!attempts.length) {
    attempts.push({
      browser: "none",
      error: "no Chrome or Chromium is installed on this machine",
      seconds: 0,
    });
  }
  return { command: rea.command, executable_path: null, label: null, attempts };
}

/** Problems with one parity/browser scenario file. */
export function validateBrowserScenario(scenario, file) {
  const errors = [];
  if (!scenario || typeof scenario !== "object" || Array.isArray(scenario)) {
    return [
      `${file}: a browser scenario is an object { "name", "start_url", "actions" }`,
    ];
  }
  for (const key of Object.keys(scenario)) {
    if (!BROWSER_SCENARIO_KEYS.includes(key)) {
      errors.push(
        `${file}: unknown key "${key}" (allowed: ${BROWSER_SCENARIO_KEYS.join(", ")}); the harness adds "browser" itself`,
      );
    }
  }
  const url = scenario.start_url?.url;
  if (typeof url !== "string" || !url.startsWith("{{BASE}}")) {
    errors.push(
      `${file}: start_url.url must start with {{BASE}} (the app origin)`,
    );
  }
  if (!Array.isArray(scenario.actions) || scenario.actions.length === 0) {
    errors.push(
      `${file}: "actions" must be a non-empty list of REA browser actions`,
    );
  } else {
    scenario.actions.forEach((a, i) => {
      if (typeof a?.step_id !== "string" || typeof a?.action !== "string") {
        errors.push(`${file} action ${i + 1}: needs "step_id" and "action"`);
      }
      const dest = a?.destination?.url;
      if (
        a?.action === "goto" &&
        (typeof dest !== "string" || !dest.startsWith("{{BASE}}"))
      ) {
        errors.push(
          `${file} action ${i + 1}: goto destination.url must start with {{BASE}}`,
        );
      }
    });
  }
  return errors;
}

function loadBrowserScenarios(files) {
  const errors = [];
  const out = files.map((file) => {
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      errors.push(`${file}: not valid JSON (${error.message})`);
      return null;
    }
    errors.push(...validateBrowserScenario(parsed, file));
    return parsed;
  });
  if (!files.length)
    errors.push("no browser scenario files found (parity/browser/*.json)");
  if (errors.length) throw new Error(errors.join("\n"));
  return out;
}

function substituteBase(value, base) {
  if (typeof value === "string") return value.split("{{BASE}}").join(base);
  if (Array.isArray(value)) return value.map((v) => substituteBase(v, base));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, substituteBase(v, base)]),
    );
  }
  return value;
}

/**
 * Servers differ in response header names (Werkzeug vs Express) and nobody
 * sees them; everything else in the capture stays REA's own. Recorded in the
 * report as harnessNormalization.
 */
export function stripResponseHeaderNames(normalized) {
  const copy = JSON.parse(JSON.stringify(normalized));
  for (const item of copy?.events?.items ?? []) {
    if (item.kind === "response" && Array.isArray(item.header_names)) {
      item.header_names = [];
    }
  }
  return copy;
}

/**
 * The same app on another origin. A start command that names its port
 * instead of reading $PORT gets the number replaced, or it would come up on
 * its own port and never answer on the shared one.
 */
export function onPort(side, origin) {
  const from = new URL(side.url).port;
  const { port } = new URL(origin);
  if (!from || !port || from === port) return { ...side, url: origin };
  const own = new RegExp(`(?<!\\d)${from}(?!\\d)`, "g");
  return {
    ...side,
    url: origin,
    start: side.start.replace(own, port),
    ...(side.env
      ? {
          env: Object.fromEntries(
            Object.entries(side.env).map(([k, v]) => [
              k,
              String(v).replace(own, port),
            ]),
          ),
        }
      : {}),
  };
}

async function captureSide(
  side,
  which,
  { shared, rea, scenario, name, origin, outDir },
) {
  const base = origin;
  const started = await startManagedApp(onPort(side, base), which, shared);
  try {
    const input = {
      ...substituteBase(
        Object.fromEntries(
          Object.entries(scenario).filter(([k]) => k !== "name"),
        ),
        base,
      ),
      browser: {
        mode: "launch",
        executable_path: rea.executable_path,
        headless: true,
      },
      capture: scenario.capture ?? REA_DEFAULT_CAPTURE,
    };
    const tmp = join(
      tmpdir(),
      `neome-rea-${process.pid}-${name}-${which}.json`,
    );
    writeFileSync(tmp, JSON.stringify(input));
    try {
      const evidence = await runRea(
        rea.command,
        ["capture-browser-scenario", tmp, "--format", "json"],
        {
          cwd: shared.root,
        },
      );
      writeFileSync(
        join(outDir, `${name}-${which}.evidence.json`),
        `${JSON.stringify(evidence)}\n`,
      );
      const normalized = stripResponseHeaderNames(evidence.normalized_result);
      const normalizedPath = join(outDir, `${name}-${which}.json`);
      writeFileSync(normalizedPath, `${JSON.stringify(normalized)}\n`);
      return {
        evidenceId: evidence.evidence_id,
        normalizedPath,
        completeness: normalized.completeness,
      };
    } finally {
      rmSync(tmp, { force: true });
    }
  } finally {
    await started();
  }
}

const MAX_STALLS = 2;

/**
 * Captures every parity/browser scenario with REA against the legacy app and
 * the target (or the legacy app again, for characterization) on the same
 * port, and compares them with REA.
 */
export async function reaLane({
  apps,
  files,
  root = process.cwd(),
  characterize: selfCheck = false,
}) {
  const errors = validateApps(apps, { needTarget: !selfCheck });
  if (errors.length) throw new Error(errors.join("\n"));
  if (apps.rea?.not_applicable) {
    throw new Error(
      'apps.json says "rea": {"not_applicable"}: there is no browser check to run',
    );
  }
  const asked = {
    executable_path: apps.rea?.executable_path,
    command: resolveReaCommand(apps.rea),
  };
  const scenarios = loadBrowserScenarios(files);
  const shared = { root, fixture: apps.fixture, synthSql: apps.synth?.sql };
  const outDir = resolve(root, ".neome/rea");
  mkdirSync(outDir, { recursive: true });
  const { origin } = new URL(apps.legacy.url);
  const rightSide = selfCheck ? apps.legacy : apps.target;
  /** @type {{ version: number, kind: string, generatedAt: string, tool: string, legacy: string, target: string | null, scenarios: number, unchanged: number, freshData: boolean, synthApplied: boolean, blocked: { reason: string, attempts: { browser: string, error: string, seconds: number }[] } | null, harnessNormalization: string[], results: { scenario: string, status: string, error?: string, alignment?: unknown, evidence: Record<string, string>, changed: { step: string | null, artifact: string, status: string, reason?: string | null }[] }[] }} */
  const report = {
    version: VERSION,
    kind: selfCheck ? "rea-characterize" : "rea",
    generatedAt: new Date().toISOString(),
    tool: asked.command,
    legacy: apps.legacy.url,
    target: selfCheck ? null : apps.target.url,
    scenarios: 0,
    unchanged: 0,
    freshData: isReset(apps, apps.legacy) && isReset(apps, rightSide),
    synthApplied:
      synthReaches(apps, apps.legacy) && synthReaches(apps, rightSide),
    blocked: null,
    harnessNormalization: ["drop_response_header_names"],
    results: [],
  };
  const checkBrowser = async () => {
    const found = await findWorkingBrowser(asked, root);
    if (!found.executable_path) {
      report.blocked = {
        reason: "no_working_browser",
        attempts: found.attempts,
      };
    }
    return found;
  };
  let rea = await checkBrowser();
  if (!report.blocked) progress(`browser check: ${rea.label} works`);
  let stalls = 0;
  for (const [index, file] of files.entries()) {
    const scenario = scenarios[index];
    const name = `${String(index + 1).padStart(2, "0")}_${(scenario.name ?? file).replace(/[^\w.-]+/g, "_")}`;
    report.scenarios += 1;
    if (report.blocked || stalls >= MAX_STALLS) {
      report.results.push({
        scenario: scenario.name ?? file,
        status: "not_run",
        error: report.blocked
          ? "no browser works on this machine"
          : `skipped after ${stalls} captures in a row hung`,
        changed: [],
        evidence: {},
      });
      continue;
    }
    progress(`[${index + 1}/${files.length}] ${scenario.name ?? file}`);
    /** @type {(typeof report.results)[number]} */
    const entry = {
      scenario: scenario.name ?? file,
      status: "error",
      changed: [],
      evidence: {},
    };
    try {
      const left = await captureSide(apps.legacy, "legacy", {
        shared,
        rea,
        scenario,
        name,
        origin,
        outDir,
      });
      const right = await captureSide(
        rightSide,
        selfCheck ? "legacy2" : "target",
        { shared, rea, scenario, name, origin, outDir },
      );
      entry.evidence = { legacy: left.evidenceId, target: right.evidenceId };
      const compare = await runRea(
        rea.command,
        [
          "compare-web-captures",
          left.normalizedPath,
          right.normalizedPath,
          "--format",
          "json",
        ],
        { cwd: root },
      );
      writeFileSync(
        join(outDir, `${name}-compare.json`),
        `${JSON.stringify(compare)}\n`,
      );
      entry.evidence.compare = compare.evidence_id;
      const verdict = compare.normalized_result;
      entry.status = verdict.overall_status;
      entry.alignment = verdict.alignment;
      for (const step of verdict.steps ?? []) {
        for (const diff of step.artifact_diffs ?? []) {
          if (diff.status !== "unchanged") {
            entry.changed.push({
              step: step.step_id,
              artifact: diff.artifact,
              status: diff.status,
              reason: diff.reason,
            });
          }
        }
      }
      for (const f of verdict.alignment?.failures ?? []) {
        entry.changed.push({
          step: f.step_id,
          artifact: "alignment",
          status: f.code,
          reason: f.reason,
        });
      }
      if (entry.status === "unchanged") report.unchanged += 1;
      stalls = 0;
    } catch (error) {
      entry.error = String(error?.message ?? error);
      if (error instanceof CaptureTimeout) {
        stalls += 1;
        // The machine or the scenario? Its own page tells them apart.
        rea = await checkBrowser();
        if (!report.blocked) {
          entry.error +=
            ". The browser itself works, so this scenario waits for something that never comes: check its locators and waits, and that the page finishes loading.";
        }
      } else stalls = 0;
    }
    report.results.push(entry);
  }
  return report;
}

function finishRea(report, reportPath) {
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  for (const r of report.results) {
    const head = `${r.status.toUpperCase().padEnd(9)} ${r.scenario}`;
    console.log(r.error ? `${head}\n  ${r.error}` : head);
    for (const c of r.changed.slice(0, 20)) {
      console.log(
        `  ${c.step ?? "-"} [${c.artifact}] ${c.status}${c.reason ? `: ${c.reason}` : ""}`,
      );
    }
  }
  if (report.blocked) {
    for (const a of report.blocked.attempts)
      console.log(`  tried ${a.browser} (${a.seconds}s): ${a.error}`);
    console.log(
      `\nBROWSER CHECK BLOCKED: no browser on this machine can be driven, tested with a page of the harness's own. This is the machine, not the app or your scenarios. Do not debug it, install browsers, write wrappers or read REA's source: the verdict is in ${reportPath} and the studio reads it. Report the step as done now; the studio decides what happens to the browser check.`,
    );
    process.exit(3);
  }
  console.log(
    `\n${report.unchanged}/${report.scenarios} browser scenario(s) unchanged under REA. Report: ${reportPath}`,
  );
  process.exit(
    report.scenarios > 0 && report.unchanged === report.scenarios ? 0 : 1,
  );
}

async function main() {
  progress = (line) => console.log(line);
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(name, () => {
      killRunning();
      process.exit(130);
    });
  }
  // Also on the ways out that skip the clean-up (an exit, a crash).
  process.on("exit", killRunning);
  const args = parseArgs(process.argv.slice(2));
  if (!args.apps && !args.legacy && existsSync("parity/apps.json")) {
    args.apps = "parity/apps.json";
  }
  if (args.rea) {
    const apps = JSON.parse(
      readFileSync(args.apps ?? "parity/apps.json", "utf8"),
    );
    const files = scenarioFiles(
      args.paths.length ? args.paths : ["parity/browser"],
    );
    const report = await reaLane({
      apps,
      files,
      characterize: Boolean(args.characterize),
    });
    return finishRea(
      report,
      args.report === ".neome/replay-report.json"
        ? args.characterize
          ? ".neome/rea-characterize-report.json"
          : ".neome/rea-report.json"
        : args.report,
    );
  }
  if (args.characterize) {
    const apps = JSON.parse(
      readFileSync(args.apps ?? "parity/apps.json", "utf8"),
    );
    const files = scenarioFiles(args.paths);
    const report = await characterize({ apps, files });
    return finish(
      report,
      args.report === ".neome/replay-report.json"
        ? ".neome/characterize-report.json"
        : args.report,
    );
  }
  if (args.apps) {
    const apps = JSON.parse(readFileSync(args.apps, "utf8"));
    const files = scenarioFiles(args.paths);
    const report = await replayManaged({ apps, files });
    return finish(report, args.report);
  }
  if (!args.legacy || !args.target) {
    console.error(
      "Need --legacy and --target base URLs (or PARITY_LEGACY / PARITY_TARGET).",
    );
    process.exit(2);
  }
  if (
    resolve(args.legacy) === resolve(args.target) ||
    args.legacy === args.target
  ) {
    console.error("--legacy and --target must be two different running apps.");
    process.exit(2);
  }
  const files = scenarioFiles(args.paths);
  const report = await replay({
    legacy: args.legacy,
    target: args.target,
    files,
    resetLegacy: args.resetLegacy,
    resetTarget: args.resetTarget,
  });
  return finish(report, args.report);
}

function finish(report, reportPath) {
  const args = { report: reportPath };
  mkdirSync(dirname(args.report), { recursive: true });
  writeFileSync(args.report, `${JSON.stringify(report, null, 2)}\n`);
  for (const d of report.differences.slice(0, 80)) {
    console.log(
      `DIFF ${d.scenario} > ${d.step} [${d.field}]\n  legacy: ${d.legacy}\n  target: ${d.target}`,
    );
  }
  for (const d of (report.store?.differences ?? []).slice(0, 20)) {
    console.log(
      `STORE DIFF ${d.scenario} > ${d.table}: ${d.error ?? `legacy ${d.legacyRows} rows, target ${d.targetRows} rows`}`,
    );
    for (const r of d.onlyLegacy ?? [])
      console.log(`  only legacy: ${r.slice(0, 300)}`);
    for (const r of d.onlyTarget ?? [])
      console.log(`  only target: ${r.slice(0, 300)}`);
  }
  const store = report.store?.applicable
    ? `; store tables identical ${report.store.identical}/${report.store.compared}` +
      (report.store.skipped.length
        ? ` (skipped: ${report.store.skipped.map((s) => s.table).join(", ")})`
        : "")
    : "";
  console.log(
    `\n${report.identical}/${report.total} steps identical across ${report.scenarios} scenario(s); ` +
      `legacy-data steps ${report.legacyDataIdentical}/${report.legacyDataCases}; synth-data steps ${report.synthDataIdentical}/${report.synthDataCases}${store}. Report: ${args.report}`,
  );
  const storeOk =
    !report.store?.applicable ||
    report.store.identical === report.store.compared;
  process.exit(
    report.total > 0 && report.identical === report.total && storeOk ? 0 : 1,
  );
}

if (
  import.meta.url === `file://${process.argv[1]}` ||
  process.argv[1]?.endsWith("replay.mjs")
) {
  main().catch((error) => {
    console.error(error?.message ?? error);
    process.exit(2);
  });
}
