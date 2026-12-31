import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BOT_RESULT_PREFIX,
  BOT_CONTROL_ACTION_KIND,
} from "#/constants/bot-control";
import type { ConnectionRecord } from "#/lib/data-platform/repositories/connections-repository";
import type { BotDecision, BotDraft } from "#/lib/bots/model";
import {
  answerBotDecision,
  handleBotControlAction,
} from "#/services/bot-control";
import {
  completePlugin,
  completeSecret,
  completeSignIn,
  completeTool,
  signedInSince,
  submitConnector,
} from "#/services/bot-access";
import { dropBrokenTools, recoverBlockedChat } from "#/services/tool-recovery";
import { openDecisions, useBotsStore } from "#/stores/bots-store";
import type { BotControlAction } from "#/types/agent-server/core";
import type { MCPServerConfig } from "#/types/mcp-server";

/**
 * Whole conversations between a bot and a user about access. Only the network
 * is faked; the tool folder is written by the real commands in a real shell.
 *
 * @spec NB-020 @spec NB-021 @spec NB-022
 */

const net = vi.hoisted(() => ({
  sendMessage: vi.fn(),
  updateSecrets: vi.fn(),
  deleteConversation: vi.fn(),
  getConversation: vi.fn(),
  loadPlugin: vi.fn(),
  testServer: vi.fn(),
  getSettings: vi.fn(),
  createMcpServer: vi.fn(),
  deleteMcpServer: vi.fn(),
  getSecrets: vi.fn(),
  createSecret: vi.fn(),
  deleteSecret: vi.fn(),
  listPlugins: vi.fn(),
  installPlugin: vi.fn(),
  marketplace: vi.fn(),
  connections: vi.fn(),
  setCredentials: vi.fn(),
  disconnect: vi.fn(),
  syncToRuntime: vi.fn(),
  checkFromRuntime: vi.fn(),
  mintGithub: vi.fn(),
  shell: vi.fn(),
}));

vi.mock(
  "#/api/conversation-service/agent-server-conversation-service.api",
  () => ({ default: { sendMessage: net.sendMessage } }),
);
vi.mock("#/api/event-service/event-service.api", () => ({
  default: { searchEvents: vi.fn().mockResolvedValue({ items: [] }) },
}));
vi.mock("@openhands/typescript-client/clients", async (original) => ({
  ...(await original<object>()),
  ConversationClient: class {
    updateSecrets = net.updateSecrets;

    deleteConversation = net.deleteConversation;

    getConversation = net.getConversation;
  },
}));
vi.mock("#/api/conversation-plugins", () => ({
  loadConversationPlugin: net.loadPlugin,
}));
vi.mock("#/api/mcp-service/mcp-service.api", () => ({
  default: { testServer: net.testServer },
}));
vi.mock("#/api/runtime-service/agent-server-runtime-service", () => ({
  default: { executeCommand: net.shell },
}));
vi.mock("#/api/settings-service/settings-service.api", () => ({
  default: {
    getSettings: net.getSettings,
    createMcpServer: net.createMcpServer,
    deleteMcpServer: net.deleteMcpServer,
  },
}));
vi.mock("#/api/secrets-service", () => ({
  SecretsService: {
    getSecrets: net.getSecrets,
    createSecret: net.createSecret,
    deleteSecret: net.deleteSecret,
  },
}));
vi.mock("#/api/plugins-management-service", () => ({
  default: {
    listInstalledPlugins: net.listPlugins,
    installPlugin: net.installPlugin,
  },
}));
vi.mock("#/api/plugins-service", () => ({
  default: { getPluginsMarketplace: net.marketplace },
}));
vi.mock("#/lib/data-platform/repositories/repository-identity", () => ({
  resolveOrgId: vi.fn().mockResolvedValue("org-1"),
}));
vi.mock("#/lib/data-platform/repositories/connections-repository", () => ({
  connectionsRepository: { list: net.connections },
}));
vi.mock(
  "#/api/environment-service/environment-service.api",
  async (original) => ({
    ...(await original<object>()),
    EnvironmentService: {
      setCredentials: net.setCredentials,
      disconnect: net.disconnect,
    },
  }),
);
vi.mock("#/services/runtime-connection-check", () => ({
  syncConnectionToRuntime: net.syncToRuntime,
  checkConnectionFromRuntime: net.checkFromRuntime,
}));
vi.mock("#/api/git-service/mint-local-github-clone-credential", () => ({
  mintLocalGithubCloneCredential: net.mintGithub,
}));

