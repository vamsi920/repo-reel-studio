// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  OWNER_TENANT,
  isTenantId,
  listeningUid,
  maxTenants,
  tenantEnv,
  tenantRecord,
} from "../../scripts/agent-access/tenants.mjs";

const ANA = "11111111-1111-4111-8111-111111111111";
const BEN = "22222222-2222-4222-8222-222222222222";

const HOST_ENV = {
  PATH: "/usr/bin",
  PLAYWRIGHT_BROWSERS_PATH: "/browsers",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-value",
  NEO_LLM_GATEWAY_TOKEN: "gateway-value",
  LOCAL_BACKEND_API_KEY: "old-shared-value",
  AGENT_BRIDGE_API_KEY: "bridge-value",
  OH_SECRET_KEY: "owner-encryption-value",
  SOME_FUTURE_SECRET: "future-value",
  NEO_PUBLIC_URL: "https://agents.example.com/",
  NEO_OWNER_ENV: "SOME_FUTURE_SECRET SUPABASE_SERVICE_ROLE_KEY",
};

const envOf = (id: string) => {
  const registry = { tenants: {} };
  const record = tenantRecord(registry, id);
  return {
    record,
    env: tenantEnv({
      id,
      record,
      home: "/home/x",
      user: "x",
      ports: { entry: 1, agentServer: 2, automation: 3, agentops: 4 },
      env: HOST_ENV,
      imageNames: ["PLAYWRIGHT_BROWSERS_PATH"],
    }) as Record<string, string>,
  };
};

describe("a person's stack", () => {
  it("gets its own account, keys and webhook address", () => {
    const registry = { tenants: {} };
    const ana = tenantRecord(registry, ANA);
    const ben = tenantRecord(registry, BEN);
    expect(tenantRecord(registry, ANA)).toBe(ana);
    expect(ana.uid).not.toBe(ben.uid);
    expect(ana.key).not.toBe(ben.key);
    expect(ana.slug).not.toBe(ben.slug);
    expect(ana.uid).toBeGreaterThan(20000);
  });

  it("sees the image's settings and its own key, and no host secret", () => {
    const { env, record } = envOf(ANA);
    expect(env.LOCAL_BACKEND_API_KEY).toBe(record.key);
    expect(env.PLAYWRIGHT_BROWSERS_PATH).toBe("/browsers");
    expect(env.NEO_PUBLIC_WEBHOOK_URL).toBe(
      `https://agents.example.com/t/${record.slug}`,
    );
    const values = Object.values(env).join("\n");
    for (const value of [
      "service-role-value",
      "gateway-value",
      "old-shared-value",
      "bridge-value",
      "owner-encryption-value",
      "future-value",
    ]) {
      expect(values).not.toContain(value);
    }
  });

  it("has a temp path short enough for a socket in it", () => {
    // Chromium's own: <TMPDIR>/org.chromium.Chromium.XXXXXX/SingletonSocket.
    const { env } = envOf(ANA);
    const socket = `${env.TMPDIR}/org.chromium.Chromium.abcdef/SingletonSocket`;
    expect(socket.length).toBeLessThan(80);
    expect(env.TMPDIR).not.toBe(envOf(OWNER_TENANT).env.TMPDIR);
  });

  it("passes the owner only what is named, never the platform's own keys", () => {
    const { env } = envOf(OWNER_TENANT);
    expect(env.OH_SECRET_KEY).toBe("owner-encryption-value");
    expect(env.SOME_FUTURE_SECRET).toBe("future-value");
    expect(env.SUPABASE_SERVICE_ROLE_KEY).toBeUndefined();
    expect(env.LOCAL_BACKEND_API_KEY).not.toBe("old-shared-value");
  });

  it.each(["../owner", "", "root", `${ANA}/..`, null])(
    "rejects %s as an id",
    (id) => {
      expect(isTenantId(id)).toBe(false);
    },
  );

  it("is limited in number by memory unless the host says otherwise", () => {
    expect(maxTenants({}, 2_000_000)).toBe(2);
    expect(maxTenants({}, 100)).toBe(1);
    expect(maxTenants({ NEO_MAX_TENANTS: "5" }, 2_000_000)).toBe(5);
  });

  it("knows which account really listens on a port", () => {
    const table = [
      "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid",
      "   0: 0100007F:1F90 00000000:0000 0A 00000000:00000000 00:00000000 00000000 20001 0 1",
      "   1: 0100007F:1F91 00000000:0000 01 00000000:00000000 00:00000000 00000000 20002 0 1",
    ].join("\n");
    expect(listeningUid(0x1f90, [table])).toBe(20001);
    expect(listeningUid(0x1f91, [table])).toBeNull();
  });
});

describe("the image", () => {
  const read = (file: string) =>
    readFileSync(path.join(__dirname, "../..", file), "utf8");

  it("runs people's stacks without sudo and the public gateway without root", () => {
    const supervisor = read("scripts/agent-access/supervisor.mjs");
    expect(supervisor.match(/"--no-new-privs"/g)).toHaveLength(2);
    expect(supervisor.match(/"--clear-groups"/g)).toHaveLength(2);
  });

  it("turns per-person access on for the hosted server", () => {
    expect(read("fly.agent-server.toml")).toContain('NEO_MULTI_USER = "1"');
  });
});
