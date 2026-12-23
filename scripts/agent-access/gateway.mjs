#!/usr/bin/env node
/**
 * The only public door of the hosted agent server.
 *
 * A request gets through with a signed-in person's Supabase token and reaches
 * that person's own stack, with that stack's internal key added here. No
 * session key is ever accepted from outside. See AGENTS.md, "Agent access".
 */
import { createServer, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { WebSocket, WebSocketServer } from "ws";

import { CLAUDE_MODELS, loadClaudeModels } from "../load-claude-models.mjs";
import { Identity, safeEqual } from "./identity.mjs";
import {
  PREVIEW_API_PATH,
  PREVIEW_PATH,
  forwardSocketToApp,
  forwardToApp,
  isPreviewPort,
  issueTicket,
  openTicket,
  previewCookie,
  previewOf,
  safePath,
} from "./preview.mjs";
import { OWNER_TENANT, listeningAddress } from "./tenants.mjs";

const log = (...args) => console.log("[gateway]", ...args);

/** What the browser writes where a key belongs; src/api/hosted-session.ts. */
export const USER_SESSION_MARKER = "neo-user-session";
export const LLM_PORT = 8010;

const KEY_HEADER = "x-session-api-key";
const AUTH_TIMEOUT_MS = 10_000;
const SOCKET_GRACE_MS = 60_000;
const IDLE_STOP_MS = 30 * 60_000;
const IDLE_EVICT_MS = 2 * 60_000;
const MAX_REWRITTEN_BODY = 64 * 1024 * 1024;
const MAX_SOCKET_MESSAGE = 32 * 1024 * 1024;
const DEFAULT_LLM_URL = "https://neo-deepwiki.fly.dev/llm/anthropic";

const API_PATH = /^\/(api\/|server_info$|alive$|health$|ready$)/;
const HEALTH_PATHS = new Set([
  "/health",
  "/alive",
  "/ready",
  "/api/automation/health",
  "/api/agentops/health",
]);
const WORKSPACE_SESSION_PATH = "/api/auth/workspace-session";
const WORKSPACE_FILE = /^\/api\/conversations\/[^/]+\/workspace(\/|$)/;
const WEBHOOK = /^\/api\/automation\/v1\/events\/[^/]+\/[^/]+$/;
const TENANT_PREFIX = /^\/t\/([0-9a-f]{24})(\/.*)$/;
const CARRIES_SECRETS = /^\/api\/conversations(\/[^/]+\/secrets)?\/?$/;

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

function parseUrl(req) {
  try {
    return new URL(req.url ?? "/", "http://gateway");
  } catch {
    return null;
  }
}

function bearer(req) {
  const match = /^Bearer (.+)$/i.exec(req.headers.authorization ?? "");
  return match?.[1] ?? null;
}

function upstreamHeaders(headers, port, key, drop = []) {
  const result = {};
  for (const [name, value] of Object.entries(headers)) {
    if (
      HOP_BY_HOP.has(name) ||
      drop.includes(name) ||
      // The stack must never see the person's token or our cookie, and never
      // decides about origins: that happened here.
      ["host", "cookie", "origin", KEY_HEADER].includes(name)
    ) {
      continue;
    }
    result[name] = value;
  }
  result.host = `127.0.0.1:${port}`;
  if (key) result[KEY_HEADER] = key;
  return result;
}

function downstreamHeaders(headers) {
  const result = {};
  for (const [name, value] of Object.entries(headers)) {
    if (
      HOP_BY_HOP.has(name) ||
      name.startsWith("access-control-") ||
      // The agent server's own cookie carries the raw session key.
      name === "set-cookie"
    ) {
      continue;
    }
    result[name] = value;
  }
  return result;
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("Request is too large"));
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/**
 * Saved secrets ride in a new chat as "look it up yourself" entries whose
 * header must hold the stack's key. The browser does not know it and writes
 * the marker instead.
 */
export function replaceMarker(body, key) {
  return body.replace(
    new RegExp(`("X-Session-API-Key"\\s*:\\s*)"${USER_SESSION_MARKER}"`, "gi"),
    (_all, name) => `${name}${JSON.stringify(key)}`,
  );
}

export class Gateway {
  constructor({
    env,
    supervisor,
    identity,
    fetchImpl = fetch,
    addressOf = listeningAddress,
  }) {
    this.env = env;
    this.supervisor = supervisor;
    this.identity = identity ?? new Identity({ env, fetchImpl });
    this.fetch = fetchImpl;
    this.addressOf = addressOf;
    this.origins = new Set(
      (env.NEO_APP_ORIGINS ?? "").split(/[\s,]+/).filter(Boolean),
    );
    this.bridgeKey = env.AGENT_BRIDGE_API_KEY ?? "";
    this.activity = new Map();
    this.seeded = new Map();
    this.llmKeys = new Set();
    this.server = createServer((req, res) => {
      this.onRequest(req, res).catch((error) => {
        log(`request failed: ${error.message}`);
        this.answer(req, res, 502, { detail: "Neo could not be reached." });
      });
    });
    this.sockets = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_SOCKET_MESSAGE,
    });
    this.server.on("upgrade", (req, socket, head) =>
      this.onUpgrade(req, socket, head),
    );
  }

  // ── HTTP ────────────────────────────────────────────────────────────────

  corsHeaders(req) {
    const { origin } = req.headers;
    if (!origin || !this.origins.has(origin)) return { Vary: "Origin" };
    return {
      Vary: "Origin",
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Credentials": "true",
    };
  }

  answer(req, res, status, body, headers = {}) {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.writeHead(status, {
      ...this.corsHeaders(req),
      "Cache-Control": "no-store",
      ...(body === null ? {} : { "Content-Type": "application/json" }),
      ...headers,
    });
    res.end(body === null ? undefined : JSON.stringify(body));
  }

  async onRequest(req, res) {
    const url = parseUrl(req);
    if (!url) {
      this.answer(req, res, 400, { detail: "Bad request" });
      return;
    }
    const { pathname } = url;
    // Forward exactly what was checked, never the raw request line.
    const path = pathname + url.search;

    if (await this.onPreview(req, res, url)) return;

    if (req.method === "OPTIONS") {
      this.answer(req, res, 204, null, {
        "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, HEAD",
        "Access-Control-Allow-Headers":
          req.headers["access-control-request-headers"] ?? "",
        "Access-Control-Max-Age": "600",
      });
      return;
    }

    const token = bearer(req);
    if (!token && HEALTH_PATHS.has(pathname) && req.method === "GET") {
      this.answer(req, res, 200, { status: "ok" });
      return;
    }

    if (req.method === "POST" && (await this.onWebhook(req, res, url))) return;
    if (await this.onBridge(req, res, pathname)) return;

    if (!API_PATH.test(pathname)) {
      const site = this.env.NEODEVEX_APP_URL || [...this.origins][0];
      if (pathname === "/" && site) {
        this.answer(req, res, 302, null, { Location: site });
      } else this.answer(req, res, 404, { detail: "Not found" });
      return;
    }

    let tenant = null;
    if (!token && WORKSPACE_FILE.test(pathname)) {
      if (req.method === "GET" || req.method === "HEAD") {
        tenant = this.identity.tenantOfCookie(req.headers.cookie);
      }
    }
    if (!tenant) {
      const who = await this.identity.verify(token);
      if (!who.tenant) {
        this.answer(req, res, who.status, { detail: who.detail });
        return;
      }
      tenant = who.tenant;
    }
    this.activity.set(tenant, Date.now());

    // Answered here: the agent server's version puts its key in the cookie.
    if (pathname === WORKSPACE_SESSION_PATH) {
      this.answer(req, res, 204, null, {
        "Set-Cookie":
          req.method === "DELETE"
            ? Identity.clearedWorkspaceCookie()
            : this.identity.workspaceCookie(tenant),
      });
      return;
    }

    if (pathname === PREVIEW_API_PATH) {
      await this.onPreviewRequest(req, res, tenant);
      return;
    }

    const stack = await this.stackFor(tenant);
    if (stack.status !== "ready") {
      this.answer(
        req,
        res,
        503,
        {
          detail:
            stack.status === "full"
              ? "Neo is busy. Try again in a few minutes."
              : "Neo is starting.",
        },
        { "Retry-After": stack.status === "full" ? "60" : "5" },
      );
      return;
    }

    if (req.method === "POST" && CARRIES_SECRETS.test(pathname)) {
      const body = await readBody(req, MAX_REWRITTEN_BODY);
      this.forward(req, res, stack, path, {
        body: replaceMarker(body.toString("utf8"), stack.key),
      });
      return;
    }
    this.forward(req, res, stack, path);
  }

  // ── Apps an agent started (preview.mjs) ─────────────────────────────────

  /** Where a person's app answers, or null when it is not running. */
  async appAddress(tenant, port) {
    const { stacks } = await this.supervisor.call("list");
    const stack = stacks.find((candidate) => candidate.id === tenant);
    // A stack's own services take a key; they are not apps to look at.
    if (!stack || (stack.ownPorts ?? []).includes(port)) return null;
    return this.addressOf(port, stack.uid);
  }

  /** The signed-in page asks for a way to open an app. */
  async onPreviewRequest(req, res, tenant) {
    if (req.method !== "POST") {
      this.answer(req, res, 405, { detail: "Method not allowed" });
      return;
    }
    let wanted;
    try {
      wanted = JSON.parse((await readBody(req, 16 * 1024)).toString("utf8"));
    } catch {
      /* refused below */
    }
    const port = wanted?.port;
    if (!isPreviewPort(port)) {
      this.answer(req, res, 400, { detail: "Not a port an app can use." });
      return;
    }
    if (!(await this.appAddress(tenant, port))) {
      this.answer(req, res, 409, {
        detail: `Nothing is running on port ${port}.`,
      });
      return;
    }
    const link = new URLSearchParams({
      ticket: issueTicket(this.identity, tenant, port),
      to: safePath(wanted.path),
    });
    this.answer(req, res, 200, { path: `${PREVIEW_PATH}?${link}` });
  }

  /** The app this browser is looking at, or null. */
  previewFor(req, pathname) {
    // Neo's own pages always mean Neo, whatever else the browser has open.
    if (this.origins.has(req.headers.origin)) return null;
    if (
      WORKSPACE_FILE.test(pathname) &&
      this.identity.tenantOfCookie(req.headers.cookie)
    ) {
      return null;
    }
    return previewOf(this.identity, req.headers.cookie);
  }

  async onPreview(req, res, url) {
    if (url.pathname === PREVIEW_PATH && req.method === "GET") {
      const opened = openTicket(this.identity, url.searchParams.get("ticket"));
      if (!opened) {
        this.answer(req, res, 403, {
          detail: "This link has run out. Open the app from Neo again.",
        });
        return true;
      }
      const before = previewOf(this.identity, req.headers.cookie);
      this.answer(req, res, 302, null, {
        Location: safePath(url.searchParams.get("to")),
        "Set-Cookie": previewCookie(this.identity, opened),
        "Referrer-Policy": "no-referrer",
        // Two apps share this address: one must not run on the other's
        // cached scripts, stored data or service worker.
        ...(before?.port === opened.port && before.tenant === opened.tenant
          ? {}
          : { "Clear-Site-Data": '"cache", "storage"' }),
      });
      return true;
    }
    const preview = this.previewFor(req, url.pathname);
    if (!preview) return false;
    this.activity.set(preview.tenant, Date.now());
    forwardToApp(req, res, {
      host: await this.appAddress(preview.tenant, preview.port),
      port: preview.port,
      path: url.pathname + url.search,
    });
    return true;
  }

  forward(req, res, stack, path, { body, key = stack.key, drop } = {}) {
    const headers = upstreamHeaders(
      req.headers,
      stack.port,
      key,
      drop ?? ["authorization"],
    );
    if (body !== undefined) headers["content-length"] = Buffer.byteLength(body);
    const upstream = httpRequest(
      {
        host: "127.0.0.1",
        port: stack.port,
        method: req.method,
        path,
        headers,
      },
      (reply) => {
        res.writeHead(reply.statusCode ?? 502, {
          ...downstreamHeaders(reply.headers),
          ...this.corsHeaders(req),
        });
        reply.pipe(res);
        reply.on("error", () => res.destroy());
      },
    );
    upstream.on("error", (error) => {
      if (res.destroyed) return;
      log(`stack did not answer: ${error.code ?? error.message}`);
      this.answer(req, res, 502, { detail: "Neo did not answer." });
    });
    res.on("close", () => upstream.destroy());
    if (body === undefined) req.pipe(upstream);
    else upstream.end(body);
  }

  /** Outside services calling an automation; the stack checks the signature. */
  async onWebhook(req, res, url) {
    const prefixed = TENANT_PREFIX.exec(url.pathname);
    const path = prefixed ? prefixed[2] : url.pathname;
    if (!WEBHOOK.test(path)) return false;
    const { stacks } = await this.supervisor.call("list");
    // Addresses handed out before access was per person belong to the owner.
    const stack = stacks.find((candidate) =>
      prefixed ? candidate.slug === prefixed[1] : candidate.id === OWNER_TENANT,
    );
    if (stack?.status !== "ready") {
      this.answer(req, res, stack ? 503 : 404, { detail: "Not available" });
      return true;
    }
    this.forward(req, res, stack, path + url.search, { key: null, drop: [] });
    return true;
  }

  /**
   * Our own Edge Functions, which act without a signed-in person. Their key
   * can check that it works and refresh the Jira token; nothing else.
   */
  async onBridge(req, res, pathname) {
    const sent = req.headers[KEY_HEADER];
    if (!this.bridgeKey || !sent || !safeEqual(sent, this.bridgeKey)) {
      return false;
    }
    if (req.method === "GET" && pathname === "/api/settings") {
      this.answer(req, res, 200, { status: "ok" });
      return true;
    }
    if (req.method === "PUT" && pathname === "/api/settings/secrets") {
      const body = (await readBody(req, 64 * 1024)).toString("utf8");
      let name;
      try {
        name = JSON.parse(body).name;
      } catch {
        /* refused below */
      }
      const stack = await this.stackFor(OWNER_TENANT);
      if (name === "JIRA_TOKEN" && stack.status === "ready") {
        this.forward(req, res, stack, pathname, { body });
        return true;
      }
    }
    this.answer(req, res, 403, { detail: "Not allowed" });
    return true;
  }

  // ── Stacks ──────────────────────────────────────────────────────────────

  async stackFor(tenant) {
    let stack = await this.supervisor.call("ensure", tenant);
    if (stack.status === "full" && (await this.makeRoom())) {
      stack = await this.supervisor.call("ensure", tenant);
    }
    if (stack.status === "ready") void this.seed(stack);
    return stack;
  }

  /** Whether stopping a stack would interrupt something nobody is watching. */
  async isBusy(stack) {
    const ask = async (path) => {
      const response = await this.fetch(
        `http://127.0.0.1:${stack.port}${path}`,
        {
          headers: { [KEY_HEADER]: stack.key },
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    };
    try {
      const chats = await ask("/api/conversations/search?limit=100");
      if (
        (chats.items ?? []).some((chat) => chat.execution_status === "running")
      ) {
        return true;
      }
      const automations = await ask("/api/automation/v1?limit=100");
      const scheduled = (automations.automations ?? []).some(
        (automation) => automation.enabled,
      );
      await this.supervisor.call("keep", stack.id, { keepRunning: scheduled });
      return scheduled;
    } catch {
      // Unknown counts as busy: better a full server than a lost run.
      return true;
    }
  }

  async stopIdle(idleForMs, limit = Infinity) {
    const { stacks } = await this.supervisor.call("list");
    const idle = stacks
      .filter(
        (stack) =>
          stack.status === "ready" &&
          stack.id !== OWNER_TENANT &&
          Date.now() - this.lastActive(stack) > idleForMs,
      )
      .sort((a, b) => this.lastActive(a) - this.lastActive(b));
    let stopped = 0;
    for (const stack of idle) {
      if (stopped >= limit) break;
      if (!(await this.isBusy(stack))) {
        await this.supervisor.call("stop", stack.id);
        stopped += 1;
      }
    }
    return stopped;
  }

  lastActive(stack) {
    return Math.max(this.activity.get(stack.id) ?? 0, stack.startedAt ?? 0);
  }

  async makeRoom() {
    const stopped = await this.stopIdle(IDLE_EVICT_MS, 1);
    if (!stopped) return false;
    // The stack needs a moment to go; the browser asks again in seconds.
    await new Promise((resolve) => {
      setTimeout(resolve, 2000);
    });
    return true;
  }

  // ── Models ──────────────────────────────────────────────────────────────

  /**
   * Gives a stack the Claude profiles with its own local key. The real
   * gateway token stays in this process: every agent can read whatever its
   * own server has saved.
   */
  async seed(stack) {
    this.llmKeys.add(stack.llmKey);
    if (!this.env.NEO_LLM_GATEWAY_TOKEN) return;
    if (this.seeded.get(stack.id) === stack.startedAt) return;
    this.seeded.set(stack.id, stack.startedAt);
    const base = `http://127.0.0.1:${stack.port}`;
    try {
      const { active_profile: active } = await this.fetch(
        `${base}/api/profiles`,
        {
          headers: { [KEY_HEADER]: stack.key },
        },
      ).then((response) => response.json());
      await loadClaudeModels({
        env: {
          NEO_BACKEND_URL: base,
          SESSION_API_KEY: stack.key,
          NEO_LLM_GATEWAY_TOKEN: stack.llmKey,
          NEO_LLM_GATEWAY_URL: `http://127.0.0.1:${LLM_PORT}`,
        },
        // Someone who already picked a model keeps it. A Claude one is picked
        // again: the settings hold a copy of the key it was picked with.
        activate:
          !active || CLAUDE_MODELS.includes(active)
            ? active || "claude-sonnet-5-5"
            : undefined,
        fetchImpl: this.fetch,
      });
    } catch (error) {
      this.seeded.delete(stack.id);
      log(`could not load the models: ${error.message}`);
    }
  }

  onModelRequest(req, res) {
    const refuse = (status, message) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          type: "error",
          error: { type: "authentication_error", message },
        }),
      );
    };
    const { pathname, search } = parseUrl(req) ?? {};
    const sent = req.headers["x-api-key"] ?? bearer(req) ?? "";
    if (![...this.llmKeys].some((key) => safeEqual(key, sent))) {
      refuse(401, "Unknown key");
      return;
    }
    if (!/^\/v1\/messages(\/count_tokens)?$/.test(pathname)) {
      refuse(404, "Not found");
      return;
    }
    const target = new URL(
      (this.env.NEO_LLM_GATEWAY_URL || DEFAULT_LLM_URL).replace(/\/+$/, "") +
        pathname +
        search,
    );
    const headers = { ...req.headers, host: target.host };
    for (const name of HOP_BY_HOP) delete headers[name];
    delete headers.authorization;
    headers["x-api-key"] = this.env.NEO_LLM_GATEWAY_TOKEN;
    const send = target.protocol === "http:" ? httpRequest : httpsRequest;
    const upstream = send(target, { method: req.method, headers }, (reply) => {
      res.writeHead(reply.statusCode ?? 502, downstreamHeaders(reply.headers));
      reply.pipe(res);
      reply.on("error", () => res.destroy());
    });
    upstream.on("error", () => {
      if (res.headersSent) res.destroy();
      else refuse(502, "The model service did not answer");
    });
    res.on("close", () => upstream.destroy());
    req.pipe(upstream);
  }

  // ── WebSockets ──────────────────────────────────────────────────────────

  onUpgrade(req, socket, head) {
    socket.on("error", () => socket.destroy());
    const url = parseUrl(req);
    const { origin } = req.headers;
    const preview = url && this.previewFor(req, url.pathname);
    if (preview) {
      this.appAddress(preview.tenant, preview.port)
        .then((host) =>
          forwardSocketToApp(req, socket, head, {
            host,
            port: preview.port,
            path: url.pathname + url.search,
          }),
        )
        .catch(() => socket.destroy());
      return;
    }
    if (
      !url?.pathname.startsWith("/sockets/") ||
      (origin && !this.origins.has(origin))
    ) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    this.sockets.handleUpgrade(req, socket, head, (client) =>
      this.onSocket(client, url),
    );
  }

  /**
   * Browsers cannot put a header on a WebSocket, so the first message proves
   * who it is. Nothing reaches a stack before that. A later message of the
   * same shape renews the session when the browser's token is refreshed.
   */
  onSocket(client, url) {
    url.searchParams.delete("session_api_key");
    let upstream = null;
    let tenant = null;
    let expiresAt = 0;
    let proving = false;
    const waiting = [];

    const authTimer = setTimeout(
      () => client.close(4001, "Sign in to use Neo."),
      AUTH_TIMEOUT_MS,
    );
    const watch = setInterval(() => {
      if (!tenant) return;
      this.activity.set(tenant, Date.now());
      if (Date.now() > expiresAt + SOCKET_GRACE_MS) {
        client.close(4001, "Your session ended.");
      }
    }, 30_000);

    const authenticate = async (token) => {
      const who = await this.identity.verify(token);
      if (client.readyState !== WebSocket.OPEN) return;
      if (!who.tenant || (tenant && who.tenant !== tenant)) {
        client.close(4001, who.detail ?? "Sign in to use Neo.");
        return;
      }
      expiresAt = who.expiresAt;
      if (tenant) return;
      tenant = who.tenant;
      clearTimeout(authTimer);
      this.activity.set(tenant, Date.now());
      const stack = await this.stackFor(tenant);
      if (client.readyState !== WebSocket.OPEN) return;
      if (stack.status !== "ready") {
        client.close(1013, "Neo is starting.");
        return;
      }
      upstream = new WebSocket(
        `ws://127.0.0.1:${stack.port}${url.pathname}${url.search}`,
        {
          headers: { [KEY_HEADER]: stack.key },
          maxPayload: MAX_SOCKET_MESSAGE,
        },
      );
      upstream.on("open", () => {
        for (const [data, binary] of waiting.splice(0)) {
          upstream.send(data, { binary });
        }
      });
      upstream.on("message", (data, binary) => client.send(data, { binary }));
      upstream.on("close", (code, reason) => {
        // 1005 and 1006 may be reported but never sent.
        const sendable =
          (code >= 1000 &&
            code <= 1014 &&
            ![1004, 1005, 1006].includes(code)) ||
          (code >= 3000 && code <= 4999);
        client.close(sendable ? code : 1011, sendable ? reason : "");
      });
      upstream.on("error", () => client.close(1011));
    };

    const authToken = (data, binary) => {
      if (binary || data.length > 16_384) return null;
      try {
        const message = JSON.parse(data.toString("utf8"));
        return message?.type === "auth"
          ? String(message.session_api_key ?? "")
          : null;
      } catch {
        return null;
      }
    };

    client.on("message", (data, binary) => {
      const token = authToken(data, binary);
      if (token !== null) {
        proving = true;
        authenticate(token).catch((error) => {
          log(`socket failed: ${error.message}`);
          client.close(1011);
        });
        return;
      }
      if (!proving) client.close(4001, "Sign in to use Neo.");
      else if (upstream?.readyState === WebSocket.OPEN) {
        upstream.send(data, { binary });
      } else if (waiting.length < 100) waiting.push([data, binary]);
      else client.close(1008);
    });
    const end = () => {
      clearTimeout(authTimer);
      clearInterval(watch);
      upstream?.terminate();
    };
    client.on("close", end);
    client.on("error", end);
  }
}