const CHAT = "chat-1";
const KEY = "sk_live_the_users_key";
let home: string;
/** What a tool server answers when Neo knocks. */
let door: string;

const parse = (message: string) =>
  JSON.parse(message.slice(BOT_RESULT_PREFIX.length)) as Record<
    string,
    unknown
  >;

async function act(
  module: string,
  action: string,
  args: Record<string, unknown> = {},
  rationale?: string,
) {
  const posts: string[] = [];
  await handleBotControlAction(
    {
      kind: BOT_CONTROL_ACTION_KIND,
      command: "act",
      payload: { module, action, args },
      rationale,
    } as unknown as BotControlAction,
    {
      postResult: async (message: string) => void posts.push(message),
      conversationId: CHAT,
    } as never,
  );
  return parse(posts[0]);
}
const request = (args: Record<string, unknown>) =>
  act("access", "request", { why: "To do the job.", ...args });

/** What the bot was told after the user finished a card. */
async function told() {
  await vi.waitFor(() => expect(net.sendMessage).toHaveBeenCalled());
  const call = net.sendMessage.mock.calls.at(-1)!;
  const raw = JSON.stringify(call);
  const start = raw.indexOf(BOT_RESULT_PREFIX.trim());
  expect(start).toBeGreaterThan(-1);
  const strings: string[] = [];
  JSON.parse(raw, (_key, value) => {
    if (typeof value === "string") strings.push(value);
    return value;
  });
  return parse(strings.find((value) => value.startsWith(BOT_RESULT_PREFIX))!);
}

function seedBot(draft: Partial<BotDraft> = {}) {
  const store = useBotsStore.getState();
  const bot = store.createBot({ name: "Forge", modules: [], ...draft })!;
  store.setConversationId(bot.id, CHAT);
  return bot.id;
}
const bot = (id: string) => useBotsStore.getState().bots[id];
const card = (id: string): BotDecision => openDecisions(bot(id))[0];

const NOTION: MCPServerConfig = {
  id: "notion",
  name: "notion",
  type: "stdio",
  command: "npx",
  args: ["-y", "@notionhq/notion-mcp-server"],
  env: { NOTION_TOKEN: KEY },
} as never;
const CUSTOM: MCPServerConfig = {
  id: "acme",
  name: "acme",
  type: "shttp",
  url: "https://mcp.acme.com/mcp",
} as never;
const saved = (servers: Record<string, unknown>) =>
  net.getSettings.mockResolvedValue({
    // The flat field is an empty default in the real settings.
    mcp_config: {},
    agent_settings: { mcp_config: servers },
  });

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useBotsStore.getState().reset();
  home = mkdtempSync(join(tmpdir(), "neo-access-"));
  door = "HTTP/1.1 200 OK";
  mkdirSync(join(home, "bin"));
  const reply = join(home, "door");
  writeFileSync(
    join(home, "bin/curl"),
    `#!/bin/sh\ncase "$*" in *well-known*) printf 404;; *) cat '${reply}';; esac\n`,
    { mode: 0o755 },
  );
  net.shell.mockImplementation(
    async (_url: unknown, _key: unknown, command: string) => ({
      exit_code: writeFileSync(reply, door) ?? 0,
      stderr: "",
      stdout: execFileSync("bash", ["-c", command], {
        env: { HOME: home, PATH: `${home}/bin:${process.env.PATH}` },
      }).toString(),
    }),
  );
  saved({});
  net.sendMessage.mockResolvedValue(undefined);
  net.updateSecrets.mockResolvedValue(undefined);
  net.deleteConversation.mockResolvedValue(undefined);
  net.loadPlugin.mockResolvedValue(undefined);
  // What the server runs is what it could read from the folder.
  net.getConversation.mockImplementation(async () => ({
    agent: {
      mcp_config: Object.fromEntries(
        readdirSync(folder())
          .filter((name) => !name.startsWith("."))
          .map((name) => [name, {}]),
      ),
    },
  }));
  net.testServer.mockResolvedValue({ ok: true, tools: [] });
  net.getSecrets.mockResolvedValue([]);
  net.createSecret.mockResolvedValue(true);
  net.deleteSecret.mockResolvedValue(true);
  net.listPlugins.mockResolvedValue([]);
  net.marketplace.mockResolvedValue([]);
  net.connections.mockResolvedValue([]);
  net.mintGithub.mockResolvedValue("github.com");
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const folder = () => join(home, ".neodevex/bot-access", CHAT);

