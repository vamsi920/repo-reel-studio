import { AuthRetryableFetchError } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  USER_SESSION_MARKER,
  getAgentServerSessionApiKey,
} from "#/api/agent-server-config";
import { readStoredBackends } from "#/api/backend-registry/storage";
import {
  installUserSessions,
  signUserRequest,
  withUserSession,
} from "#/api/hosted-session";
import { sendWebSocketAuth } from "#/utils/websocket-auth";

const HOST = "https://agents.example.com";

type Session = {
  access_token: string;
  user: { is_anonymous?: boolean };
} | null;

const { auth } = vi.hoisted(() => ({
  auth: {
    session: null as unknown,
    changed: (() => {}) as (event: string, session: unknown) => void,
    error: null as unknown,
    getSession: async () => ({
      data: { session: auth.session },
      error: auth.error,
    }),
    onAuthStateChange: (listener: (e: string, s: unknown) => void) => {
      auth.changed = listener;
    },
  },
}));
vi.mock("#/lib/data-platform/client", () => ({
  supabase: { auth },
  isSupabaseConfigured: true,
}));

const signIn = (session: Session) => {
  auth.session = session;
};
const person: Session = { access_token: "token-1", user: {} };
const marked = { headers: { "X-Session-API-Key": USER_SESSION_MARKER } };

describe("the hosted site", () => {
  let send: ReturnType<typeof vi.fn<typeof fetch>>;
  const headersOf = (call: number) =>
    new Headers(send.mock.calls[call][1]?.headers);

  beforeEach(() => {
    localStorage.clear();
    vi.stubEnv("VITE_AGENT_ACCESS", "user-session");
    vi.stubEnv("VITE_BACKEND_BASE_URL", HOST);
    vi.stubEnv("VITE_SESSION_API_KEY", "a-real-server-key");
    send = vi.fn<typeof fetch>(async () => Response.json({}));
    signIn(person);
  });
  afterEach(() => {
    auth.error = null;
    vi.unstubAllEnvs();
  });

  it("reports a sign-in that could not be renewed as a network failure, not a 401", async () => {
    signIn(null);
    auth.error = new AuthRetryableFetchError("Failed to fetch", 0);

    await expect(
      withUserSession(send)(`${HOST}/api/settings`, marked),
    ).rejects.toThrow("Failed to fetch");
    expect(send).not.toHaveBeenCalled();
  });

  it("never uses a session key, even when the build machine has one", () => {
    expect(getAgentServerSessionApiKey()).toBe(USER_SESSION_MARKER);
  });

  it("drops the shared key a returning browser still has saved", () => {
    const saved = (id: string, host: string) => ({
      id,
      name: id,
      host,
      apiKey: "old-shared-key",
      kind: "local",
    });
    localStorage.setItem(
      "openhands-backends",
      JSON.stringify([
        saved("default-local", HOST),
        saved("added-by-hand", HOST),
        saved("my-laptop", "http://localhost:8000"),
      ]),
    );
    expect(readStoredBackends().map((backend) => backend.apiKey)).toEqual([
      USER_SESSION_MARKER,
      USER_SESSION_MARKER,
      "old-shared-key",
    ]);
    expect(localStorage.getItem("openhands-backends")).toContain(
      USER_SESSION_MARKER,
    );
  });

  it("sends the visitor's own sign-in to the agent server", async () => {
    await withUserSession(send)(`${HOST}/api/settings`, {
      ...marked,
      method: "POST",
      body: "{}",
    });
    expect(headersOf(0).get("Authorization")).toBe("Bearer token-1");
    expect(headersOf(0).has("X-Session-API-Key")).toBe(false);
    expect(send.mock.calls[0][1]).toMatchObject({ method: "POST", body: "{}" });
  });

  it.each([
    ["signed out", null],
    ["anonymous", { access_token: "t", user: { is_anonymous: true } }],
  ])("sends nothing at all when %s", async (_state, session) => {
    signIn(session);
    const response = await withUserSession(send)(`${HOST}/api/x`, marked);
    expect(response.status).toBe(401);
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    "https://elsewhere.example.com/api/settings",
    "http://agents.example.com/api/settings",
  ])("never sends the sign-in to %s", async (url) => {
    await withUserSession(send)(url, marked);
    expect(headersOf(0).has("Authorization")).toBe(false);
  });

  it("leaves requests to a backend with its own key alone", async () => {
    const own = { headers: { "X-Session-API-Key": "laptop" } };
    await withUserSession(send)(`${HOST}/api/settings`, own);
    expect(send).toHaveBeenCalledWith(`${HOST}/api/settings`, own);
  });

  it("signs automation calls the same way", async () => {
    const headers = new Headers(marked.headers);
    await signUserRequest({ baseURL: HOST, headers });
    expect(headers.get("Authorization")).toBe("Bearer token-1");
    expect(headers.has("X-Session-API-Key")).toBe(false);
  });

  it("signs sockets, renews them, and closes them on sign-out", async () => {
    const plainFetch = window.fetch;
    installUserSessions((socket) =>
      sendWebSocketAuth(socket, USER_SESSION_MARKER),
    );
    await vi.waitFor(() => expect(window.fetch).not.toBe(plainFetch));
    await Promise.resolve();
    const socket = {
      url: `${HOST.replace("https", "wss")}/sockets/events/1`,
      readyState: WebSocket.OPEN,
      send: vi.fn(),
      close: vi.fn(),
      addEventListener: vi.fn(),
    } as unknown as WebSocket;
    const sent = () =>
      vi
        .mocked(socket.send)
        .mock.calls.map(([text]) => JSON.parse(String(text)).session_api_key);

    sendWebSocketAuth(socket, USER_SESSION_MARKER);
    auth.changed("TOKEN_REFRESHED", { access_token: "token-2", user: {} });
    expect(sent()).toEqual(["token-1", "token-2"]);
    auth.changed("SIGNED_OUT", null);
    expect(socket.close).toHaveBeenCalled();
    window.fetch = plainFetch;
  });
});
