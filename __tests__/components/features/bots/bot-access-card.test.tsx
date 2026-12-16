import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test-utils";
import McpService from "#/api/mcp-service/mcp-service.api";
import SettingsService from "#/api/settings-service/settings-service.api";
import { BotDecisionCard } from "#/components/features/bots/bot-decision-card";
import { McpSignInHelp } from "#/components/features/mcp-page/mcp-sign-in-help";
import type { BotAccess } from "#/lib/bots/access";
import type { BotDecision } from "#/lib/bots/model";
import { DEFAULT_SETTINGS } from "#/services/settings";

// @spec NB-020 — Access through chat

const complete = vi.hoisted(() => ({
  completeSecret: vi.fn(),
  completeTool: vi.fn(),
  completePlugin: vi.fn(),
}));
vi.mock("#/services/bot-access", async (original) => ({
  ...(await original<object>()),
  ...complete,
}));
vi.mock("#/hooks/query/use-connections", () => ({
  useConnections: () => ({ data: [] }),
}));

const decision = (access: BotAccess): BotDecision => ({
  id: "dec-1",
  botId: "bot-1",
  kind: "access",
  title: "Forge needs something",
  detail: "To read the invoices.",
  options: [{ id: "deny", label: "Not now" }],
  status: "open",
  answer: null,
  access,
  askedAt: "2026-12-16T10:00:00Z",
  answeredAt: null,
});

function show(access: BotAccess) {
  const onAnswer = vi.fn();
  renderWithProviders(
    <BotDecisionCard decision={decision(access)} onAnswer={onAnswer} />,
  );
  return onAnswer;
}

describe("access card", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    complete.completeSecret.mockResolvedValue(undefined);
    complete.completeTool.mockResolvedValue(undefined);
    vi.spyOn(SettingsService, "getSettings").mockResolvedValue(
      DEFAULT_SETTINGS,
    );
  });

  it("takes a key in a hidden field and remembers it only if the user wants", async () => {
    const user = userEvent.setup();
    show({ type: "secret", name: "STRIPE_API_KEY" });

    const field = screen.getByTestId("bot-access-secret");
    expect(field).toHaveAttribute("type", "password");
    await user.type(field, " sk_test ");
    await user.click(screen.getByTestId("bot-access-remember"));
    await user.click(screen.getByTestId("bot-access-save"));

    expect(complete.completeSecret).toHaveBeenCalledWith(
      "bot-1",
      expect.objectContaining({ id: "dec-1" }),
      "sk_test",
      false,
    );
  });

  it("shows what went wrong and lets the user try again", async () => {
    const user = userEvent.setup();
    complete.completeSecret.mockRejectedValue(new Error("Server is away"));
    show({ type: "secret", name: "STRIPE_API_KEY" });
    await user.type(screen.getByTestId("bot-access-secret"), "x");
    await user.click(screen.getByTestId("bot-access-save"));
    expect(await screen.findByTestId("bot-access-error")).toHaveTextContent(
      "Server is away",
    );
    expect(screen.getByTestId("bot-access-save")).toBeEnabled();
  });

  it.each<[string, BotAccess]>([
    ["a key", { type: "secret", name: "A_KEY" }],
    ["a tool", { type: "tool", id: "notion" }],
    ["a sign-in", { type: "connector", id: "github" }],
    ["a plugin", { type: "plugin", id: "p", source: "github:a/p" }],
  ])("can be turned down: %s", async (_name, access) => {
    const user = userEvent.setup();
    const onAnswer = show(access);
    await user.click(await screen.findByText("BOTS$DENY"));
    expect(onAnswer).toHaveBeenCalledWith("deny");
  });

  it("tests a tool that is not in the catalog, saves it and hands it to the bot", async () => {
    const user = userEvent.setup();
    vi.spyOn(McpService, "testServer").mockResolvedValue({
      ok: true,
      tools: ["lookup"],
    } as never);
    const create = vi
      .spyOn(SettingsService, "createMcpServer")
      .mockResolvedValue(undefined as never);
    show({
      type: "custom_tool",
      name: "Acme",
      command: "npx",
      args: ["-y", "@acme/mcp"],
      auth: "none",
      secrets: ["ACME_TOKEN"],
    });

    expect(screen.getByTestId("bot-access-unlisted")).toHaveTextContent(
      "BOTS$ACCESS_UNLISTED_COMMAND",
    );
    const shown = [
      document.body.textContent,
      ...Array.from(document.querySelectorAll("input")).map((i) => i.value),
    ].join(" ");
    expect(shown).toContain("npx -y @acme/mcp");

    await user.type(
      document.querySelector('input[type="password"]') as HTMLElement,
      "secret",
    );
    await user.click(screen.getByTestId("mcp-install-submit"));

    await waitFor(() => expect(complete.completeTool).toHaveBeenCalled());
    expect(create).toHaveBeenCalled();
    const [, , server, savedAs, tools] = complete.completeTool.mock.calls[0];
    expect(server).toMatchObject({
      command: "npx",
      args: ["-y", "@acme/mcp"],
      env: { ACME_TOKEN: "secret" },
    });
    expect(savedAs).toBe("acme");
    expect(tools).toEqual(["lookup"]);
  });

  it("does not save a tool that fails its test", async () => {
    const user = userEvent.setup();
    vi.spyOn(McpService, "testServer").mockResolvedValue({
      ok: false,
      error_kind: "connection",
      error: "refused",
    } as never);
    const create = vi.spyOn(SettingsService, "createMcpServer");
    create.mockClear();
    show({
      type: "custom_tool",
      name: "Acme",
      url: "https://mcp.acme.com/mcp",
      auth: "none",
      secrets: [],
    });
    // The user can add a key the bot did not know it needs, or leave it.
    expect(screen.getByTestId("mcp-install-field-api_key")).not.toBeRequired();
    await user.click(await screen.findByTestId("mcp-install-submit"));
    expect(
      await screen.findByTestId("mcp-install-modal-error"),
    ).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
    expect(complete.completeTool).not.toHaveBeenCalled();
  });

  it("finishes a sign-in from the address of a page that would not load", async () => {
    const user = userEvent.setup();
    const submit = vi
      .spyOn(McpService, "submitOAuthCallback")
      .mockResolvedValue({ status: "failed" } as never);
    renderWithProviders(
      <McpSignInHelp jobId="job-1" url="https://acme.com/authorize" />,
    );
    const address = "http://localhost:9999/callback?code=abc";
    await user.type(screen.getByTestId("mcp-sign-in-address"), address);
    await user.click(screen.getByTestId("mcp-sign-in-finish"));
    expect(submit).toHaveBeenCalledWith("job-1", address);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
});