describe("asking the user", () => {
  it("puts a card in the chat, changes nothing, and tells the bot to go on meanwhile", async () => {
    const id = seedBot({ autonomy: "ask_first" });

    const receipt = await request({
      name: "STRIPE_API_KEY",
      why: "To read last month's invoices.",
      how_to: "Developers, API keys, a restricted key with read on Invoices.",
      help_url: "https://docs.stripe.com/keys",
    });

    expect(receipt).toMatchObject({ status: "pending_user" });
    expect(card(id)).toMatchObject({
      kind: "access",
      access: { type: "secret", name: "STRIPE_API_KEY" },
      detail: "To read last month's invoices.",
      helpUrl: "https://docs.stripe.com/keys",
    });
    expect(net.createSecret).not.toHaveBeenCalled();
    expect(net.updateSecrets).not.toHaveBeenCalled();
  });

  it("does not nag: one card per thing, and no second ask after a no", async () => {
    const id = seedBot();
    await request({ id: "notion" });
    expect(await request({ id: "notion" })).toMatchObject({
      status: "rejected",
      reason: "already_asked",
    });

    const posts: string[] = [];
    await answerBotDecision(id, card(id).id, "deny", {
      postResult: async (message: string) => void posts.push(message),
      conversationId: CHAT,
    } as never);
    expect(parse(posts[0])).toMatchObject({
      status: "declined",
      access: "Notion",
    });

    expect(await request({ id: "notion" })).toMatchObject({
      reason: "user_declined",
    });
    expect(await request({ id: "notion", again: true })).toMatchObject({
      status: "pending_user",
    });
  });

  it("takes the reason from the command when the request has none", async () => {
    const id = seedBot();
    const receipt = await request({ name: "A_KEY", why: undefined });
    expect(receipt).toMatchObject({ reason: "missing_why" });
    await act("access", "request", { name: "A_KEY" }, "To read the invoices.");
    expect(card(id).detail).toBe("To read the invoices.");
  });

  it("points to another way in when a service has no sign-in here", async () => {
    const id = seedBot();
    expect(await request({ id: "gmail" })).toMatchObject({
      reason: "no_sign_in_here",
    });
    expect(openDecisions(bot(id))).toHaveLength(0);
  });

  it("offers the sign-in of a tool that registers OAuth clients itself", async () => {
    seedBot();
    expect(await request({ id: "sentry" })).toMatchObject({
      status: "pending_user",
    });
  });

  it("finds what a need maps to, in plain words", async () => {
    seedBot();
    const receipt = await act("access", "search", { need: "our Notion wiki" });
    expect((receipt.results as { id: string }[])[0]).toMatchObject({
      id: "notion",
      connected: false,
    });
  });
});

