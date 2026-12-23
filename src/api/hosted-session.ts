/**
 * Signs calls to the hosted agent server with the visitor's own sign-in.
 *
 * The hosted site has no session key to send: anything built into a public
 * page is public. Where the rest of the app expects a backend key it holds
 * {@link USER_SESSION_MARKER}, which opens nothing, and this module swaps the
 * marker for the current Supabase access token at the last moment, and only on
 * requests to the configured backend. The gateway in
 * `scripts/agent-access/gateway.mjs` checks that token.
 *
 * See AGENTS.md, "Agent access".
 */
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { supabase } from "#/lib/data-platform/client";
import {
  USER_SESSION_MARKER,
  getAgentServerBaseUrl,
  usesUserSessions,
} from "./agent-server-config";

const SESSION_KEY_HEADER = "X-Session-API-Key";
const SIGN_IN_REQUIRED = "Sign in to use Neo.";

/** The latest access token, for sockets, which must authenticate at once. */
let currentToken: string | null = null;
const openSockets = new Set<WebSocket>();

/**
 * The signed-in person's token, renewed first when it has run out. Throws
 * when the renewal could not reach the sign-in service: the person is still
 * signed in, so callers must see a network failure and not a 401.
 */
export async function getAccessToken(): Promise<string | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.auth.getSession();
  const { session } = data;
  if (!session && isAuthRetryableFetchError(error)) throw error;
  currentToken =
    session && !session.user.is_anonymous ? session.access_token : null;
  return currentToken;
}

export function isHostedBackend(url: string): boolean {
  const backend = getAgentServerBaseUrl();
  if (!backend) return false;
  try {
    const target = new URL(url, window.location.href);
    const server = new URL(backend);
    // `wss:` is `https:` for a socket; a downgrade to plain text is not.
    return (
      target.host === server.host &&
      target.protocol.replace(/^ws/, "http") === server.protocol
    );
  } catch {
    return false;
  }
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
}

/**
 * `fetch` for a hosted build. A signed-out visitor gets a 401 without any
 * request leaving the browser.
 */
export function withUserSession(send: typeof fetch): typeof fetch {
  return async (input, init) => {
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    if (
      headers.get(SESSION_KEY_HEADER) !== USER_SESSION_MARKER ||
      !isHostedBackend(urlOf(input))
    ) {
      return send(input, init);
    }
    const token = await getAccessToken();
    if (!token) {
      return Response.json({ detail: SIGN_IN_REQUIRED }, { status: 401 });
    }
    headers.delete(SESSION_KEY_HEADER);
    headers.set("Authorization", `Bearer ${token}`);
    return send(input, { ...init, headers });
  };
}

/** The same swap for the automation client, which does not use `fetch`. */
export async function signUserRequest(config: {
  baseURL?: string;
  headers: {
    get(name: string): unknown;
    set(name: string, value: string): unknown;
    delete(name: string): unknown;
  };
}): Promise<void> {
  if (
    !usesUserSessions() ||
    config.headers.get(SESSION_KEY_HEADER) !== USER_SESSION_MARKER ||
    !isHostedBackend(config.baseURL ?? "")
  ) {
    return;
  }
  const token = await getAccessToken();
  if (!token) throw new Error(SIGN_IN_REQUIRED);
  config.headers.delete(SESSION_KEY_HEADER);
  config.headers.set("Authorization", `Bearer ${token}`);
}

/**
 * What a socket's first message should carry. Remembers the socket so a
 * refreshed sign-in is passed on before the old one runs out.
 */
export function socketCredential(
  socket: Pick<WebSocket, "send"> & Partial<WebSocket>,
  sessionApiKey: string,
): string {
  if (
    sessionApiKey !== USER_SESSION_MARKER ||
    !isHostedBackend(socket.url ?? "")
  ) {
    return sessionApiKey;
  }
  const tracked = socket as WebSocket;
  openSockets.add(tracked);
  tracked.addEventListener?.("close", () => openSockets.delete(tracked));
  return currentToken ?? "";
}

/** Called once at start-up. Does nothing outside a hosted build. */
export function installUserSessions(
  renewSocket: (socket: WebSocket) => void,
): void {
  if (!usesUserSessions() || !supabase) return;
  window.fetch = withUserSession(window.fetch.bind(window));
  getAccessToken().catch(() => {}); // the next request asks again
  supabase.auth.onAuthStateChange((_event, session) => {
    const token =
      session && !session.user.is_anonymous ? session.access_token : null;
    if (token === currentToken) return;
    currentToken = token;
    openSockets.forEach((socket) => {
      // Signed out: stop listening now, not when the old token expires.
      if (!token) socket.close();
      else if (socket.readyState === WebSocket.OPEN) renewSocket(socket);
    });
  });
}