/** Talks to supervisor.mjs over its Unix socket. */
export class SupervisorClient {
  constructor(socketPath) {
    this.socketPath = socketPath;
  }

  call(command, id, extra = {}) {
    return new Promise((resolve, reject) => {
      const req = httpRequest(
        {
          socketPath: this.socketPath,
          method: "POST",
          path: "/",
          timeout: 10_000,
        },
        (res) => {
          let body = "";
          res.on("data", (chunk) => {
            body += chunk;
          });
          res.on("end", () => {
            try {
              const answer = JSON.parse(body);
              if (res.statusCode === 200) resolve(answer);
              else reject(new Error(answer.error));
            } catch (error) {
              reject(error);
            }
          });
        },
      );
      req.on("timeout", () => req.destroy(new Error("supervisor timeout")));
      req.on("error", reject);
      req.end(JSON.stringify({ command, id, ...extra }));
    });
  }
}

function main() {
  const { env } = process;
  const gateway = new Gateway({
    env,
    supervisor: new SupervisorClient(env.NEO_SUPERVISOR_SOCKET),
  });
  if (!gateway.identity.configured) {
    // Every request is then refused: closed is the only safe default.
    log(
      "ERROR: SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY are not set, so nobody can be let in.",
    );
  }
  if (gateway.identity.owners.size === 0) {
    log("NEO_OWNER_EMAILS is not set: nobody can open the existing data.");
  }
  const port = Number(env.PORT || 8000);
  gateway.server.listen(port, "::", () => log(`listening on ${port}`));
  createServer((req, res) => gateway.onModelRequest(req, res)).listen(
    LLM_PORT,
    "127.0.0.1",
  );
  let ticks = 0;
  const tick = async () => {
    try {
      const { stacks } = await gateway.supervisor.call("list");
      stacks
        .filter((stack) => stack.status === "ready")
        .forEach((stack) => void gateway.seed(stack));
      ticks += 1;
      if (ticks % 6 === 0) await gateway.stopIdle(IDLE_STOP_MS);
    } catch (error) {
      log(`housekeeping failed: ${error.message}`);
    }
  };
  setInterval(tick, 10_000);
  process.on("SIGTERM", () => process.exit(0));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
