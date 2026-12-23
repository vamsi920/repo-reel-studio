import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  CommandMenu,
  CommandMenuHost,
  CommandMenuTrigger,
} from "#/components/features/command-menu";
import { COMMAND_MENU_ROUTE } from "#/components/features/command-menu/command-menu-items";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import { useCommandMenuStore } from "#/stores/command-menu-store";
import { useSidebarStore } from "#/stores/sidebar-store";
import { useTutorialStore } from "#/components/features/tutorial/tutorial-store";
import { renderWithProviders } from "../../../../test-utils";

const OPEN_LABEL_KEY = "COMMAND_MENU$OPEN_LABEL";
const SEARCH_LABEL_KEY = "COMMAND_MENU$SEARCH_LABEL";
const AUTOMATIONS_TITLE_KEY = "COMMAND_MENU$AUTOMATIONS_TITLE";
const NEW_CHAT_TITLE_KEY = "COMMAND_MENU$NEW_CHAT_TITLE";
const SECRETS_TITLE_KEY = "COMMAND_MENU$SECRETS_SETTINGS_TITLE";
const TOGGLE_SIDEBAR_TITLE_KEY = "COMMAND_MENU$TOGGLE_SIDEBAR_TITLE";
const START_TUTORIAL_TITLE_KEY = "COMMAND_MENU$START_TUTORIAL_TITLE";

// The pinned package may publish an interface manifest whose literal copy
// replaces the host's translations. Pin the candidate to "not published" so
// these tests exercise the host defaults whatever the package ships.
vi.mock("#/manifests/manifest-sources", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#/manifests/manifest-sources")>()),
  AUTOMATION_INTERFACE_CANDIDATE: undefined,
}));

const BEHIND_LINK_TEXT = "behind";

const navigateMock = vi.fn();

function renderCommandMenu(navigate = navigateMock, menu = <CommandMenu />) {
  const view = renderWithProviders(menu, {
    navigation: { navigate },
  });

  return { ...view, navigate };
}

beforeEach(() => {
  navigateMock.mockReset();
  window.localStorage.clear();
  useCommandMenuStore.setState({ isOpen: false, query: "" });
  useSidebarStore.setState({ collapsed: false });
  useTutorialStore.setState({ isOpen: false, stepIndex: 0, isPlaying: false });
});

