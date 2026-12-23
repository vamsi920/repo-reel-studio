import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { hostedAppTarget } from "#/api/app-preview";
import {
  setActiveSelection,
  setRegisteredBackends,
  __resetActiveStoreForTests,
} from "#/api/backend-registry/active-store";
import { USER_SESSION_MARKER } from "#/api/agent-server-config";
import { BrowserChromeBar } from "#/components/features/browser/browser-chrome-bar";
import { anchor } from "#/components/features/markdown/anchor";
import { displayErrorToast } from "#/utils/custom-toast-handlers";

vi.mock("#/utils/custom-toast-handlers", () => ({
  displayErrorToast: vi.fn(),
}));

const HOST = "https://agents.example.com";

function useBackend(host: string) {
  setRegisteredBackends([
    { id: "b", name: "b", host, apiKey: "k", kind: "local" },
  ]);
  setActiveSelection({ backendId: "b" } as never);
}

describe("links to an app the agent started", () => {
  let tab: {
    opener: unknown;
    close: ReturnType<typeof vi.fn>;
    location: { replace: ReturnType<typeof vi.fn> };
  };
  let send: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.stubEnv("VITE_AGENT_ACCESS", "user-session");
    vi.stubEnv("VITE_BACKEND_BASE_URL", HOST);
    useBackend(HOST);
    tab = { opener: window, close: vi.fn(), location: { replace: vi.fn() } };
    vi.stubGlobal(
      "open",
      vi.fn(() => tab),
    );
    send = vi.fn(async () => Response.json({ path: "/neo-preview?ticket=t" }));
    vi.stubGlobal("fetch", send);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    __resetActiveStoreForTests();
  });

  it("open through the hosted server from the chat and the Browser panel", async () => {
    render(
      <>
        {anchor({ href: "http://localhost:8765/a?b=1", children: "the app" })}
        <BrowserChromeBar url="http://127.0.0.1:8765/" hasPage />
      </>,
    );
    await userEvent.click(screen.getByRole("link", { name: "the app" }));
    await waitFor(() =>
      expect(tab.location.replace).toHaveBeenCalledWith(
        `${HOST}/neo-preview?ticket=t`,
      ),
    );
    expect(tab.opener).toBeNull();
    const [url, init] = send.mock.calls[0];
    expect(String(url)).toBe(`${HOST}/api/neo-preview`);
    expect(init.headers["X-Session-API-Key"]).toBe(USER_SESSION_MARKER);
    expect(JSON.parse(init.body)).toEqual({ port: 8765, path: "/a?b=1" });

    await userEvent.click(screen.getByTestId("browser-chrome-open-external"));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  });

  it("say so when the app is no longer running", async () => {
    send.mockResolvedValue(Response.json({}, { status: 409 }));
    render(anchor({ href: "http://localhost:8765/", children: "the app" }));
    await userEvent.click(screen.getByRole("link", { name: "the app" }));
    await waitFor(() =>
      expect(displayErrorToast).toHaveBeenCalledWith("BROWSER$APP_NOT_RUNNING"),
    );
    expect(tab.close).toHaveBeenCalled();
  });

  it("leave every other link alone", () => {
    expect(hostedAppTarget("http://0.0.0.0:3000")).toEqual({
      port: 3000,
      path: "/",
    });
    for (const link of [
      "https://example.com:8765/",
      "http://localhost/",
      "ftp://localhost:21000/",
      "/settings",
      "",
    ]) {
      expect(hostedAppTarget(link)).toBeNull();
    }
    // A backend on the person's own computer: localhost is right already.
    useBackend("http://localhost:8000");
    expect(hostedAppTarget("http://localhost:8765/")).toBeNull();
    useBackend(HOST);
    vi.stubEnv("VITE_AGENT_ACCESS", "");
    expect(hostedAppTarget("http://localhost:8765/")).toBeNull();
  });
});
