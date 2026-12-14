// @spec NB-013 — Public Neo Bots launch page
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { beforeAll, describe, expect, it, vi } from "vitest";
import routes from "#/routes";

vi.mock("#/lib/data-platform/client", () => ({
  isSupabaseConfigured: false,
  supabase: null,
}));

const { default: MeetBots } = await import("#/routes/meet-bots");
const { signedOutDestination } =
  await import("#/components/features/landing/bots-page-copy");

beforeAll(() => {
  // framer-motion's whileInView needs an IntersectionObserver in jsdom.
  globalThis.IntersectionObserver ??= class {
    observe() {}

    unobserve() {}

    disconnect() {}

    takeRecords() {
      return [];
    }
  } as unknown as typeof IntersectionObserver;
});

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={["/meet-bots"]}>
        <MeetBots />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Meet Neo Bots page", () => {
  it("is a top-level route outside the signed-in layout", () => {
    const route = routes.find((entry) => entry.path === "meet-bots");

    expect(route?.file).toBe("routes/meet-bots.tsx");
  });

  it("sends every build button to the real bots gallery", () => {
    renderPage();

    expect(screen.getByTestId("bots-page-hero-cta")).toHaveAttribute(
      "href",
      "/bots",
    );
    expect(
      within(screen.getByTestId("bots-crew-software-factory")).getByRole(
        "link",
      ),
    ).toHaveAttribute("href", "/bots");
  });

  it("lets a visitor restyle the demo bot", async () => {
    renderPage();
    const owl = screen.getByTestId("bots-build-species-owl");

    await userEvent.click(owl);

    expect(owl).toHaveAttribute("aria-pressed", "true");
  });

  it("answers an approval card in place", async () => {
    renderPage();

    await userEvent.click(screen.getByTestId("bots-control-approve-0"));

    expect(
      await within(screen.getByTestId("bots-control-card-0")).findByText(
        "Approved. Neo ran it.",
      ),
    ).toBeInTheDocument();
  });

  it.each([
    ["/bots", "/meet-bots"],
    ["/bots/", "/meet-bots"],
    ["/bots/bot-123", "/login"],
    ["/conversations", "/login"],
  ])("sends a signed-out visitor on %s to %s", (path, destination) => {
    expect(signedOutDestination(path)).toBe(destination);
  });
});
