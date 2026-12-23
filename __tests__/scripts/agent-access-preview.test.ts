// @vitest-environment node
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import { Gateway } from "../../scripts/agent-access/gateway.mjs";
import { safePath } from "../../scripts/agent-access/preview.mjs";
import { listeningAddress } from "../../scripts/agent-access/tenants.mjs";
import { server as mockServer } from "#/mocks/node";

// These tests talk to real local servers; the shared mocks would answer first.
beforeAll(() => mockServer.close());

const NEO = "https://neo.example.com";
const ANA = "11111111-1111-4111-8111-111111111111";
const BEN = "22222222-2222-4222-8222-222222222222";
const UID: Record<string, number> = { [ANA]: 20001, [BEN]: 20002 };

const tokenFor = (id: string) =>
  `h.${Buffer.from(
    JSON.stringify({ id, exp: Math.floor(Date.now() / 1000) + 3600 }),
  ).toString("base64url")}.s`;

let app: Server;
let appPort: number;
let seen: { method?: string; url?: string; headers: IncomingHttpHeaders }[];
let appOwner: number;
let ownPorts: number[];
let gateway: InstanceType<typeof Gateway>;
let base: string;
let now: number;

beforeEach(async () => {
  seen = [];
  now = 0;
  ownPorts = [];
  appOwner = UID[ANA];
  app = createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, headers: req.headers });
    if (req.url === "/old") {
      res.writeHead(302, { Location: `http://localhost:${appPort}/new?a=1` });
      res.end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": "text/html",
      "Set-Cookie": ["sid=1; Domain=localhost; Path=/", "neo_preview=stolen"],
    });
    res.end("<h1>Links</h1>");
  });
  const sockets = new WebSocketServer({ server: app });
  sockets.on("connection", (socket) =>
    socket.on("message", (data) => socket.send(`app:${data}`)),
  );
  await new Promise<void>((resolve) => {
    app.listen(0, "127.0.0.1", resolve);
  });
  appPort = (app.address() as AddressInfo).port;

  gateway = new Gateway({
    env: {
      SUPABASE_URL: "https://auth.example.com",
      SUPABASE_PUBLISHABLE_KEY: "public",
      NEO_COOKIE_SECRET: "cookie-secret",
      NEO_APP_ORIGINS: NEO,
    },
    supervisor: {
      call: async (command: string, id?: string) => {
        const describeStack = (tenant: string) => ({
          id: tenant,
          status: "starting",
          uid: UID[tenant],
          ownPorts,
          slug: "a".repeat(24),
        });
        return command === "list"
          ? { stacks: [ANA, BEN].map(describeStack) }
          : describeStack(id!);
      },
    },
    fetchImpl: async (
      _url: string,
      init: { headers: { Authorization: string } },
    ) => {
      const payload = init.headers.Authorization.split(".")[1];
      const { id } = JSON.parse(Buffer.from(payload, "base64url").toString());
      return Response.json({
        id,
        email: `${id}@example.com`,
        email_confirmed_at: "x",
      });
    },
    addressOf: (port: number, uid: number) =>
      port === appPort && uid === appOwner && app.listening
        ? "127.0.0.1"
        : null,
  } as never);
  gateway.identity.now = () => Date.now() + now;
  await new Promise<void>((resolve) => {
    gateway.server.listen(0, "127.0.0.1", () => resolve());
  });
  base = `http://127.0.0.1:${(gateway.server.address() as AddressInfo).port}`;
});

afterEach(() => {
  gateway.server.closeAllConnections();
  gateway.server.close();
  app.closeAllConnections();
  app.close();
});

const ask = (who: string | null, body: object) =>
  fetch(`${base}/api/neo-preview`, {
    method: "POST",
    headers: {
      Origin: NEO,
      ...(who ? { Authorization: `Bearer ${tokenFor(who)}` } : {}),
    },
    body: JSON.stringify(body),
  });

const linkFor = async (path = "/") => {
  const response = await ask(ANA, { port: appPort, path });
  expect(response.status).toBe(200);
  return ((await response.json()) as { path: string }).path;
};

const openApp = async (path = "/") => {
  const response = await fetch(base + (await linkFor(path)), {
    redirect: "manual",
  });
  expect(response.status).toBe(302);
  const cookie = response.headers.get("set-cookie") ?? "";
  return { response, cookie, Cookie: cookie.split(";")[0] };
};

