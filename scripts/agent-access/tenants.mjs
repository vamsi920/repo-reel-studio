/**
 * Who gets which account on a shared agent server, and what that account's
 * processes may see. Pure apart from reading /proc; used by supervisor.mjs.
 *
 * A "tenant" is one person's private stack: its own Unix user, home folder,
 * processes, ports and keys. The "owner" tenant is the data that was on the
 * server before access became per person.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

export const OWNER_TENANT = "owner";
/** Below the range Debian gives ordinary users and above system accounts. */
export const FIRST_TENANT_UID = 20001;
/** What one idle stack (agent server, automation, two node sidecars) holds. */
export const TENANT_MEMORY_KB = 800_000;
export const RESERVED_MEMORY_KB = 300_000;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function isTenantId(value) {
  return (
    value === OWNER_TENANT || (typeof value === "string" && UUID.test(value))
  );
}

const secret = () => randomBytes(32).toString("hex");

/** The registry entry for a tenant, created on first use. */
export function tenantRecord(registry, id) {
  if (!isTenantId(id)) throw new Error("Not a tenant id");
  const existing = registry.tenants[id];
  if (existing) return existing;
  const uids = Object.values(registry.tenants).map((t) => t.uid ?? 0);
  const record = {
    // The owner keeps the image's `openhands` account, so files already on the
    // volume stay theirs.
    uid:
      id === OWNER_TENANT ? null : Math.max(FIRST_TENANT_UID - 1, ...uids) + 1,
    // In webhook URLs, so it must not be guessable or reveal the user id.
    slug: randomBytes(12).toString("hex"),
    key: secret(),
    llmKey: secret(),
    keepRunning: id === OWNER_TENANT,
  };
  // The registry is the supervisor's own state, saved by the caller.
  // eslint-disable-next-line no-param-reassign
  registry.tenants[id] = record;
  return record;
}

export function maxTenants(env, memoryKb) {
  const configured = Number.parseInt(env.NEO_MAX_TENANTS ?? "", 10);
  if (configured > 0) return configured;
  return Math.max(
    1,
    Math.floor((memoryKb - RESERVED_MEMORY_KB) / TENANT_MEMORY_KB),
  );
}

/** Deployment settings every stack may read. Nothing here is a secret. */
const SHARED_SETTINGS = [
  "LANG",
  "LC_ALL",
  "TZ",
  "NEODEVEX_APP_URL",
  "AUTOMATION_RUN_RETENTION_DAYS",
  "NEODEVEX_MAX_CONCURRENT_RUNS",
  "AUTOMATION_SCHEDULER_INTERVAL_SECONDS",
  "AUTOMATION_DISPATCHER_INTERVAL_SECONDS",
  "VITE_DO_NOT_TRACK",
  "DO_NOT_TRACK",
];

/** Never handed to a stack, not even when NEO_OWNER_ENV names it. */
const NEVER_PASSED = new Set([
  "LOCAL_BACKEND_API_KEY",
  "SESSION_API_KEY",
  "OH_SESSION_API_KEYS_0",
  "OPENHANDS_AUTOMATION_API_KEY",
  "AUTOMATION_LOCAL_API_KEY",
  "AUTOMATION_AGENT_SERVER_API_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "NEO_LLM_GATEWAY_TOKEN",
  "AGENT_BRIDGE_API_KEY",
  "NEO_COOKIE_SECRET",
  "AUTOMATION_BASE_URL",
  "NEO_MULTI_USER",
]);

/**
 * A stack's whole environment, built from nothing. `imageNames` are the
 * variables baked into the image (recorded at build time, before any host
 * secret exists), so a secret added to the host later is never passed on by
 * accident.
 */
export function tenantEnv({ id, record, home, user, ports, env, imageNames }) {
  const ownerNames =
    id === OWNER_TENANT
      ? ["OH_SECRET_KEY", ...(env.NEO_OWNER_ENV ?? "").split(/[\s,]+/)]
      : [];
  const passed = {};
  for (const name of [...imageNames, ...SHARED_SETTINGS, ...ownerNames]) {
    if (name && env[name] !== undefined && !NEVER_PASSED.has(name)) {
      passed[name] = env[name];
    }
  }
  return {
    ...passed,
    PATH: env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
    HOME: home,
    USER: user,
    LOGNAME: user,
    SHELL: "/bin/bash",
    TMPDIR: `${home}/.tmp`,
    LOCAL_BACKEND_API_KEY: record.key,
    // The bundled page is never served to visitors, and must not print the key.
    AGENT_CANVAS_AUTH_REQUIRED: "1",
    PORT: String(ports.entry),
    LISTEN_HOST: "127.0.0.1",
    AGENT_SERVER_PORT: String(ports.agentServer),
    AUTOMATION_PORT: String(ports.automation),
    AGENTOPS_PORT: String(ports.agentops),
    // Not reachable through the gateway, and its fixed port would collide.
    OH_ENABLE_VSCODE: "false",
    // Run callbacks and the agent's own calls stay on this machine; only the
    // address shown for incoming webhooks is public.
    AUTOMATION_BASE_URL: `http://127.0.0.1:${ports.entry}`,
    ...(env.NEO_PUBLIC_URL
      ? {
          NEO_PUBLIC_WEBHOOK_URL: `${env.NEO_PUBLIC_URL.replace(/\/+$/, "")}/t/${record.slug}`,
        }
      : {}),
    ...(id === OWNER_TENANT
      ? {}
      : { OH_CONVERSATION_WORKTREE_ROOT: `${home}/.worktrees` }),
  };
}

const LISTENING = "0A";

/**
 * Which Unix user listens on a port, from the kernel's own table. A stopped
 * stack's port could be taken over by another user's agent, which would then
 * receive this tenant's requests and key. Null when nothing listens.
 */
export function listeningUid(port, tables = readTcpTables()) {
  const wanted = port.toString(16).toUpperCase().padStart(4, "0");
  for (const table of tables) {
    for (const line of table.split("\n").slice(1)) {
      const columns = line.trim().split(/\s+/);
      if (columns[3] === LISTENING && columns[1]?.endsWith(`:${wanted}`)) {
        return Number(columns[7]);
      }
    }
  }
  return null;
}

/**
 * The local address on which this Unix user listens on a port, or null. Two
 * people can hold the same port number on 127.0.0.1 and ::1, so the caller
 * must connect to exactly the address that was checked.
 */
export function listeningAddress(port, uid, tables = readTcpTables()) {
  const wanted = `:${port.toString(16).toUpperCase().padStart(4, "0")}`;
  const hosts = {
    "0100007F": "127.0.0.1",
    "00000000": "127.0.0.1",
    "00000000000000000000000001000000": "::1",
    "00000000000000000000000000000000": "::1",
  };
  for (const table of tables) {
    for (const line of table.split("\n").slice(1)) {
      const columns = line.trim().split(/\s+/);
      if (
        columns[3] === LISTENING &&
        columns[1]?.endsWith(wanted) &&
        Number(columns[7]) === uid
      ) {
        const host = hosts[columns[1].slice(0, -wanted.length)];
        if (host) return host;
      }
    }
  }
  return null;
}

function readTcpTables() {
  return ["/proc/net/tcp", "/proc/net/tcp6"].map((file) => {
    try {
      return readFileSync(file, "utf8");
    } catch {
      return "";
    }
  });
}
