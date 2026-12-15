// @vitest-environment node
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import {
  Gateway,
  USER_SESSION_MARKER as SERVER_MARKER,
} from "../../scripts/agent-access/gateway.mjs";
import { USER_SESSION_MARKER } from "../../src/api/agent-server-config";

import { server as mockServer } from "#/mocks/node";

// These tests talk to real local servers; the shared mocks would answer first.
beforeAll(() => mockServer.close());

const APP = "https://app.example.com";
const ANA = "11111111-1111-4111-8111-111111111111";
const BEN = "22222222-2222-4222-8222-222222222222";
const ADA = "33333333-3333-4333-8333-333333333333";
const OLD_SHARED_KEY = "old-shared-key";
const BRIDGE_KEY = "edge-functions-only";

const inAnHour = () => Math.floor(Date.now() / 1000) + 3600;

/** A token shaped like Supabase's; the fake Supabase knows who it is. */
const tokenFor = (name: string, exp = inAnHour()) =>
  `h.${Buffer.from(JSON.stringify({ name, exp })).toString("base64url")}.s`;

const PEOPLE: Record<string, object> = {
  ana: { id: ANA, email: "ana@example.com", email_confirmed_at: "x" },
  ben: { id: BEN, email: "ben@example.com", email_confirmed_at: "x" },
  owner: { id: ADA, email: "Ada@example.com", email_confirmed_at: "x" },
  visitor: { id: ANA, email: "", is_anonymous: true },
  unconfirmed: { id: ANA, email: "ana@example.com" },
};

interface Seen {
  method?: string;
  url?: string;
  headers: IncomingHttpHeaders;
  body: string;
}

/** One person's stack: records what reaches it. */
async function startStack(key: string) {
  const seen: Seen[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      seen.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body,
      });
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Set-Cookie": `leak=${key}`,
        "Access-Control-Allow-Origin": "*",
      });
      res.end(JSON.stringify({ stack: key }));
    });
  });
  const sockets = new WebSocketServer({ server });
  sockets.on("connection", (socket, req) => {
    seen.push({ url: req.url, headers: req.headers, body: "" });
    socket.on("message", (data) => socket.send(`${key}:${data}`));
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    port,
    key,
    seen,
    close: () => {
      sockets.clients.forEach((client) => client.terminate());
      server.close();
    },
  };
}

type Stack = Awaited<ReturnType<typeof startStack>>;

let stacks: Record<string, Stack>;
let gateway: InstanceType<typeof Gateway>;
let base: string;
let askedSupabase: ReturnType<typeof vi.fn>;
let status: Record<string, string>;

async function startGateway(env: Record<string, string> = {}) {
  const supervisor = {
    call: async (command: string, id?: string) => {
      const describeStack = (tenant: string) => ({
        id: tenant,
        status: status[tenant] ?? "ready",
        port: stacks[tenant].port,
        key: stacks[tenant].key,
        slug: tenant === ANA ? "a".repeat(24) : "b".repeat(24),
        llmKey: `llm-${tenant}`,
        startedAt: 1,
      });
      if (command === "ensure") return describeStack(id!);
      if (command === "list") {
        return { stacks: Object.keys(stacks).map(describeStack) };
      }
      return {};
    },
  };
  askedSupabase = vi.fn(
    async (_url: string, init: { headers: { Authorization: string } }) => {
      const payload = init.headers.Authorization.split(".")[1];
      const { name } = JSON.parse(
        Buffer.from(payload, "base64url").toString("utf8"),
      );
      return PEOPLE[name]
        ? Response.json(PEOPLE[name])
        : Response.json({}, { status: 401 });
    },
  );
  gateway = new Gateway({
    env: {
      SUPABASE_URL: "https://auth.example.com",
      SUPABASE_PUBLISHABLE_KEY: "public",
      NEO_COOKIE_SECRET: "cookie-secret",
      NEO_APP_ORIGINS: APP,
      NEO_OWNER_EMAILS: "ada@example.com",
      AGENT_BRIDGE_API_KEY: BRIDGE_KEY,
      ...env,
    },
    supervisor,
    fetchImpl: askedSupabase,
  } as never);
  await new Promise<void>((resolve) => {
    gateway.server.listen(0, "127.0.0.1", () => resolve());
  });
  base = `http://127.0.0.1:${(gateway.server.address() as AddressInfo).port}`;
}

beforeEach(async () => {
  status = {};
  stacks = {
    [ANA]: await startStack("key-ana"),
    [BEN]: await startStack("key-ben"),
    owner: await startStack("key-owner"),
  };
  await startGateway();
});

