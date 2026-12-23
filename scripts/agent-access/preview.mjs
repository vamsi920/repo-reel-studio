/**
 * Lets a person open an app their own agent started ("run it so I can see
 * it"). `http://localhost:8765` means the visitor's computer in their
 * browser, not this server, so the link an agent gives can never open.
 *
 * The signed-in page asks for a ticket, good for a minute, and opens it in a
 * tab. The ticket becomes a cookie that sends that browser's own visits to
 * this address to the app, so root-relative links, `/api` calls and sockets
 * inside the app work unchanged. The cookie is `SameSite=Lax`: calls made by
 * Neo's pages come from another site and never carry it.
 *
 * Only a port that the person's own Unix user listens on is ever reached.
 */
import { request as httpRequest } from "node:http";

import { safeEqual } from "./identity.mjs";
import { isTenantId } from "./tenants.mjs";

export const PREVIEW_COOKIE = "neo_preview";
export const PREVIEW_PATH = "/neo-preview";
export const PREVIEW_API_PATH = "/api/neo-preview";

const TICKET_MS = 60_000;
const PREVIEW_MS = 12 * 60 * 60_000;
/** Ours, never the app's: not passed in, and not to be set by it. */
const OUR_COOKIES = new Set([PREVIEW_COOKIE, "oh_workspace_session_key"]);
const PER_CONNECTION = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

export function isPreviewPort(port) {
  return Number.isInteger(port) && port >= 1024 && port <= 65_535;
}

/** A path on the app itself; anything that could name another site is "/". */
export function safePath(value) {
  if (typeof value !== "string" || !value.startsWith("/")) return "/";
  try {
    const url = new URL(value, "http://app.invalid");
    if (url.host !== "app.invalid") return "/";
    // A path such as "/.//evil.example" is normalised into "//evil.example".
    const path = `${url.pathname}${url.search}${url.hash}`;
    return path.startsWith("//") ? "/" : path;
  } catch {
    return "/";
  }
}

/** `purpose` keeps a ticket, a preview cookie and other signatures apart. */
function issue(identity, purpose, tenant, port, lifetime) {
  const text = `${tenant}.${port}.${identity.now() + lifetime}`;
  return `${text}.${identity.sign(`${purpose}:${text}`)}`;
}

function open(identity, purpose, value) {
  const [tenant, port, until, signature] = String(value ?? "").split(".");
  const valid =
    signature &&
    identity.cookieSecret &&
    safeEqual(
      signature,
      identity.sign(`${purpose}:${tenant}.${port}.${until}`),
    ) &&
    Number(until) > identity.now() &&
    isTenantId(tenant) &&
    isPreviewPort(Number(port));
  return valid ? { tenant, port: Number(port) } : null;
}

export const issueTicket = (identity, tenant, port) =>
  issue(identity, "preview-ticket", tenant, port, TICKET_MS);
export const openTicket = (identity, value) =>
  open(identity, "preview-ticket", value);

export function previewCookie(identity, { tenant, port }) {
  const value = issue(identity, "preview", tenant, port, PREVIEW_MS);
  return `${PREVIEW_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax`;
}

/** The app this browser is looking at, or null. */
export function previewOf(identity, cookieHeader) {
  for (const pair of (cookieHeader ?? "").split(/;\s*/)) {
    if (pair.startsWith(`${PREVIEW_COOKIE}=`)) {
      const preview = open(
        identity,
        "preview",
        pair.slice(PREVIEW_COOKIE.length + 1),
      );
      if (preview) return preview;
    }
  }
  return null;
}