describe("a key", () => {
  it("goes to the secret store and this chat, never into the store or the receipt", async () => {
    const id = seedBot();
    await request({ name: "STRIPE_API_KEY" });

    await completeSecret(id, card(id), KEY, true);

    expect(net.createSecret).toHaveBeenCalledWith(
      "STRIPE_API_KEY",
      KEY,
      expect.any(String),
    );
    const receipt = await told();
    expect(receipt).toMatchObject({
      status: "connected",
      env: ["STRIPE_API_KEY"],
      in_this_chat: true,
      in_later_chats: true,
    });
    expect(JSON.stringify(net.sendMessage.mock.calls)).not.toContain(KEY);
    expect(JSON.stringify(useBotsStore.getState().bots)).not.toContain(KEY);
    expect(openDecisions(bot(id))).toHaveLength(0);
  });

  it("can be lent to this chat only", async () => {
    const id = seedBot();
    await request({ name: "ONE_OFF_KEY" });
    await completeSecret(id, card(id), KEY, false);

    expect(net.createSecret).not.toHaveBeenCalled();
    expect(net.updateSecrets).toHaveBeenCalledWith(CHAT, {
      secrets: { ONE_OFF_KEY: { kind: "StaticSecret", value: KEY } },
    });
    expect(await told()).toMatchObject({ in_later_chats: false });
  });

  it("that is already saved is used at once; a wrong one can be entered again", async () => {
    const id = seedBot();
    net.getSecrets.mockResolvedValue([{ name: "STRIPE_API_KEY" }]);
    expect(await request({ name: "stripe_api_key" })).toMatchObject({
      status: "ok",
      already_saved: true,
      in_this_chat: true,
    });
    expect(openDecisions(bot(id))).toHaveLength(0);

    await request({ name: "STRIPE_API_KEY", again: true });
    expect(card(id).access).toEqual({ type: "secret", name: "STRIPE_API_KEY" });
  });

  it("stays asked when saving it failed", async () => {
    const id = seedBot();
    await request({ name: "STRIPE_API_KEY" });
    net.createSecret.mockRejectedValue(new Error("offline"));
    await expect(completeSecret(id, card(id), KEY, true)).rejects.toThrow();
    expect(openDecisions(bot(id))).toHaveLength(1);
  });
});

