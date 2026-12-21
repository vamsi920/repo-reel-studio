import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoutesStub, Link } from "react-router";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "#/root";
import { server } from "#/mocks/node";
import { __resetActiveStoreForTests } from "#/api/backend-registry/active-store";
import { ActiveBackendProvider } from "#/contexts/active-backend-context";

const auth = vi.hoisted(() => ({
  session: null as null | {
    access_token: string;
    user: { id: string; is_anonymous: boolean };
  },
}));

vi.mock("#/lib/data-platform/client", () => ({
  isSupabaseConfigured: true,
  supabase: {
    // Nothing stored in the cloud for this person yet.
    from: () => ({
      select: () => ({ in: async () => ({ data: [], error: null }) }),
      upsert: async () => ({ error: null }),
    }),
    auth: {
      getSession: async () => ({
        data: { session: auth.session },
        error: null,
      }),
      onAuthStateChange: () => ({
        data: { subscription: { unsubscribe: () => {} } },
      }),
    },
  },
}));

const PROBE_RETRIES_MS = 10_000;

const page = (testId: string) =>
  function Page() {
    return <div data-testid={testId} />;
  };

function LoginPage() {
  return (
    <>
      <input data-testid="email" />
      <Link to="/" data-testid="home-link" />
    </>
  );
}

const RouterStub = createRoutesStub([
  {
    Component: App,
    children: [
      { path: "/", Component: page("landing") },
      { path: "/login", Component: LoginPage },
      { path: "/logout", Component: page("logout") },
      { path: "/conversations", Component: page("conversations") },
    ],
  },
]);

function renderAt(path: string) {
  render(<RouterStub initialEntries={[path]} />, {
    wrapper: ({ children }) => (
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <ActiveBackendProvider>{children}</ActiveBackendProvider>
      </QueryClientProvider>
    ),
  });
}

// The server probe answers 401 only after its retries.
const settle = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(PROBE_RETRIES_MS);
  });

describe("hosted site sign-in gate", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    window.localStorage.clear();
    vi.unstubAllEnvs();
    vi.stubEnv("VITE_AGENT_ACCESS", "user-session");
    auth.session = null;
    __resetActiveStoreForTests();
    server.use(
      http.get("*/server_info", () =>
        HttpResponse.json({ detail: "Sign in to use Neo." }, { status: 401 }),
      ),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps what a signed-out visitor typed on the sign-in page", async () => {
    renderAt("/login");
    fireEvent.change(await screen.findByTestId("email"), {
      target: { value: "someone@example.com" },
    });

    await settle();

    expect(screen.getByTestId("email")).toHaveValue("someone@example.com");
  });

  it("lets a signed-out visitor leave the sign-in page for the home page", async () => {
    renderAt("/login");
    fireEvent.click(await screen.findByTestId("home-link"));

    await settle();

    expect(screen.getByTestId("landing")).toBeInTheDocument();
  });

  it("signs out when the server refuses a stored sign-in", async () => {
    auth.session = {
      access_token: "refused",
      user: { id: "user-1", is_anonymous: false },
    };

    renderAt("/conversations");

    await settle();

    expect(screen.getByTestId("logout")).toBeInTheDocument();
  });
});