afterEach(() => {
  gateway.server.closeAllConnections();
  gateway.server.close();
  Object.values(stacks).forEach((stack) => stack.close());
});

const signedIn = (name: string) => ({
  Authorization: `Bearer ${tokenFor(name)}`,
});
const reached = () => Object.values(stacks).flatMap((stack) => stack.seen);

describe("who gets through", () => {
  it.each([
    ["nobody signed in", {}],
    ["the old shared key", { "X-Session-API-Key": OLD_SHARED_KEY }],
    ["a stack's internal key", { "X-Session-API-Key": "key-ana" }],
    ["the marker in the public site", { "X-Session-API-Key": SERVER_MARKER }],
    ["a token Supabase does not know", signedIn("stranger")],
    ["an anonymous visitor", signedIn("visitor")],
    ["an unconfirmed address", signedIn("unconfirmed")],
    ["an expired token", { Authorization: `Bearer ${tokenFor("ana", 1000)}` }],
  ])("answers 401 for %s and forwards nothing", async (_who, headers) => {
    for (const path of [
      "/api/settings",
      "/server_info",
      "/api/automation/v1",
      "/api/agentops/summary",
      "/api/conversations/x/workspace/index.html",
    ]) {
      const response = await fetch(base + path, { headers });
      expect([path, response.status]).toEqual([path, 401]);
    }
    expect(reached()).toEqual([]);
  });

  it("gives a signed-in person their own stack, without passing the token on", async () => {
    const ana = await fetch(`${base}/api/settings?x=1`, {
      headers: { ...signedIn("ana"), Origin: APP, Cookie: "c=1" },
    });
    const ben = await fetch(`${base}/api/settings`, {
      headers: signedIn("ben"),
    });

    expect(await ana.json()).toEqual({ stack: "key-ana" });
    expect(await ben.json()).toEqual({ stack: "key-ben" });
    expect(stacks[ANA].seen).toHaveLength(1);
    const [call] = stacks[ANA].seen;
    expect(call.url).toBe("/api/settings?x=1");
    expect(call.headers["x-session-api-key"]).toBe("key-ana");
    expect(call.headers.authorization).toBeUndefined();
    expect(call.headers.cookie).toBeUndefined();
    // The stack's own cookie and origin rules stay inside.
    expect(ana.headers.get("set-cookie")).toBeNull();
    expect(ana.headers.get("access-control-allow-origin")).toBe(APP);
  });

  it("opens the data from before this change only for the owner's address", async () => {
    const response = await fetch(`${base}/api/settings`, {
      headers: signedIn("owner"),
    });
    expect(await response.json()).toEqual({ stack: "key-owner" });
  });

  it("limits access to the listed addresses when a list is set", async () => {
    gateway.server.close();
    await startGateway({ NEO_ACCESS_EMAILS: "ben@example.com @other.com" });
    const codes = await Promise.all(
      ["ana", "ben", "owner"].map((name) =>
        fetch(`${base}/api/settings`, { headers: signedIn(name) }).then(
          (response) => response.status,
        ),
      ),
    );
    expect(codes).toEqual([403, 200, 200]);
  });

  it("asks Supabase once for many requests with the same sign-in", async () => {
    await Promise.all(
      Array.from({ length: 5 }, () =>
        fetch(`${base}/api/settings`, { headers: signedIn("ana") }),
      ),
    );
    expect(askedSupabase).toHaveBeenCalledTimes(1);
  });

  it("stays closed when Supabase cannot be asked", async () => {
    askedSupabase.mockRejectedValue(new Error("down"));
    const response = await fetch(`${base}/api/settings`, {
      headers: signedIn("ana"),
    });
    expect(response.status).toBe(503);
    expect(reached()).toEqual([]);
  });
});

