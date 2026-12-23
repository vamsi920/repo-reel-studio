#!/usr/bin/env node
/**
 * Starts and stops each person's private stack on a shared agent server.
 *
 * Runs as root because it creates Unix users, so it does very little: it
 * listens on a Unix socket only the gateway can open, and accepts a tenant id
 * and nothing else (no paths, no commands). Everything that faces the network
 * is in gateway.mjs, which runs as its own unprivileged user.
 */
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  chownSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer as createTcpServer } from "node:net";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

import { MemoryGuard } from "./memory-guard.mjs";
import {
  OWNER_TENANT,
  isTenantId,
  listeningUid,
  maxTenants,
  tenantEnv,
  tenantRecord,
} from "./tenants.mjs";

const log = (...args) => console.log("[agent-access]", ...args);

const APP_DIR = "/opt/agent-canvas";
const OWNER_USER = "openhands";
const OWNER_HOME = "/home/openhands";
const GATEWAY_USER = "neo-gateway";
const GATEWAY_UID = 19999;
const SOCKET_DIR = "/run/neo";
const READY_TIMEOUT_MS = 180_000;
const STOP_GRACE_MS = 10_000;

/** What the gateway needs, and nothing a tenant's stack may hold. */
const GATEWAY_SETTINGS = [
  "PORT",
  "NEODEVEX_APP_URL",
  "NEO_PUBLIC_URL",
  "NEO_APP_ORIGINS",
  "NEO_OWNER_EMAILS",
  "NEO_ACCESS_EMAILS",
  "NEO_LLM_GATEWAY_TOKEN",
  "NEO_LLM_GATEWAY_URL",
  "SUPABASE_URL",
  "SUPABASE_PUBLISHABLE_KEY",
  "AGENT_BRIDGE_API_KEY",
];

function idOf(flag, user) {
  return Number(execFileSync("id", [flag, user], { encoding: "utf8" }));
}

function ensureUser(name, uid, home) {
  try {
    if (idOf("-u", name) === uid) return;
  } catch {
    /* not created yet: /etc/passwd is on the container's throwaway disk */
  }
  execFileSync("groupadd", ["--gid", String(uid), name]);
  execFileSync("useradd", [
    "--no-create-home",
    "--no-log-init",
    "--uid",
    String(uid),
    "--gid",
    String(uid),
    "--home-dir",
    home,
    "--shell",
    "/bin/bash",
    name,
  ]);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createTcpServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function pickPorts() {
  const [entry, agentServer, automation, agentops] = await Promise.all([
    freePort(),
    freePort(),
    freePort(),
    freePort(),
  ]);
  return { entry, agentServer, automation, agentops };
}

/** Every process of a user, including ones an agent left in the background. */
function killUser(uid, signal) {
  for (const entry of readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      if (statSync(`/proc/${entry}`).uid === uid) {
        process.kill(Number(entry), signal);
      }
    } catch {
      /* already gone */
    }
  }
}

/**
 * The volume holds the owner's data at its top level, as it always has. Root
 * takes the top folder with the sticky bit, so the owner's stack can still
 * add files there but nobody can rename `tenants` or look into another
 * account's folder. Runs before any stack starts.
 */
export function prepareVolume(volume, ownerUid, ownerGid) {
  mkdirSync(volume, { recursive: true });
  for (const name of readdirSync(volume)) {
    if (name === "tenants" || name === "lost+found") continue;
    const file = path.join(volume, name);
    const info = lstatSync(file);
    if (info.isSymbolicLink()) continue;
    if (info.uid === 0) chownSync(file, ownerUid, ownerGid);
    chmodSync(file, info.mode & 0o770);
  }
  chownSync(volume, 0, ownerGid);
  chmodSync(volume, 0o1771);
  const tenants = path.join(volume, "tenants");
  mkdirSync(tenants, { recursive: true });
  chownSync(tenants, 0, 0);
  chmodSync(tenants, 0o711);
  return tenants;
}

export class Supervisor {
  constructor({ env = process.env, volume = `${OWNER_HOME}/.openhands` } = {}) {
    this.env = env;
    this.volume = volume;
    this.running = new Map();
    this.starting = new Map();
    const memory = /^MemTotal:\s+(\d+)/m.exec(
      readFileSync("/proc/meminfo", "utf8"),
    );
    this.max = maxTenants(env, Number(memory?.[1] ?? 0));
    const names = `${APP_DIR}/image-env-names`;
    this.imageNames = existsSync(names)
      ? readFileSync(names, "utf8").split("\n").filter(Boolean)
      : [];
  }