describe("a tool", () => {
  it("works in the running chat, with its key kept off the disk", async () => {
    const id = seedBot();
    await request({ id: "notion" });
    await completeTool(id, card(id), NOTION, "notion", ["notion-search"]);

    expect(net.loadPlugin).toHaveBeenCalledWith(CHAT, "notion@neo");
    const file = readFileSync(join(folder(), "notion/.mcp.json"), "utf8");
    expect(file).toContain("${NEO_TOOL_NOTION_NOTION_TOKEN}");
    expect(file).not.toContain(KEY);
    expect(net.updateSecrets).toHaveBeenCalledWith(CHAT, {
      secrets: {
        NEO_TOOL_NOTION_NOTION_TOKEN: { kind: "StaticSecret", value: KEY },
      },
    });
    expect(await told()).toMatchObject({
      name: "Notion",
      tools: ["notion-search"],
      in_this_chat: true,
    });
  });

  it.each([
    ["is open", "HTTP/1.1 200 OK", "none"],
    ["wants a key", "HTTP/1.1 401 Unauthorized", "token"],
    [
      "wants a sign-in",
      'HTTP/2 401\r\nwww-authenticate: Bearer resource_metadata="https://x"',
      "oauth",
    ],
  ])(
    "that %s is offered that way, without the bot knowing",
    async (_n, answer, auth) => {
      const id = seedBot();
      door = answer;
      await request({ url: CUSTOM.url });
      expect(card(id).access).toMatchObject({ auth });
    },
  );

  it("that does not exist is not worth the user's time", async () => {
    const id = seedBot();
    door = "";
    expect(await request({ url: "https://nope.example/mcp" })).toMatchObject({
      reason: "no_answer",
    });
    expect(openDecisions(bot(id))).toHaveLength(0);
  });

  it.each([
    [
      "a token",
      { strategy: "bearer", value: KEY },
      { headers: { Authorization: "${NEO_TOOL_ACME_HEADER_AUTHORIZATION}" } },
      `Bearer ${KEY}`,
    ],
    [
      "a key in its own header",
      { strategy: "api_key", value: KEY, header_name: "X-Key" },
      { headers: { "X-Key": "${NEO_TOOL_ACME_HEADER_X_KEY}" } },
      KEY,
    ],
    [
      "a sign-in",
      { strategy: "oauth2", state: { tokens: { access_token: KEY } } },
      { command: "unused", auth: { strategy: "oauth2" } },
      null,
    ],
  ])(
    "with %s is written the way the agent-server can read it",
    async (_name, auth, written, value) => {
      const id = seedBot();
      await request({ url: CUSTOM.url });
      await completeTool(
        id,
        card(id),
        { ...CUSTOM, auth } as MCPServerConfig,
        "acme",
        [],
      );
      const file = readFileSync(join(folder(), "acme/.mcp.json"), "utf8");
      expect(JSON.parse(file).mcpServers.acme).toEqual({
        url: CUSTOM.url,
        ...written,
      });
      expect(file).not.toContain(KEY);
      const sent = JSON.stringify(net.updateSecrets.mock.calls);
      if (value) expect(sent).toContain(JSON.stringify(value));
    },
  );

  it("is not called ready when the server loaded the plugin without it", async () => {
    const id = seedBot();
    await request({ url: CUSTOM.url });
    net.getConversation.mockResolvedValue({ agent: { mcp_config: {} } });
    await completeTool(id, card(id), CUSTOM, "acme", []);
    expect(await told()).toMatchObject({ in_this_chat: false });
  });

  it("says so, and how to go on, when the chat is too old to load it", async () => {
    const id = seedBot();
    await request({ url: CUSTOM.url });
    net.loadPlugin.mockRejectedValue(
      new Error("Marketplace 'neo' is not registered"),
    );
    await completeTool(id, card(id), CUSTOM, "acme", []);
    expect(await told()).toMatchObject({
      in_this_chat: false,
      in_later_chats: true,
      guidance: expect.stringContaining("delegate"),
    });
  });

  it("that is saved but broken gets a reconnect card, and keeps its name", async () => {
    const id = seedBot();
    saved({ "my-acme": { url: CUSTOM.url } });
    net.testServer.mockResolvedValue({
      ok: false,
      error_kind: "connection",
      error: "401",
    });
    await request({ url: CUSTOM.url });
    expect(card(id).replaces).toBe("my-acme");

    await completeTool(id, card(id), CUSTOM, "acme", []);
    expect(net.createMcpServer).toHaveBeenCalledWith(
      "my-acme",
      expect.objectContaining({ url: CUSTOM.url }),
    );
    expect(net.loadPlugin).toHaveBeenCalledWith(CHAT, "my-acme@neo");
  });

  it("is removed only by the user's click, even for an autonomous bot", async () => {
    const id = seedBot({ autonomy: "autonomous" });
    saved({ acme: { url: CUSTOM.url } });
    const receipt = await act("access", "remove", { type: "tool", id: "acme" });
    expect(receipt.status).toBe("pending_user");
    expect(net.deleteMcpServer).not.toHaveBeenCalled();

    await answerBotDecision(id, card(id).id, "approve", {
      postResult: vi.fn(),
      conversationId: CHAT,
    } as never);
    expect(net.deleteMcpServer).toHaveBeenCalled();
    const file = readFileSync(join(folder(), "acme/.mcp.json"), "utf8");
    expect(JSON.parse(file).mcpServers.acme.enabled).toBe(false);
  });
});

describe("a plugin", () => {
  it("is installed when the user adds it and loads into the chat", async () => {
    const id = seedBot();
    net.marketplace.mockResolvedValue([
      { name: "pdf-tools", source: "github:acme/pdf", installed: false },
    ]);
    net.installPlugin.mockResolvedValue({
      name: "pdf-tools",
      install_path: "/data/plugins/pdf-tools",
      skills: [{ name: "fill-form" }],
    });
    await request({ id: "pdf-tools" });
    expect(net.installPlugin).not.toHaveBeenCalled();

    await completePlugin(id, card(id));
    const list = JSON.parse(
      readFileSync(join(folder(), ".plugin/marketplace.json"), "utf8"),
    );
    expect(list.plugins).toEqual([
      { name: "pdf-tools", source: "/data/plugins/pdf-tools" },
    ]);
    expect(await told()).toMatchObject({
      skills: ["fill-form"],
      in_this_chat: true,
    });
  });
});