/** What the app sees: the request as it would arrive on the same computer. */
export function appRequestHeaders(headers, port) {
  const local = `localhost:${port}`;
  const result = {};
  for (const [name, value] of Object.entries(headers)) {
    if (!PER_CONNECTION.has(name)) result[name] = value;
  }
  const publicHost = headers.host;
  result.host = local;
  // Frameworks compare these with the host to stop forged requests.
  for (const name of ["origin", "referer"]) {
    try {
      const url = new URL(headers[name]);
      if (url.host === publicHost) {
        result[name] =
          name === "origin"
            ? `http://${local}`
            : `http://${local}${url.pathname}${url.search}`;
      }
    } catch {
      /* absent, or "null" */
    }
  }
  const cookies = (headers.cookie ?? "")
    .split(/;\s*/)
    .filter((pair) => pair && !OUR_COOKIES.has(pair.split("=")[0].trim()));
  if (cookies.length > 0) result.cookie = cookies.join("; ");
  else delete result.cookie;
  return result;
}

/** What the browser sees: redirects and cookies that still work here. */
export function appResponseHeaders(headers, port) {
  const result = {};
  for (const [name, value] of Object.entries(headers)) {
    if (!PER_CONNECTION.has(name)) result[name] = value;
  }
  if (headers.location) {
    try {
      const url = new URL(headers.location);
      if (
        ["localhost", "127.0.0.1", "0.0.0.0", "[::1]"].includes(url.hostname) &&
        Number(url.port) === port
      ) {
        result.location = safePath(`${url.pathname}${url.search}${url.hash}`);
      }
    } catch {
      /* already relative */
    }
  }
  if (headers["set-cookie"]) {
    result["set-cookie"] = headers["set-cookie"]
      .filter((cookie) => !OUR_COOKIES.has(cookie.split("=")[0].trim()))
      .map((cookie) => cookie.replace(/;\s*domain=[^;]*/gi, ""));
  }
  return result;
}

const NOT_RUNNING = (port) => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>The app is not running</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; margin: 20vh auto; max-width: 28rem; padding: 0 1.5rem; }
</style>
<h1>The app is not running</h1>
<p>Nothing answers on port ${port} any more. Ask Neo in the chat to start the app again, then reload this page.</p>
</html>
`;

function answerNotRunning(res, port) {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.writeHead(502, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(NOT_RUNNING(port));
}

/** Passes one request on. `host` is null when the app is not running. */
export function forwardToApp(req, res, { host, port, path }) {
  if (!host) {
    answerNotRunning(res, port);
    return;
  }
  const upstream = httpRequest(
    {
      host,
      port,
      method: req.method,
      path,
      headers: appRequestHeaders(req.headers, port),
    },
    (reply) => {
      res.writeHead(
        reply.statusCode ?? 502,
        appResponseHeaders(reply.headers, port),
      );
      reply.pipe(res);
      reply.on("error", () => res.destroy());
    },
  );
  upstream.on("error", () => {
    if (!res.destroyed) answerNotRunning(res, port);
  });
  res.on("close", () => upstream.destroy());
  req.pipe(upstream);
}

/** The same for a socket (live reload, chat apps). */
export function forwardSocketToApp(req, socket, head, { host, port, path }) {
  const refuse = () => {
    if (!socket.destroyed) {
      socket.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
    }
  };
  if (!host) {
    refuse();
    return;
  }
  const upstream = httpRequest({
    host,
    port,
    path,
    headers: {
      ...appRequestHeaders(req.headers, port),
      connection: "Upgrade",
      upgrade: req.headers.upgrade,
    },
  });
  upstream.on("upgrade", (reply, appSocket, appHead) => {
    const lines = ["HTTP/1.1 101 Switching Protocols"];
    for (let i = 0; i < reply.rawHeaders.length; i += 2) {
      if (reply.rawHeaders[i].toLowerCase() !== "set-cookie") {
        lines.push(`${reply.rawHeaders[i]}: ${reply.rawHeaders[i + 1]}`);
      }
    }
    socket.write(`${lines.join("\r\n")}\r\n\r\n`);
    if (appHead.length > 0) socket.write(appHead);
    if (head.length > 0) appSocket.write(head);
    appSocket.on("error", () => socket.destroy());
    appSocket.on("close", () => socket.destroy());
    socket.on("close", () => appSocket.destroy());
    appSocket.pipe(socket).pipe(appSocket);
  });
  upstream.on("response", refuse);
  upstream.on("error", refuse);
  upstream.end();
}
