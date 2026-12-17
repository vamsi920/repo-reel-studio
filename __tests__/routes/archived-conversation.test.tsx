import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRoutesStub } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test-utils";
import ArchivedConversation from "#/routes/archived-conversation";

const archive = vi.hoisted(() => ({
  getArchivedConversation: vi.fn(),
  loadArchivedEvents: vi.fn(),
}));

vi.mock("#/lib/data-platform/conversation-archive", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...archive,
}));

const META = {
  conversation_id: "test-conversation-id",
  origin: "http://localhost:8000",
  title: "Fix login",
  selected_repository: null,
  selected_branch: null,
  execution_status: null,
  created_at: null,
  updated_at: null,
};

function renderRoute() {
  const Stub = createRoutesStub([
    {
      path: "/conversations/archived/:conversationId",
      Component: ArchivedConversation,
    },
    {
      path: "/conversations",
      Component: () => <div data-testid="conversation-list" />,
    },
  ]);
  renderWithProviders(
    <Stub initialEntries={["/conversations/archived/test-conversation-id"]} />,
  );
}

describe("archived conversation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    archive.loadArchivedEvents.mockResolvedValue([]);
  });

  it("says an unknown chat does not exist and leads back to the list", async () => {
    archive.getArchivedConversation.mockResolvedValue(null);
    renderRoute();

    const home = await screen.findByTestId("module-error-home");
    expect(screen.getByTestId("module-not-found")).toBeInTheDocument();
    expect(
      screen.queryByText("ARCHIVE$READ_ONLY_NOTE"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("archived-conversation-continue"),
    ).not.toBeInTheDocument();

    await userEvent.click(home);
    expect(await screen.findByTestId("conversation-list")).toBeInTheDocument();
  });

  it.each(["getArchivedConversation", "loadArchivedEvents"] as const)(
    "does not call a chat missing when %s failed",
    async (lookup) => {
      archive.getArchivedConversation.mockResolvedValue(null);
      archive[lookup].mockRejectedValue(new Error("offline"));
      renderRoute();

      expect(await screen.findByTestId("module-error")).toBeInTheDocument();
      expect(screen.queryByTestId("module-not-found")).not.toBeInTheDocument();
    },
  );

  it("shows a known chat whose transcript was not saved yet", async () => {
    archive.getArchivedConversation.mockResolvedValue(META);
    renderRoute();

    expect(await screen.findByText("Fix login")).toBeInTheDocument();
    expect(await screen.findByText("ARCHIVE$NO_EVENTS")).toBeInTheDocument();
    expect(screen.queryByTestId("module-not-found")).not.toBeInTheDocument();
  });
});
