import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Drives the function through its own HTTP handler. `supabase-admin.ts` has a
 * `jsr:` import Vite cannot resolve, so it is replaced; the database and the
 * network are fake, the role check is the real one.
 */
const db = vi.hoisted(() => ({ role: "viewer", providerId: "slack" }));

vi.mock("../../../supabase/functions/_shared/supabase-admin.ts", () => {
  const rows = (table: string): unknown =>
    ({
      org_members: { org_id: "org", role: db.role },
      connections: {
        id: "conn-1",
        org_id: "org",
        provider_id: db.providerId,
        config: { instanceHost: "vault.example.com", mountPath: "kv" },
        encrypted_credentials: "cipher",
      },
    })[table] ?? null;
  const from = (table: string) => {
    const chain: Record<string, unknown> = {
      maybeSingle: async () => ({ data: rows(table), error: null }),
      then: (resolve: (value: unknown) => unknown) =>
        resolve({
          data: [{ org_id: "org", orgs: { is_personal: false } }],
          error: null,
        }),
    };
    for (const method of ["select", "eq", "order"]) chain[method] = () => chain;
    return chain;
  };
  return {
    getCallerUserId: async () => "user-1",
    createAdminClient: () => ({
      from,
      rpc: async () => ({
        data: JSON.stringify({ botToken: "xoxb", token: "hvs" }),
        error: null,
      }),
    }),
  };
});

const FUNCTION_PATH = [
  "..",
  "..",
  "..",
  "supabase",
  "functions",
  "connections-proxy",
  "index.ts",
].join("/");
let handler: (req: Request) => Promise<Response>;
const send = vi.fn(async () => Response.json({ ok: true }));

const call = (operation: string, params: Record<string, string> = {}) =>
  handler(
    new Request("https://x.supabase.co/functions/v1/connections-proxy", {
      method: "POST",
      body: JSON.stringify({
        action: "call",
        connectionId: "conn-1",
        operation,
        params,
      }),
    }),
  );

beforeEach(async () => {
  send.mockClear();
  vi.resetModules();
  vi.stubGlobal("fetch", send);
  vi.stubGlobal("Deno", {
    env: { get: () => "value" },
    serve: (fn: typeof handler) => {
      handler = fn;
    },
  });
  await import(/* @vite-ignore */ FUNCTION_PATH);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("connections-proxy roles", () => {
  it.each([
    ["posting to Slack", "viewer", "slack", "post_message", 403],
    ["reading a Vault secret", "viewer", "hashicorp-vault", "read_secret", 403],
    ["listing Slack channels", "viewer", "slack", "list_channels", 200],
    ["posting to Slack", "member", "slack", "post_message", 200],
  ])("%s as a %s", async (_what, role, providerId, operation, status) => {
    // Arrange
    Object.assign(db, { role, providerId });

    // Act
    const response = await call(
      operation,
      operation === "read_secret" ? { path: "prod/db" } : {},
    );

    // Assert
    expect(response.status).toBe(status);
    expect(send).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
  });
});

describe("connections-proxy redirects", () => {
  it("does not read a private address for a host that redirects to it", async () => {
    // Arrange: fetch follows redirects itself unless told not to.
    Object.assign(db, { role: "member", providerId: "gitlab-self-managed" });
    send.mockImplementationOnce((async (_url: string, init: RequestInit) =>
      init.redirect === "manual"
        ? new Response(null, {
            status: 302,
            headers: { location: "http://169.254.169.254/latest/" },
          })
        : Response.json({ secret: "cloud key" })) as never);

    // Act
    const response = await call("list_repositories");

    // Assert
    expect(await response.text()).not.toContain("cloud key");
    expect(send).toHaveBeenCalledTimes(1);
  });
});