  prepare() {
    chmodSync(OWNER_HOME, 0o711);
    this.tenantsDir = prepareVolume(
      this.volume,
      idOf("-u", OWNER_USER),
      idOf("-g", OWNER_USER),
    );
    this.registryFile = path.join(this.tenantsDir, "registry.json");
    this.registry = existsSync(this.registryFile)
      ? JSON.parse(readFileSync(this.registryFile, "utf8"))
      : { tenants: {} };
    tenantRecord(this.registry, OWNER_TENANT);
    this.save();
  }

  save() {
    const temporary = `${this.registryFile}.new`;
    writeFileSync(temporary, JSON.stringify(this.registry, null, 2), {
      mode: 0o600,
    });
    renameSync(temporary, this.registryFile);
  }

  account(id) {
    const record = tenantRecord(this.registry, id);
    this.save();
    if (id === OWNER_TENANT) {
      return {
        record,
        user: OWNER_USER,
        uid: idOf("-u", OWNER_USER),
        gid: idOf("-g", OWNER_USER),
        home: OWNER_HOME,
      };
    }
    const home = path.join(this.tenantsDir, record.slug);
    const user = `neo-${record.uid}`;
    ensureUser(user, record.uid, home);
    if (!existsSync(home)) {
      mkdirSync(home, { mode: 0o700 });
      chownSync(home, record.uid, record.uid);
    }
    return { record, user, uid: record.uid, gid: record.uid, home };
  }

  describe(id) {
    const stack = this.running.get(id);
    const record = this.registry.tenants[id];
    if (!stack || !record) return { id, status: "stopped" };
    // Checked on every answer, not only at start: see listeningUid.
    const ready = listeningUid(stack.ports.entry) === stack.uid;
    return {
      id,
      status: ready ? "ready" : "starting",
      ...(ready ? { port: stack.ports.entry, key: record.key } : {}),
      slug: record.slug,
      uid: stack.uid,
      ownPorts: Object.values(stack.ports),
      llmKey: record.llmKey,
      startedAt: stack.startedAt,
    };
  }

  ensure(id) {
    if (!isTenantId(id)) throw new Error("Not a tenant id");
    if (this.running.has(id)) return this.describe(id);
    if (!this.starting.has(id)) {
      if (this.running.size + this.starting.size >= this.max) {
        return { id, status: "full" };
      }
      this.starting.set(
        id,
        this.start(id)
          .catch((error) => log(`could not start a stack: ${error.message}`))
          .finally(() => this.starting.delete(id)),
      );
    }
    return { id, status: "starting" };
  }

  async start(id) {
    const { record, user, uid, gid, home } = this.account(id);
    const ports = await pickPorts();
    const env = tenantEnv({
      id,
      record,
      home,
      user,
      ports,
      env: this.env,
      imageNames: this.imageNames,
    });
    // --no-new-privs turns sudo and every other setuid program off for this
    // stack and whatever its agents start; no extra groups, no capabilities.
    const child = spawn(
      "setpriv",
      [
        `--reuid=${uid}`,
        `--regid=${gid}`,
        "--clear-groups",
        "--no-new-privs",
        "--inh-caps=-all",
        "--bounding-set=-all",
        "--",
        "/bin/bash",
        "-c",
        `echo 0 > /proc/self/oom_score_adj; umask 077; mkdir -p "$TMPDIR"; exec ${APP_DIR}/entrypoint.sh`,
      ],
      {
        // The owner keeps the working folder the server always had.
        cwd: id === OWNER_TENANT ? process.cwd() : home,
        env,
        stdio: ["ignore", "inherit", "inherit"],
      },
    );
    const stack = { child, uid, ports, startedAt: Date.now() };
    this.running.set(id, stack);
    child.on("error", (error) => log(`stack error: ${error.message}`));
    child.on("exit", (code) => {
      log(`stack of uid ${uid} exited (${code})`);
      if (this.running.get(id) === stack) this.running.delete(id);
      killUser(uid, "SIGKILL");
    });
    setTimeout(() => {
      if (
        this.running.get(id) === stack &&
        this.describe(id).status !== "ready"
      ) {
        log(`stack of uid ${uid} did not become ready; stopping it`);
        void this.stop(id);
      }
    }, READY_TIMEOUT_MS).unref();
    log(`started a stack as uid ${uid}`);
  }