describe("CommandMenu", () => {
  it("opens from the global command-k shortcut and closes with escape", async () => {
    renderCommandMenu(navigateMock, <CommandMenuHost />);

    fireEvent.keyDown(window, { key: "k", metaKey: true });

    const searchInput = await screen.findByRole("combobox", {
      name: SEARCH_LABEL_KEY,
    });
    await waitFor(() => expect(searchInput).toHaveFocus());
    expect(screen.getByTestId("command-menu")).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");

    await waitFor(() => {
      expect(screen.queryByTestId("command-menu")).not.toBeInTheDocument();
    });
  });

  it("keeps Tab focus inside the open menu and still closes on escape", async () => {
    // Arrange: a focusable control behind the menu, like the app sidebar.
    useCommandMenuStore.getState().open();
    const view = renderWithProviders(
      <>
        <a href="/conversations">{BEHIND_LINK_TEXT}</a>
        <CommandMenu />
      </>,
      { navigation: { navigate: navigateMock } },
    );
    const searchInput = await screen.findByRole("combobox", {
      name: SEARCH_LABEL_KEY,
    });
    await waitFor(() => expect(searchInput).toHaveFocus());

    // Act: tab well past the menu's own controls.
    for (let i = 0; i < 6; i += 1) {
      await userEvent.tab();
    }

    // Assert: focus never reached the page behind, and escape still closes.
    expect(view.getByText(BEHIND_LINK_TEXT)).not.toHaveFocus();
    expect(
      screen.getByTestId("command-menu").contains(document.activeElement),
    ).toBe(true);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByTestId("command-menu")).not.toBeInTheDocument();
    });
  });

  it("opens from the global ctrl-k shortcut", async () => {
    renderCommandMenu(navigateMock, <CommandMenuHost />);

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });

    const searchInput = await screen.findByRole("combobox", {
      name: SEARCH_LABEL_KEY,
    });
    await waitFor(() => expect(searchInput).toHaveFocus());
  });

  it("filters commands by page and setting keywords", async () => {
    useCommandMenuStore.getState().open();
    renderCommandMenu();

    await userEvent.type(
      screen.getByRole("combobox", { name: SEARCH_LABEL_KEY }),
      "secrets",
    );

    expect(screen.getByText(SECRETS_TITLE_KEY)).toBeInTheDocument();
    expect(screen.queryByText(NEW_CHAT_TITLE_KEY)).not.toBeInTheDocument();
  });

  it("navigates to the selected command and closes the menu", async () => {
    useCommandMenuStore.getState().open();
    const { navigate } = renderCommandMenu();

    await userEvent.click(screen.getByText(AUTOMATIONS_TITLE_KEY));

    expect(navigate).toHaveBeenCalledWith(COMMAND_MENU_ROUTE.automations);
    await waitFor(() => {
      expect(screen.queryByTestId("command-menu")).not.toBeInTheDocument();
    });
  });

  it("supports arrow-key navigation and enter selection", async () => {
    useCommandMenuStore.getState().open();
    const { navigate } = renderCommandMenu();
    const searchInput = screen.getByRole("combobox", {
      name: SEARCH_LABEL_KEY,
    });

    await userEvent.type(searchInput, "settings");
    await userEvent.keyboard("{ArrowDown}{ArrowUp}{Enter}");

    expect(navigate).toHaveBeenCalledWith(COMMAND_MENU_ROUTE.settings);
    await waitFor(() => {
      expect(screen.queryByTestId("command-menu")).not.toBeInTheDocument();
    });
  });

  it("runs local actions from the menu", async () => {
    useCommandMenuStore.getState().open();
    renderCommandMenu();

    await userEvent.type(
      screen.getByRole("combobox", { name: SEARCH_LABEL_KEY }),
      "toggle",
    );
    await userEvent.click(screen.getByText(TOGGLE_SIDEBAR_TITLE_KEY));

    expect(useSidebarStore.getState().collapsed).toBe(true);
  });

  it("starts the guided tutorial from the menu and closes it", async () => {
    useCommandMenuStore.getState().open();
    renderCommandMenu();

    await userEvent.type(
      screen.getByRole("combobox", { name: SEARCH_LABEL_KEY }),
      "tutorial",
    );
    await userEvent.click(screen.getByText(START_TUTORIAL_TITLE_KEY));

    expect(useTutorialStore.getState().isOpen).toBe(true);
    expect(useTutorialStore.getState().stepIndex).toBe(0);
    await waitFor(() => {
      expect(screen.queryByTestId("command-menu")).not.toBeInTheDocument();
    });
  });
});

describe("CommandMenuTrigger", () => {
  it("opens the command menu from the sidebar trigger", async () => {
    renderWithProviders(
      <>
        <CommandMenuTrigger collapsed={false} />
        <CommandMenu />
      </>,
    );

    await userEvent.click(screen.getByRole("button", { name: OPEN_LABEL_KEY }));

    expect(
      await screen.findByRole("combobox", { name: SEARCH_LABEL_KEY }),
    ).toBeInTheDocument();
  });
});

// @spec BF-508 — an older chat could not be found by its name
describe("CommandMenu - chats", () => {
  const chat = (id: string, title: string) => ({
    id,
    title,
    updated_at: "2026-12-23T18:00:00Z",
    selected_repository: null,
  });

  it("finds a chat by its name and opens it", async () => {
    const search = vi
      .spyOn(AgentServerConversationService, "searchConversations")
      .mockResolvedValue({
        items: [chat("one", "Fix filenamify"), chat("two", "Kanban board")],
        next_page_id: null,
      } as never);
    useCommandMenuStore.getState().open();
    const { navigate } = renderCommandMenu();
    expect(search).not.toHaveBeenCalled();

    await userEvent.type(
      await screen.findByRole("combobox", { name: SEARCH_LABEL_KEY }),
      "filenam",
    );
    const option = await screen.findByRole("option", {
      name: /Fix filenamify/,
    });
    expect(screen.queryByText("Kanban board")).not.toBeInTheDocument();
    await userEvent.click(option);

    expect(navigate).toHaveBeenCalledWith("/conversations/one");
    search.mockRestore();
  });
});