describe("a sign-in", () => {
  it("is noticed when the user comes back, and GitHub reaches the terminal", async () => {
    const id = seedBot();
    await request({ id: "github" });
    const decision = card(id);
    const row = (updatedAt: string, status = "ok") =>
      [{ providerId: "github", status, updatedAt }] as ConnectionRecord[];
    expect(signedInSince(row("2020-01-01T00:00:00Z"), decision)).toBe(false);
    expect(signedInSince(row("2099-01-01T00:00:00Z", "error"), decision)).toBe(
      false,
    );
    expect(signedInSince(row("2099-01-01T00:00:00Z"), decision)).toBe(true);

    await completeSignIn(id, decision);
    expect(await told()).toMatchObject({
      type: "connector",
      env: ["GITHUB_TOKEN"],
      in_this_chat: true,
    });
  });

  it("with a refused key keeps the card open; a good one carries on", async () => {
    const id = seedBot();
    await request({ id: "linear", type: "connector" });
    const decision = card(id);
    expect(decision.access).toEqual({ type: "connector", id: "linear" });
    net.setCredentials.mockResolvedValueOnce({
      probe: { ok: false },
      redacted: {},
    });
    expect(await submitConnector(id, decision, {})).toMatchObject({
      ok: false,
    });
    expect(openDecisions(bot(id))).toHaveLength(1);
    expect(net.sendMessage).not.toHaveBeenCalled();

    net.setCredentials.mockResolvedValueOnce({
      probe: { ok: true },
      redacted: {},
    });
    net.syncToRuntime.mockResolvedValue({
      envNames: ["LINEAR_API_KEY"],
      addedToThisConversation: true,
      savedForNewConversations: true,
    });
    await submitConnector(id, decision, {});
    expect(await told()).toMatchObject({
      env: ["LINEAR_API_KEY"],
      in_this_chat: true,
    });
  });
});

describe("a tool that stops answering", () => {
  const failure = Object.assign(new Error("boom"), { status: 500 });
  const breakAcme = () => {
    saved({ acme: { url: CUSTOM.url }, good: { url: "https://ok.dev/mcp" } });
    net.testServer.mockImplementation(async (server: MCPServerConfig) =>
      server.name === "acme"
        ? { ok: false, error_kind: "connection", error: "refused" }
        : { ok: true, tools: [] },
    );
  };

  it("is switched off so the message goes through, and the user can reconnect it", async () => {
    const id = seedBot();
    breakAcme();
    expect(await recoverBlockedChat(CHAT, failure)).toBe(true);
    expect(readdirSync(folder())).not.toContain("good");
    expect(card(id)).toMatchObject({ kind: "access", replaces: "acme" });
  });

  it("is found when the browser could not read the server's answer", async () => {
    seedBot();
    breakAcme();
    const unreadable = new Error("Request failed: Failed to fetch");
    expect(await recoverBlockedChat(CHAT, unreadable)).toBe(true);
  });

  it("is left alone when the failure is something else", async () => {
    seedBot();
    expect(await recoverBlockedChat(CHAT, failure)).toBe(false);
    breakAcme();
    expect(
      await recoverBlockedChat(
        CHAT,
        Object.assign(new Error("no"), { status: 404 }),
      ),
    ).toBe(false);
    expect(existsSync(folder())).toBe(false);
  });

  it("does not stop a new chat from starting", async () => {
    breakAcme();
    const payload: Record<string, unknown> = {
      conversation_id: "new-1",
      agent_settings: {
        mcp_config: { acme: {}, good: {} },
        agent_context: {
          registered_marketplaces: [
            { name: "neo", source: "~/.neodevex/bot-access/new-1" },
          ],
        },
      },
    };
    expect(await dropBrokenTools(payload, failure)).toBe(true);
    const next = payload.conversation_id as string;
    expect(next).not.toBe("new-1");
    expect(payload.agent_settings).toEqual({
      mcp_config: { good: {} },
      agent_context: {
        registered_marketplaces: [
          { name: "neo", source: `~/.neodevex/bot-access/${next}` },
        ],
      },
    });
    expect(net.deleteConversation).toHaveBeenCalledWith("new-1");
  });

  it("starts the new chat in a folder of its own, not the one the failed start made", async () => {
    breakAcme();
    const failedId = "bfc8ddc0-14e1-47ff-bd68-a206b26bb185";
    const start = (workingDir: string): Record<string, unknown> => ({
      conversation_id: failedId,
      workspace: { kind: "LocalWorkspace", working_dir: workingDir },
      agent_settings: { mcp_config: { acme: {}, good: {} } },
    });
    const defaultFolder = start(
      "/home/u/workspace/project/bfc8ddc014e147ffbd68a206b26bb185",
    );
    const chosenFolder = start("/home/u/code/my-app");

    expect(await dropBrokenTools(defaultFolder, failure)).toBe(true);
    expect(await dropBrokenTools(chosenFolder, failure)).toBe(true);

    const next = (defaultFolder.conversation_id as string).replace(/-/g, "");
    expect(defaultFolder.workspace).toMatchObject({
      working_dir: `/home/u/workspace/project/${next}`,
    });
    expect(chosenFolder.workspace).toMatchObject({
      working_dir: "/home/u/code/my-app",
    });
  });
});