  async stop(id) {
    const stack = this.running.get(id);
    if (!stack) return;
    killUser(stack.uid, "SIGTERM");
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        killUser(stack.uid, "SIGKILL");
        resolve();
      }, STOP_GRACE_MS);
      stack.child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  keep(id, keepRunning) {
    const record = this.registry.tenants[id];
    if (!record || id === OWNER_TENANT) return;
    if (record.keepRunning === keepRunning) return;
    record.keepRunning = keepRunning;
    this.save();
  }

  /** People whose stack must run with nobody signed in (schedules). */
  startKept() {
    for (const [id, record] of Object.entries(this.registry.tenants)) {
      if (record.keepRunning) this.ensure(id);
    }
  }

  handle(request) {
    const { command, id } = request;
    if (command === "list") {
      return { stacks: [...this.running.keys()].map((t) => this.describe(t)) };
    }
    if (!isTenantId(id)) throw new Error("Not a tenant id");
    if (command === "ensure") return this.ensure(id);
    if (command === "keep") {
      this.keep(id, request.keepRunning === true);
      return {};
    }
    if (command === "stop" && id !== OWNER_TENANT) {
      void this.stop(id);
      return {};
    }
    throw new Error("Unknown command");
  }
}

function serve(supervisor, socketFile) {
  const server = createHttpServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 4096) req.destroy();
    });
    req.on("end", () => {
      let status = 200;
      let answer;
      try {
        answer = supervisor.handle(JSON.parse(body));
      } catch (error) {
        status = 400;
        answer = { error: error.message };
      }
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(answer));
    });
  });
  return new Promise((resolve) => {
    server.listen(socketFile, () => {
      chownSync(socketFile, 0, GATEWAY_UID);
      chmodSync(socketFile, 0o660);
      resolve(server);
    });
  });
}

function startGateway(env, socketFile, cookieSecret) {
  const gatewayEnv = {
    PATH: env.PATH,
    HOME: "/nonexistent",
    NEO_SUPERVISOR_SOCKET: socketFile,
    NEO_COOKIE_SECRET: cookieSecret,
  };
  for (const name of GATEWAY_SETTINGS) {
    if (env[name] !== undefined) gatewayEnv[name] = env[name];
  }
  return spawn(
    "setpriv",
    [
      `--reuid=${GATEWAY_UID}`,
      `--regid=${GATEWAY_UID}`,
      "--clear-groups",
      "--no-new-privs",
      "--bounding-set=-all",
      "--",
      "node",
      `${APP_DIR}/scripts/agent-access/gateway.mjs`,
    ],
    { env: gatewayEnv, stdio: ["ignore", "inherit", "inherit"] },
  );
}

async function main() {
  const supervisor = new Supervisor();
  ensureUser(GATEWAY_USER, GATEWAY_UID, "/nonexistent");
  supervisor.prepare();
  new MemoryGuard({
    stacks: () =>
      [...supervisor.running.values()].map(({ uid, child }) => ({
        uid,
        pid: child.pid,
      })),
    log,
  }).start();
  mkdirSync(SOCKET_DIR, { recursive: true, mode: 0o711 });
  const socketFile = path.join(SOCKET_DIR, "supervisor.sock");
  rmSync(socketFile, { force: true });
  await serve(supervisor, socketFile);

  let stopping = false;
  let gateway;
  // Constant across gateway restarts, new on every boot.
  const cookieSecret = randomBytes(32).toString("hex");
  const runGateway = () => {
    gateway = startGateway(process.env, socketFile, cookieSecret);
    gateway.on("exit", (code) => {
      if (stopping) return;
      log(`gateway exited (${code}); restarting`);
      setTimeout(runGateway, 1000);
    });
  };
  runGateway();

  supervisor.startKept();
  setInterval(() => supervisor.startKept(), 15_000);
  log(`room for ${supervisor.max} people at once`);

  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    gateway.kill("SIGTERM");
    await Promise.all(
      [...supervisor.running.keys()].map((id) => supervisor.stop(id)),
    );
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error("[agent-access]", error.message);
    process.exit(1);
  });
}