describe("what is public", () => {
  it("answers health checks itself and hides the API documentation", async () => {
    const code = (path: string) =>
      fetch(base + path, { redirect: "manual" }).then((r) => r.status);
    expect(await code("/api/automation/health")).toBe(200);
    expect(await code("/docs")).toBe(404);
    expect(await code("/openapi.json")).toBe(404);
    expect(await code("/canvas/")).toBe(404);
    expect(reached()).toEqual([]);
  });

  it("lets only the app's own pages read answers", async () => {
    const preflight = (origin: string) =>
      fetch(`${base}/api/settings`, {
        method: "OPTIONS",
        headers: {
          Origin: origin,
          "Access-Control-Request-Headers": "authorization",
        },
      }).then((r) => [r.status, r.headers.get("access-control-allow-origin")]);
    expect(await preflight(APP)).toEqual([204, APP]);
    expect(await preflight("https://evil.example")).toEqual([204, null]);
  });

  it("delivers a webhook to the stack its address names", async () => {
    const post = (path: string) =>
      fetch(base + path, {
        method: "POST",
        headers: { "X-Signature": "s" },
        body: "{}",
      }).then((r) => r.status);
    const events = "/api/automation/v1/events/org/jira";

    expect(await post(`/t/${"a".repeat(24)}${events}`)).toBe(200);
    expect(await post(events)).toBe(200);
    expect(await post(`/t/${"c".repeat(24)}${events}`)).toBe(404);

    expect(stacks[ANA].seen[0].url).toBe(events);
    expect(stacks[ANA].seen[0].headers["x-signature"]).toBe("s");
    expect(stacks[ANA].seen[0].headers["x-session-api-key"]).toBeUndefined();
    expect(stacks.owner.seen).toHaveLength(1);
    // The same prefix must not open anything else.
    expect(await post(`/t/${"a".repeat(24)}/api/settings`)).toBe(404);
  });

  it("lets our Edge Functions refresh the Jira token and nothing more", async () => {
    const call = (method: string, path: string, body?: object) =>
      fetch(base + path, {
        method,
        headers: { "X-Session-API-Key": BRIDGE_KEY },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    const secrets = "/api/settings/secrets";

    expect(await (await call("GET", "/api/settings")).json()).toEqual({
      status: "ok",
    });
    const ok = await call("PUT", secrets, { name: "JIRA_TOKEN", value: "v" });
    expect(ok.status).toBe(200);
    expect(stacks.owner.seen).toHaveLength(1);
    for (const refused of [
      await call("PUT", secrets, { name: "GITHUB_TOKEN", value: "v" }),
      await call("GET", `${secrets}/JIRA_TOKEN`),
      await call("POST", "/api/bash/execute_bash_command", { command: "id" }),
    ]) {
      expect(refused.status).toBe(403);
    }
    expect(reached()).toHaveLength(1);
  });
});

describe("workspace files in frames and images", () => {
  const file = "/api/conversations/1/workspace/index.html";
  const cookieFor = async (name: string) => {
    const response = await fetch(`${base}/api/auth/workspace-session`, {
      method: "POST",
      headers: signedIn(name),
    });
    expect(response.status).toBe(204);
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("HttpOnly");
    expect(cookie).not.toContain("key-");
    return cookie.split(";")[0];
  };

  it("accepts a cookie of its own for reading files only", async () => {
    const Cookie = await cookieFor("ana");
    const get = (path: string, method = "GET") =>
      fetch(base + path, { method, headers: { Cookie } }).then((r) => r.status);

    expect(await get(file)).toBe(200);
    expect(stacks[ANA].seen[0].headers["x-session-api-key"]).toBe("key-ana");
    expect(await get(file, "POST")).toBe(401);
    expect(await get("/api/settings")).toBe(401);
  });

  it("refuses a cookie changed to name someone else", async () => {
    const Cookie = (await cookieFor("ana")).replace(ANA, BEN);
    const response = await fetch(base + file, { headers: { Cookie } });
    expect(response.status).toBe(401);
  });
});

describe("starting a chat", () => {
  it("uses the same marker as the browser", () => {
    expect(SERVER_MARKER).toBe(USER_SESSION_MARKER);
  });

  it("puts the stack's key where the browser could only write the marker", async () => {
    const body = {
      secrets: {
        TOKEN: {
          kind: "LookupSecret",
          headers: { "X-Session-API-Key": USER_SESSION_MARKER },
        },
      },
      initial_message: `say "${USER_SESSION_MARKER}" — ü`,
    };
    await fetch(`${base}/api/conversations`, {
      method: "POST",
      headers: { ...signedIn("ana"), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const sent = JSON.parse(stacks[ANA].seen[0].body);
    expect(sent.secrets.TOKEN.headers["X-Session-API-Key"]).toBe("key-ana");
    expect(sent.initial_message).toBe(body.initial_message);
  });

  it.each([
    ["claude-sonnet-5-5", true],
    ["my-own-model", false],
  ])(
    "renews the model key of someone who picked %s without changing the pick",
    async (picked, pickedAgain) => {
      gateway.env = { NEO_LLM_GATEWAY_TOKEN: "real-token" } as never;
      const sent: string[] = [];
      gateway.fetch = (async (url: string, init: RequestInit) => {
        sent.push(`${init.method ?? "GET"} ${new URL(url).pathname}`);
        expect(String(init.body)).not.toContain("real-token");
        return Response.json({ active_profile: picked, profiles: [] });
      }) as never;
      const { stacks: running } = await gateway.supervisor.call("list");
      await gateway.seed(running[0]);
      expect(sent).toContain("POST /api/profiles/claude-opus-5-5");
      expect(sent.includes(`POST /api/profiles/${picked}/activate`)).toBe(
        pickedAgain,
      );
      expect(sent.filter((call) => call.endsWith("/activate"))).toHaveLength(
        pickedAgain ? 1 : 0,
      );
    },
  );

  it("says the server is starting instead of failing", async () => {
    status[ANA] = "starting";
    const response = await fetch(`${base}/api/settings`, {
      headers: signedIn("ana"),
    });
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("5");
  });
});

describe("live sockets", () => {
  const open = async (origin = APP) => {
    const socket = new WebSocket(
      `${base.replace("http", "ws")}/sockets/events/1?resend_mode=all&session_api_key=${OLD_SHARED_KEY}`,
      { origin },
    );
    const closed = new Promise<number>((resolve) => {
      socket.on("close", (code) => resolve(code));
    });
    await new Promise((resolve, reject) => {
      socket.on("open", resolve);
      socket.on("error", reject);
    });
    return { socket, closed };
  };
  const auth = (credential: string) =>
    JSON.stringify({ type: "auth", session_api_key: credential });

  it("connects a signed-in person and passes messages both ways", async () => {
    const { socket } = await open();
    const reply = new Promise((resolve) => {
      socket.on("message", (data) => resolve(String(data)));
    });
    socket.send(auth(tokenFor("ana")));
    socket.send("hello");

    expect(await reply).toBe("key-ana:hello");
    const [call] = stacks[ANA].seen;
    expect(call.url).toBe("/sockets/events/1?resend_mode=all");
    expect(call.headers["x-session-api-key"]).toBe("key-ana");
    socket.terminate();
  });

  it.each([
    ["the old shared key", auth(OLD_SHARED_KEY)],
    ["an anonymous visitor", auth(tokenFor("visitor"))],
    ["a message before signing in", "hello"],
  ])("closes on %s", async (_who, first) => {
    const { socket, closed } = await open();
    socket.send(first);
    expect(await closed).toBe(4001);
    expect(reached()).toEqual([]);
  });

  it("keeps a renewed sign-in, and refuses to switch person", async () => {
    const { socket, closed } = await open();
    const reply = new Promise((resolve) => {
      socket.on("message", (data) => resolve(String(data)));
    });
    socket.send(auth(tokenFor("ana")));
    socket.send(auth(tokenFor("ana", inAnHour() + 60)));
    socket.send("still here");
    expect(await reply).toBe("key-ana:still here");
    socket.send(auth(tokenFor("ben")));
    expect(await closed).toBe(4001);
    expect(stacks[BEN].seen).toEqual([]);
  });

  it("refuses a page that is not the app", async () => {
    await expect(open("https://evil.example")).rejects.toThrow("403");
  });
});

describe("the model key", () => {
  it("stays in the gateway: a stack's local key is swapped for it", async () => {
    const seen: IncomingHttpHeaders[] = [];
    const service = createServer((req, res) => {
      seen.push(req.headers);
      res.end("{}");
    });
    const local = createServer((req, res) => gateway.onModelRequest(req, res));
    const listen = (server: typeof service) =>
      new Promise<number>((resolve) => {
        server.listen(0, "127.0.0.1", () =>
          resolve((server.address() as AddressInfo).port),
        );
      });
    const servicePort = await listen(service);
    gateway.env = {
      NEO_LLM_GATEWAY_TOKEN: "real-token",
      NEO_LLM_GATEWAY_URL: `http://127.0.0.1:${servicePort}/llm`,
    } as never;
    gateway.llmKeys.add("llm-ana");
    const url = `http://127.0.0.1:${await listen(local)}`;
    const ask = (key: string, path = "/v1/messages") =>
      fetch(url + path, {
        method: "POST",
        headers: { "x-api-key": key },
        body: "{}",
      }).then((r) => r.status);

    expect(await ask("llm-ana")).toBe(200);
    expect(await ask("guess")).toBe(401);
    expect(await ask("llm-ana", "/usage")).toBe(404);
    expect(seen.map((headers) => headers["x-api-key"])).toEqual(["real-token"]);
    service.close();
    local.close();
  });
});