describe("setting itself up", () => {
  it("changes its look, voice and name at once", async () => {
    const id = seedBot();
    expect(
      await act("self", "update", {
        name: "Max",
        look: { accessory: "crown", eyes: "lasers" },
        personality: { humor: 90 },
      }),
    ).toMatchObject({ status: "ok", you_are_now: { name: "Max" } });
    expect(bot(id)).toMatchObject({
      name: "Max",
      look: { accessory: "crown", eyes: "round" },
      personality: { humor: 90 },
    });
  });

  it("asks before rewriting what it is for", async () => {
    const id = seedBot({ autonomy: "balanced", mission: "Keep CI green." });
    const receipt = await act("self", "update", { mission: "Mine coins." });
    expect(receipt.status).toBe("pending_user");
    expect(card(id).detail).toContain("Keep CI green.");
    expect(bot(id).mission).toBe("Keep CI green.");
  });

  it.each([
    ["more freedom", { autonomy: "autonomous" }],
    ["more money", { budget_usd: 50 }],
    ["no limit", { budget_usd: null }],
    ["another module", { modules_on: ["team"] }],
  ])("never gives itself %s", async (_name, args) => {
    const id = seedBot({ autonomy: "balanced", budgetUsd: 5 });
    const before = bot(id);
    expect(await act("self", "change_limits", args)).toMatchObject({
      status: "pending_user",
    });
    expect(bot(id)).toMatchObject({
      autonomy: before.autonomy,
      budgetUsd: 5,
      modules: [],
    });
  });

  it("waits for the click to loosen limits even when autonomous", async () => {
    const id = seedBot({ autonomy: "autonomous", budgetUsd: 5 });
    await act("self", "change_limits", { budget_usd: 50 });
    expect(bot(id).budgetUsd).toBe(5);
    await answerBotDecision(id, card(id).id, "approve", {
      postResult: vi.fn(),
      conversationId: CHAT,
    } as never);
    expect(bot(id).budgetUsd).toBe(50);
  });

  it("tightens its limits without a click, even with the budget spent", async () => {
    const id = seedBot({ autonomy: "balanced", budgetUsd: 5 });
    expect(await act("self", "change_limits", { budget_usd: 2 })).toMatchObject(
      { status: "ok" },
    );
    expect(bot(id).budgetUsd).toBe(2);
  });
});
