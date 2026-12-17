import { screen } from "@testing-library/react";
import { createRoutesStub } from "react-router";
import { expect, it, vi } from "vitest";
import { renderWithProviders } from "test-utils";
import SharedConversation from "#/routes/shared-conversation";

vi.mock("@openhands/typescript-client/clients", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  SharedClient: class {
    getSharedConversation = vi.fn().mockRejectedValue(new Error("404"));

    searchSharedEvents = vi.fn().mockRejectedValue(new Error("404"));
  },
}));

it("offers the public home page when a shared chat does not exist", async () => {
  const Stub = createRoutesStub([
    {
      path: "/shared/conversations/:conversationId",
      Component: SharedConversation,
    },
  ]);
  renderWithProviders(
    <Stub initialEntries={["/shared/conversations/unknown"]} />,
  );

  expect(await screen.findByText("CONVERSATION$NOT_FOUND")).toBeInTheDocument();
  // "/" is the one page that also opens for a visitor who is signed out.
  expect(
    screen.getByRole("link", { name: "NEODEVEX_AUTH$BACK_TO_HOME" }),
  ).toHaveAttribute("href", "/");
});
