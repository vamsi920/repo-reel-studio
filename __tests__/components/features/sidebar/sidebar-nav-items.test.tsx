import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { renderWithProviders } from "test-utils";
import { createCommandMenuItems } from "#/components/features/command-menu/command-menu-items";
import { SidebarNavItems } from "#/components/features/sidebar/sidebar-nav-items";
import { useSidebarLayoutStore } from "#/stores/sidebar-layout-store";
import { useBotsStore } from "#/stores/bots-store";
import { useBotsLiveStore } from "#/stores/bots-live-store";

const open = (collapsed = false) =>
  renderWithProviders(
    <SidebarNavItems
      collapsed={collapsed}
      currentPath="/conversations"
      isExtensionsActive={false}
    />,
  );

beforeEach(() => {
  useBotsStore.getState().reset();
  useBotsLiveStore.setState({ byBot: {} });
  useSidebarLayoutStore.getState().resetLayout();
});

describe("SidebarNavItems", () => {
  it("lists the bots first, with what each is doing and what waits on you", () => {
    const store = useBotsStore.getState();
    const forge = store.createBot({ name: "Forge" })!;
    const pulse = store.createBot({ name: "Pulse" })!;
    store.setConversationId(forge.id, "c1");
    useBotsLiveStore
      .getState()
      .setLive(forge.id, { status: "running", costUsd: null });
    store.setPinned(pulse.id, true);

    open();

    const links = screen.getAllByRole("link");
    expect(links[0]).toHaveAttribute("data-testid", "sidebar-bots-link");
    const roster = within(screen.getByTestId("sidebar-bots"))
      .getAllByRole("link")
      .map((link) => link.textContent);
    expect(roster.indexOf("Pulse")).toBeLessThan(roster.indexOf("Forge"));
    expect(screen.getByTestId(`sidebar-bot-${forge.id}`)).toHaveAttribute(
      "data-presence",
      "working",
    );
  });

  it("leaves every section reachable from the command menu when hidden", () => {
    open();
    const commands = createCommandMenuItems({
      toggleSidebar: () => {},
      openOnboardingAgent: () => {},
      startTutorial: () => {},
      openAiGuide: () => {},
    }).map((item) => item.to);
    for (const link of screen.getAllByRole("link")) {
      const path = link.getAttribute("href")!.split("?")[0];
      expect(commands).toContain(path);
    }
  });

  it("hides and reorders sections from the customizer, and resets", async () => {
    open();
    fireEvent.click(screen.getByTestId("sidebar-customize-open"));
    fireEvent.click(await screen.findByTestId("sidebar-customizer-show-synth"));
    fireEvent.click(screen.getByTestId("sidebar-customizer-up-customize"));

    expect(screen.queryByTestId("sidebar-synth-link")).not.toBeInTheDocument();
    expect(screen.getAllByRole("link")[0]).toHaveAttribute(
      "data-testid",
      "sidebar-skills-link",
    );

    fireEvent.click(screen.getByTestId("sidebar-customizer-reset"));
    expect(screen.getByTestId("sidebar-synth-link")).toBeInTheDocument();
    expect(screen.getAllByRole("link")[0]).toHaveAttribute(
      "data-testid",
      "sidebar-bots-link",
    );
  });
});