describe("opening an app the agent started", () => {
  it("leads to the app, with its own paths, calls and cookies working", async () => {
    const { response, cookie, Cookie } = await openApp("/admin?tab=2");
    expect(response.headers.get("location")).toBe("/admin?tab=2");
    // Neo's own calls come from another site and must never carry it.
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("HttpOnly");

    const page = await fetch(`${base}/`, {
      headers: { Cookie: `${Cookie}; sid=1` },
    });
    expect(await page.text()).toBe("<h1>Links</h1>");
    expect(page.headers.getSetCookie()).toEqual(["sid=1; Path=/"]);
    expect(seen[0].headers.host).toBe(`localhost:${appPort}`);
    expect(seen[0].headers.cookie).toBe("sid=1");

    // An app's own /api and sign-in are not Neo's.
    await fetch(`${base}/api/settings`, {
      method: "POST",
      headers: { Cookie, Authorization: "Bearer app-token", Origin: base },
      body: "{}",
    });
    expect(seen[1]).toMatchObject({ method: "POST", url: "/api/settings" });
    expect(seen[1].headers.authorization).toBe("Bearer app-token");
    expect(seen[1].headers.origin).toBe(`http://localhost:${appPort}`);
  });

  it("keeps the app's redirects on the public address", async () => {
    const { Cookie } = await openApp();
    const response = await fetch(`${base}/old`, {
      headers: { Cookie },
      redirect: "manual",
    });
    expect(response.headers.get("location")).toBe("/new?a=1");
  });

  it("carries the app's sockets", async () => {
    const { Cookie } = await openApp();
    const socket = new WebSocket(`${base.replace("http", "ws")}/live`, {
      headers: { Cookie, Origin: base },
    });
    const answer = await new Promise((resolve, reject) => {
      socket.on("open", () => socket.send("hi"));
      socket.on("message", (data) => resolve(String(data)));
      socket.on("error", reject);
    });
    socket.terminate();
    expect(answer).toBe("app:hi");
  });

  it("clears what another app left at the same address, not its own data", async () => {
    const { response, Cookie } = await openApp();
    expect(response.headers.get("clear-site-data")).toContain("storage");
    const again = await fetch(base + (await linkFor()), {
      headers: { Cookie },
      redirect: "manual",
    });
    expect(again.headers.get("clear-site-data")).toBeNull();
  });

  it("explains itself when the app has stopped", async () => {
    const { Cookie } = await openApp();
    app.closeAllConnections();
    await new Promise((resolve) => {
      app.close(resolve);
    });
    const response = await fetch(`${base}/`, { headers: { Cookie } });
    expect(response.status).toBe(502);
    expect(await response.text()).toContain("The app is not running");
    expect((await ask(ANA, { port: appPort })).status).toBe(409);
  });
});

describe("what a preview must not open", () => {
  it("is only for the person whose agent runs the app", async () => {
    expect((await ask(null, { port: appPort })).status).toBe(401);
    expect((await ask(BEN, { port: appPort })).status).toBe(409);

    // Someone else took the port after the preview was opened.
    const { Cookie } = await openApp();
    appOwner = UID[BEN];
    const response = await fetch(`${base}/`, { headers: { Cookie } });
    expect(response.status).toBe(502);
    expect(seen).toEqual([]);
  });

  it("never reaches a stack's own services or system ports", async () => {
    ownPorts = [appPort];
    expect((await ask(ANA, { port: appPort })).status).toBe(409);
    for (const port of [80, 0, -1, 70_000, "8765", 1.5, null]) {
      expect((await ask(ANA, { port })).status).toBe(400);
    }
  });

  it("does not take over calls made by Neo's own pages", async () => {
    const { Cookie } = await openApp();
    const response = await fetch(`${base}/api/settings`, {
      headers: { Cookie, Origin: NEO },
    });
    expect(response.status).toBe(401);
    expect(seen).toEqual([]);
  });

  it("refuses a used-up, changed or misused link", async () => {
    const link = await linkFor();
    const get = (path: string, headers = {}) =>
      fetch(base + path, { redirect: "manual", headers }).then((r) => r.status);
    expect(await get(link.replace(ANA, BEN))).toBe(403);
    expect(await get("/neo-preview")).toBe(403);
    // A ticket is not a preview cookie, and a cookie is not a ticket.
    const ticket = new URLSearchParams(link.split("?")[1]).get("ticket");
    expect(await get("/x", { Cookie: `neo_preview=${ticket}` })).toBe(404);
    const { Cookie } = await openApp();
    expect(await get(`/neo-preview?ticket=${Cookie.split("=")[1]}`)).toBe(403);

    now = 61_000;
    expect(await get(link)).toBe(403);
    now = 13 * 60 * 60_000;
    expect(await get("/x", { Cookie })).toBe(404);
    expect(seen).toEqual([]);
  });

  it.each([
    "//evil.example",
    "/\\evil.example",
    "https://evil.example/",
    "/.//evil.example",
    "javascript:alert(1)",
    "",
  ])("does not redirect to another site for %s", (path) => {
    expect(safePath(path)).toBe("/");
  });
});

describe("listeningAddress", () => {
  const row = (address: string, uid: number, state = "0A") =>
    `   0: ${address} 00000000:0000 ${state} 00000000:00000000 00:00000000 00000000 ${uid} 0 1`;
  const v4 = (uid: number) => `header\n${row("0100007F:1F90", uid)}`;
  const v6 = (uid: number, state?: string) =>
    `header\n${row("00000000000000000000000001000000:1F90", uid, state)}`;

  it("gives the exact address this person holds", () => {
    expect(listeningAddress(8080, 1, [v4(1), v6(2)])).toBe("127.0.0.1");
    expect(listeningAddress(8080, 2, [v4(1), v6(2)])).toBe("::1");
    expect(listeningAddress(8080, 3, [v4(1), v6(2)])).toBeNull();
    expect(listeningAddress(8081, 1, [v4(1), v6(2)])).toBeNull();
    expect(listeningAddress(8080, 2, ["", v6(2, "01")])).toBeNull();
  });
});
