import i18n from "i18next";
import { ConversationClient } from "@openhands/typescript-client/clients";
import { INTEGRATION_CATALOG } from "@openhands/extensions/integrations";
import { getAgentServerClientOptions } from "#/api/agent-server-client-options";
import { savedSecretRefs } from "#/api/agent-server-adapter";
import { EnvironmentService } from "#/api/environment-service/environment-service.api";
import { mintLocalGithubCloneCredential } from "#/api/git-service/mint-local-github-clone-credential";
import PluginsManagementService from "#/api/plugins-management-service";
import PluginsService from "#/api/plugins-service";
import { SecretsService } from "#/api/secrets-service";
import SettingsService from "#/api/settings-service/settings-service.api";
import { BOT_RESULT_PREFIX } from "#/constants/bot-control";
import { SETTINGS_QUERY_KEYS } from "#/hooks/query/query-keys";
import { OPENHANDS_I18N_NAMESPACE } from "#/i18n";
import {
  accessKey,
  parseAccessRequest,
  searchAccess,
  secretName,
  type AccessOption,
  type BotAccess,
} from "#/lib/bots/access";
import { newBotId, type BotDecision } from "#/lib/bots/model";
import {
  connectionsRepository,
  type ConnectionRecord,
} from "#/lib/data-platform/repositories/connections-repository";
import { resolveOrgId } from "#/lib/data-platform/repositories/repository-identity";
import { invalidateConnectionCaches } from "#/lib/environment/invalidate-connection-caches";
import {
  CONNECTOR_MANIFESTS,
  getConnectorManifest,
} from "#/lib/environment/registry";
import {
  RUNTIME_PROBE_ADVICE,
  privateHostOf,
} from "#/lib/environment/runtime-connection";
import type { ProbeResult } from "#/lib/environment/types/probe";
import {
  splitConnectorValues,
  type ConnectorFormValues,
} from "#/lib/environment/validation";
import { queryClient } from "#/query-client-config";
import {
  openDecisions,
  useBotsStore,
  type BotRecord,
} from "#/stores/bots-store";
import type { MCPServerConfig } from "#/types/mcp-server";
import { toCanonicalMcpServer } from "#/utils/mcp-config";
import {
  findCatalogEntryForServer,
  findInstalledEntryMatch,
  getInstallableMcpConnectionOption,
  urlsMatch,
  type MarketplaceEntry,
} from "#/utils/mcp-marketplace-utils";
import { toMcpServerName } from "#/utils/mcp-server-name";
import { redactMcpSecrets } from "#/utils/redact-mcp-secrets";
import {
  attachPlugin,
  attachTool,
  canAttachSaved,
  findBrokenTools,
  knock,
  savedTools,
  switchOffTools,
  type AttachResult,
  type BrokenTool,
} from "./bot-tools";
import type {
  ActionOutcome,
  ModuleAction,
  ModuleContext,
  ModuleSpec,
} from "./bot-modules";
import { deliverReceipt } from "./client-tool-receipts";
import {
  checkConnectionFromRuntime,
  syncConnectionToRuntime,
} from "./runtime-connection-check";

/**
 * How a bot gets access to anything, from its chat.
 *
 * The bot says what it needs; the user gets a card in the same chat, signs in
 * or fills in the key there, and the bot is told and carries on. What was
 * given works in the running chat and in later ones.
 *
 * A request changes nothing: only the user completing the card does. Values
 * typed into a card go straight to the encrypted stores and never into the
 * chat, the bots store or a receipt.
 *
 * @spec NB-020 — Access through chat
 */

export const MAX_OPEN_ACCESS_CARDS = 4;
const GRANTED = "granted";
const DECLINED = "deny";
const DEFAULT_INSTANCE = "default";
const GITHUB_SECRET = "GITHUB_TOKEN";
const SECRETS_QUERY_KEY = ["secrets"];

const text = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";

const clip = (value: string, max: number): string =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;

const fail = (reason: string, guidance?: string): ActionOutcome => ({
  ok: false,
  reason,
  ...(guidance ? { guidance } : {}),
});

const translate = (key: string): string =>
  i18n.t(key, { ns: OPENHANDS_I18N_NAMESPACE });

/* ── What there is ─────────────────────────────────────────────────────── */

export function catalogEntry(id: string): MarketplaceEntry | undefined {
  return INTEGRATION_CATALOG.find((entry) => entry.id === id);
}

/**
 * A tool server that is not in the catalog, described the way the install
 * form expects, so it gets the same test, sign-in and saving as the rest.
 */
export function customToolEntry(
  access: Extract<BotAccess, { type: "custom_tool" }>,
): MarketplaceEntry {
  const fields = access.secrets.map((key) => ({
    key,
    label: key,
    type: "password" as const,
    required: true,
  }));
  const name = toMcpServerName(access.name.toLowerCase(), "tool");
  return {
    id: name,
    name: access.name,
    description: "",
    docsUrl: "",
    connectionOptions: [
      {
        provider: "mcp",
        transport: access.url
          ? {
              kind: /\/sse\/?$/.test(access.url) ? "sse" : "shttp",
              url: access.url,
            }
          : {
              kind: "stdio",
              serverName: name,
              command: access.command ?? "",
              args: access.args ?? [],
              envFields: fields,
            },
        auth:
          access.url && access.auth === "oauth"
            ? { strategy: "oauth2", oauth: {} }
            : access.url
              ? {
                  strategy: "bearer",
                  // The bot may not know that a key is needed; the user does.
                  apiKeyOptional: access.auth !== "token",
                  ...(access.secrets[0]
                    ? { credentialLabel: access.secrets[0] }
                    : {}),
                }
              : { strategy: "none" },
      },
    ],
  } as MarketplaceEntry;
}

function toolHow(entry: MarketplaceEntry): AccessOption["how"] {
  const option = getInstallableMcpConnectionOption(entry);
  if (!option) return "unavailable";
  if (option.auth.strategy === "oauth2") return "sign_in";
  const fields =
    option.transport.kind === "stdio"
      ? [
          ...(option.transport.envFields ?? []),
          ...(option.transport.argFields ?? []),
        ]
      : (option.transport.headerFields ?? []);
  return fields.length > 0 ||
    ["api_key", "bearer"].includes(option.auth.strategy)
    ? "key"
    : "no_setup";
}

async function listConnections(): Promise<ConnectionRecord[]> {
  const orgId = await resolveOrgId().catch(() => null);
  return orgId ? connectionsRepository.list(orgId).catch(() => []) : [];
}

interface Landscape {
  connections: ConnectionRecord[];
  tools: MCPServerConfig[];
  options: AccessOption[];
  plugins: Awaited<ReturnType<typeof PluginsService.getPluginsMarketplace>>;
}

async function survey(): Promise<Landscape> {
  const [connections, tools, plugins] = await Promise.all([
    listConnections(),
    savedTools().catch(() => []),
    PluginsService.getPluginsMarketplace().catch(() => []),
  ]);
  const options: AccessOption[] = [
    ...CONNECTOR_MANIFESTS.map(
      (manifest): AccessOption => ({
        type: "connector",
        id: manifest.id,
        name: translate(manifest.nameKey),
        description: `${manifest.capability} (Neo's own connection)`,
        keywords: [manifest.capability],
        how: manifest.oauth ? "sign_in" : "key",
        connected: connections.some(
          (c) => c.providerId === manifest.id && c.status === "ok",
        ),
      }),
    ),
    ...INTEGRATION_CATALOG.map(
      (entry): AccessOption => ({
        type: "tool",
        id: entry.id,
        name: entry.name,
        description: entry.description,
        keywords: [...(entry.keywords ?? []), ...(entry.categories ?? [])],
        how: toolHow(entry),
        connected: Boolean(findInstalledEntryMatch(entry, tools)),
        docsUrl: entry.docsUrl,
      }),
    ),
    ...plugins.map(
      (plugin): AccessOption => ({
        type: "plugin",
        id: plugin.name,
        name: plugin.name,
        description: plugin.description ?? "",
        keywords: (plugin.skills ?? []).map((skill) => skill.name),
        how: "no_setup",
        connected: plugin.installed,
      }),
    ),
  ];
  return { connections, tools, options, plugins };
}

/** What the user calls it. */
export function accessLabel(access: BotAccess): string {
  switch (access.type) {
    case "connector": {
      const manifest = getConnectorManifest(access.id);
      return manifest ? translate(manifest.nameKey) : access.id;
    }
    case "tool":
      return catalogEntry(access.id)?.name ?? access.id;
    case "plugin":
      return access.id;
    default:
      return access.name;
  }
}

/* ── Receipts ──────────────────────────────────────────────────────────── */

function note(
  botId: string,
  kind: BotRecord["activity"][number]["kind"],
  line: string,
) {
  useBotsStore.getState().appendActivity(botId, {
    id: newBotId("act"),
    at: new Date().toISOString(),
    kind,
    text: clip(line, 240),
  });
}

const CARRY_ON =
  "Carry on now with the job you needed this for; do not ask the user to repeat it.";

/** What the bot needs to know about where a new tool can be used. */
function whereUsable(result: AttachResult): Record<string, unknown> {
  if (result.inThisChat)
    return { in_this_chat: true, in_later_chats: true, guidance: CARRY_ON };
  return {
    in_this_chat: false,
    in_later_chats: true,
    ...(result.detail ? { detail: result.detail } : {}),
    guidance:
      "It is saved, but this chat started before it and cannot load it. Use delegate for the part that needs it (a teammate starts with it), or ask the user for a new chat.",
  };
}

/**
 * Closes a card exactly once (the same card is on the chat, the deck and the
 * inbox) and tells the bot.
 */
function settle(
  botId: string,
  decisionId: string,
  receipt: Record<string, unknown>,
  line: string,
): void {
  const store = useBotsStore.getState();
  const bot = store.bots[botId];
  const decision = bot?.decisions.find((d) => d.id === decisionId);
  if (!bot || decision?.status !== "open") return;
  store.answerDecision(botId, decisionId, GRANTED);
  store.bumpStat(botId, "decisionsAnswered");
  store.setMood(botId, "happy");
  note(botId, "decision", line);
  if (bot.conversationId) {
    void deliverReceipt(
      bot.conversationId,
      BOT_RESULT_PREFIX +
        JSON.stringify({
          status: "connected",
          decision_id: decisionId,
          ...receipt,
        }),
    );
  }
}

const chatOf = (botId: string): string | null =>
  useBotsStore.getState().bots[botId]?.conversationId ?? null;

/** Gives saved secrets to a chat that started before they existed. */
async function giveSecrets(
  conversationId: string | null,
  names: readonly string[],
): Promise<boolean> {
  if (!conversationId || names.length === 0) return false;
  try {
    await new ConversationClient(getAgentServerClientOptions()).updateSecrets(
      conversationId,
      { secrets: savedSecretRefs(names.map((name) => ({ name }))) } as never,
    );
    return true;
  } catch {
    return false;
  }
}

/* ── The user's side: completing a card ────────────────────────────────── */

/** A named value, for the terminal. */
export async function completeSecret(
  botId: string,
  decision: BotDecision,
  value: string,
  remember: boolean,
): Promise<void> {
  if (decision.access?.type !== "secret") return;
  const { name } = decision.access;
  const conversationId = chatOf(botId);
  if (remember) {
    await SecretsService.createSecret(
      name,
      value,
      `Given to a Neo Bot: ${clip(decision.detail, 120)}`,
    );
    await queryClient.invalidateQueries({ queryKey: SECRETS_QUERY_KEY });
  }
  let here = false;
  if (remember) {
    here = await giveSecrets(conversationId, [name]);
  } else if (conversationId) {
    await new ConversationClient(getAgentServerClientOptions()).updateSecrets(
      conversationId,
      { secrets: { [name]: { kind: "StaticSecret", value } } },
    );
    here = true;
  }
  settle(
    botId,
    decision.id,
    {
      type: "secret",
      env: [name],
      in_this_chat: here,
      in_later_chats: remember,
      guidance: `The terminal gets it only when a command names it, so start the command with ${name}=$${name}, also after it was replaced. Never print it. Check that it works with one harmless call, then: ${CARRY_ON}`,
    },
    `You gave it ${name}`,
  );
}

/** A tool the install form has just tested and saved under `savedAs`. */
export async function completeTool(
  botId: string,
  decision: BotDecision,
  server: MCPServerConfig,
  savedAs: string,
  tools: readonly string[],
): Promise<void> {
  if (!decision.access) return;
  const label = accessLabel(decision.access);
  let name = savedAs;
  if (decision.replaces && decision.replaces !== savedAs) {
    // Keep the name it had: the chat knows the tool under that one.
    try {
      await SettingsService.deleteMcpServer(decision.replaces);
      await SettingsService.createMcpServer(
        decision.replaces,
        toCanonicalMcpServer(server),
      );
      await SettingsService.deleteMcpServer(savedAs);
      name = decision.replaces;
    } catch {
      // Both are saved; the new one works under its own name.
    }
    await queryClient.invalidateQueries({
      queryKey: SETTINGS_QUERY_KEYS.all,
    });
  }
  const conversationId = chatOf(botId);
  const result: AttachResult = conversationId
    ? await attachTool(conversationId, name, toCanonicalMcpServer(server))
    : { inThisChat: false };
  settle(
    botId,
    decision.id,
    {
      type: "tool",
      name: label,
      ...(tools.length ? { tools: tools.slice(0, 40) } : {}),
      ...whereUsable(result),
    },
    `You connected ${label}`,
  );
}

export async function completePlugin(
  botId: string,
  decision: BotDecision,
): Promise<void> {
  if (decision.access?.type !== "plugin") return;
  const { id, source, ref, path } = decision.access;
  const installed = await PluginsManagementService.installPlugin({
    source,
    ref: ref ?? null,
    repo_path: path ?? null,
  });
  const conversationId = chatOf(botId);
  const result: AttachResult = conversationId
    ? await attachPlugin(conversationId, installed.name, installed.install_path)
    : { inThisChat: false };
  settle(
    botId,
    decision.id,
    {
      type: "plugin",
      name: id,
      skills: (installed.skills ?? []).map((skill) => skill.name),
      ...whereUsable(result),
    },
    `You added the ${id} plugin`,
  );
}

export interface ConnectorAttempt {
  ok: boolean;
  probe?: ProbeResult;
  /** Plain advice when the host was reached from the agent's machine only. */
  advice?: string;
}

/** Saves and tests a connector's form. Failing leaves the card open. */
export async function submitConnector(
  botId: string,
  decision: BotDecision,
  values: ConnectorFormValues,
): Promise<ConnectorAttempt> {
  if (decision.access?.type !== "connector") return { ok: false };
  const manifest = getConnectorManifest(decision.access.id);
  if (!manifest) return { ok: false };
  const { config, credentials } = splitConnectorValues(manifest, values);
  const saved = await EnvironmentService.setCredentials({
    capability: manifest.capability,
    providerId: manifest.id,
    instanceKey: DEFAULT_INSTANCE,
    config,
    credentials,
  });
  const privateHost = privateHostOf(manifest, config);
  let ok = Boolean(saved.probe?.ok);
  let advice: string | undefined;
  if (!ok && privateHost) {
    const check = await checkConnectionFromRuntime({
      manifest,
      config,
      credentials,
    });
    ok = check.status === "ok";
    if (!ok && check.attempt?.failure) {
      advice =
        RUNTIME_PROBE_ADVICE[
          check.attempt.failure as keyof typeof RUNTIME_PROBE_ADVICE
        ];
    }
  }
  await invalidateConnectionCaches(queryClient);
  if (!ok) return { ok, probe: saved.probe, advice };
  const sync = await syncConnectionToRuntime({
    manifest,
    config,
    credentials,
    conversationId: chatOf(botId),
  });
  const label = accessLabel(decision.access);
  settle(
    botId,
    decision.id,
    {
      type: "connector",
      name: label,
      env: sync.envNames,
      in_this_chat: sync.addedToThisConversation,
      in_later_chats: sync.savedForNewConversations,
      settings: saved.redacted,
      guidance: sync.envNames.length
        ? `Use it in the terminal through these variables. ${CARRY_ON}`
        : CARRY_ON,
    },
    `You connected ${label}`,
  );
  return { ok };
}

/** Puts the signed-in GitHub token where the bot's terminal finds it. */
async function giveGithub(conversationId: string | null): Promise<boolean> {
  const host = await mintLocalGithubCloneCredential("github").catch(() => null);
  return host ? giveSecrets(conversationId, [GITHUB_SECRET]) : false;
}

/** The user came back from a provider's sign-in page. */
export async function completeSignIn(
  botId: string,
  decision: BotDecision,
): Promise<void> {
  if (decision.access?.type !== "connector") return;
  await invalidateConnectionCaches(queryClient);
  const github = decision.access.id === "github";
  const here = github && (await giveGithub(chatOf(botId)));
  const label = accessLabel(decision.access);
  settle(
    botId,
    decision.id,
    {
      type: "connector",
      name: label,
      env: github ? [GITHUB_SECRET] : [],
      in_this_chat: here,
      guidance: github
        ? `git and gh use $${GITHUB_SECRET}. ${CARRY_ON}`
        : `Neo's own pages and modules use this connection; there is no token for the terminal. ${CARRY_ON}`,
    },
    `You connected ${label}`,
  );
}

/** Whether a sign-in finished after the card was raised. */
export function signedInSince(
  connections: readonly ConnectionRecord[] | undefined,
  decision: BotDecision,
): boolean {
  const { access } = decision;
  if (access?.type !== "connector") return false;
  return Boolean(
    connections?.some(
      (c) =>
        c.providerId === access.id &&
        c.status === "ok" &&
        Date.parse(c.updatedAt) > Date.parse(decision.askedAt),
    ),
  );
}

/* ── The bot's side: asking ────────────────────────────────────────────── */

function openCard(
  bot: BotRecord,
  access: BotAccess,
  details: {
    title: string;
    why: string;
    howTo?: string;
    helpUrl?: string;
    replaces?: string;
  },
): BotDecision {
  const decision: BotDecision = {
    id: newBotId("dec"),
    botId: bot.id,
    kind: "access",
    title: details.title,
    detail: details.why,
    options: [{ id: DECLINED, label: "Not now" }],
    status: "open",
    answer: null,
    access,
    ...(details.howTo ? { howTo: details.howTo } : {}),
    ...(details.helpUrl ? { helpUrl: details.helpUrl } : {}),
    ...(details.replaces ? { replaces: details.replaces } : {}),
    askedAt: new Date().toISOString(),
    answeredAt: null,
  };
  const store = useBotsStore.getState();
  store.addDecision(bot.id, decision);
  store.setMood(bot.id, "alert");
  note(bot.id, "decision", `Asked you for access: ${accessLabel(access)}`);
  return decision;
}

/** Cards for tools that stopped answering, raised by the studio itself. */
export function askToReconnect(
  botId: string,
  broken: readonly BrokenTool[],
): void {
  for (const { server, problem } of broken) {
    const bot = useBotsStore.getState().bots[botId];
    if (!bot) return;
    const name = server.name ?? server.id;
    if (openDecisions(bot).some((d) => d.replaces === name)) continue;
    const entry = findCatalogEntryForServer(server, INTEGRATION_CATALOG);
    const access: BotAccess = entry
      ? { type: "tool", id: entry.id }
      : {
          type: "custom_tool",
          name,
          ...(server.url
            ? { url: server.url }
            : { command: server.command, args: server.args ?? [] }),
          auth: customAuth(server),
          secrets: Object.keys(server.env ?? server.headers ?? {}),
        };
    openCard(bot, access, {
      title: `${entry?.name ?? name} stopped working`,
      why: `It was switched off so this chat could go on. ${clip(
        redactMcpSecrets(problem, server),
        240,
      )}`,
      replaces: name,
    });
  }
}

function customAuth(
  server: MCPServerConfig,
): Extract<BotAccess, { type: "custom_tool" }>["auth"] {
  if (server.auth?.strategy === "oauth2") return "oauth";
  return server.auth && server.auth.strategy !== "none" ? "token" : "none";
}

function savedMatch(
  access: BotAccess,
  tools: readonly MCPServerConfig[],
): MCPServerConfig | null {
  if (access.type === "tool") {
    const entry = catalogEntry(access.id);
    return entry ? findInstalledEntryMatch(entry, [...tools]) : null;
  }
  if (access.type !== "custom_tool") return null;
  return (
    tools.find((server) =>
      access.url
        ? urlsMatch(server.url, access.url)
        : server.command === access.command &&
          (server.args ?? []).join(" ") === (access.args ?? []).join(" "),
    ) ?? null
  );
}

const have = (data: Record<string, unknown>, summary: string) =>
  ({ ok: true, summary, data }) satisfies ActionOutcome;

/** Answers at once when the user has already given this. */
async function alreadyHave(
  access: BotAccess,
  land: Landscape,
  conversationId: string | null,
): Promise<ActionOutcome | { replaces?: string }> {
  const label = accessLabel(access);
  if (access.type === "connector") {
    const connection = land.connections.find(
      (c) => c.providerId === access.id && c.status === "ok",
    );
    if (!connection) return {};
    const github = access.id === "github";
    const here = github && (await giveGithub(conversationId));
    return have(
      {
        already_connected: true,
        name: label,
        ...(github
          ? { env: [GITHUB_SECRET], in_this_chat: here }
          : {
              guidance:
                "Neo already has this connection. If your terminal needs its key, request it again with again: true so the user can enter it.",
            }),
      },
      `${label} was already connected`,
    );
  }
  if (access.type === "secret") {
    const saved = await SecretsService.getSecrets();
    if (!saved.some((secret) => secret.name === access.name)) return {};
    const here = await giveSecrets(conversationId, [access.name]);
    return have(
      {
        already_saved: true,
        env: [access.name],
        in_this_chat: here,
        guidance: `It is saved: use $${access.name} in the terminal. If it turns out to be wrong, request it with again: true.`,
      },
      `${label} was already saved`,
    );
  }
  if (access.type === "plugin") {
    const plugin = (await PluginsManagementService.listInstalledPlugins()).find(
      (p) => p.name === access.id,
    );
    if (!plugin) return {};
    const result: AttachResult = conversationId
      ? await attachPlugin(conversationId, plugin.name, plugin.install_path)
      : { inThisChat: false };
    return have(
      { already_connected: true, name: label, ...whereUsable(result) },
      `${label} was already added`,
    );
  }
  const server = savedMatch(access, land.tools);
  if (!server) return {};
  const name = server.name ?? server.id;
  const broken = await findBrokenTools([server]);
  if (broken.length > 0) return { replaces: name };
  if (canAttachSaved(server) && conversationId) {
    const result = await attachTool(
      conversationId,
      name,
      toCanonicalMcpServer(server),
    );
    return have(
      { already_connected: true, name: label, ...whereUsable(result) },
      `${label} was already connected`,
    );
  }
  return have(
    {
      already_connected: true,
      name: label,
      guidance:
        "It is saved and answers. Look at your own tool list: if its tools are not there, it was added after this chat started, so request it with again: true.",
    },
    `${label} was already connected`,
  );
}

const request: ModuleAction = {
  description:
    "Ask the user for anything you lack. They get a card in this chat to sign in, paste a key, or allow it; you are told when it is done and carry on.",
  args: '{ id?: string (from search), name?: string (a key to ask for, such as "STRIPE_API_KEY"), url?: string | command?: string (a tool server not in the catalog; give it a short name), auth?: "none"|"token"|"oauth", secrets?: string[] (names only), why: string (required: one plain sentence for the user), how_to?: string (where to get the key and the least it must be allowed to do), help_url?: string, again?: boolean (enter it anew, or the user changed their mind) }',
  // Raising a card changes nothing; what the user does with it does.
  effect: "read",
  run: async (args, context: ModuleContext) => {
    const land = await survey();
    const parsed = parseAccessRequest(args, {
      hasConnector: (id) => Boolean(getConnectorManifest(id)),
      hasTool: (id) => Boolean(catalogEntry(id)),
      plugin: (id) => {
        const plugin = land.plugins.find((p) => p.name === id);
        return plugin
          ? {
              source: plugin.source,
              ...(plugin.ref ? { ref: plugin.ref } : {}),
              ...(plugin.repo_path ? { path: plugin.repo_path } : {}),
            }
          : null;
      },
    });
    if (!parsed.ok) return fail(parsed.reason, parsed.guidance);
    const { why, howTo, helpUrl } = parsed.request;
    let { access } = parsed.request;
    const key = accessKey(access);
    const bot = useBotsStore.getState().bots[context.bot.id] ?? context.bot;
    const asked = bot.decisions.filter(
      (d) => d.access && accessKey(d.access) === key,
    );
    if (asked.some((d) => d.status === "open")) {
      return fail(
        "already_asked",
        "The card is still open. Do what you can without it, then end your turn; you are told when it is answered.",
      );
    }
    const again = args.again === true;
    if (!again && asked.at(-1)?.answer === DECLINED) {
      return fail(
        "user_declined",
        "The user said no to this. Find another way to the goal. Ask again (again: true) only if they bring it up.",
      );
    }
    if (access.type === "tool") {
      const entry = catalogEntry(access.id)!;
      if (!getInstallableMcpConnectionOption(entry)) {
        return fail(
          "no_sign_in_here",
          `Neo cannot sign in to ${entry.name} by itself. Other ways in, best first: ask for an API key by name (request {name}) and call its API from the terminal; request {url} if ${entry.name} has its own MCP server; or use another service that does the job. Docs: ${entry.docsUrl}`,
        );
      }
    }
    let replaces: string | undefined;
    if (again) {
      const match = savedMatch(access, land.tools);
      replaces = match ? (match.name ?? match.id) : undefined;
    } else {
      const found = await alreadyHave(
        access,
        land,
        context.conversationId ?? bot.conversationId,
      );
      if ("ok" in found) return found;
      replaces = found.replaces;
    }
    if (access.type === "custom_tool" && access.url && access.auth === "none") {
      const door = await knock(access.url);
      if (door === "no_answer") {
        return fail(
          "no_answer",
          "Nothing answers at that address from here. Check it (is it running, is it https, does the path end in /mcp?) before you ask the user.",
        );
      }
      if (door === "token" || door === "oauth")
        access = { ...access, auth: door };
    }
    if (
      openDecisions(bot).filter((d) => d.kind === "access").length >=
      MAX_OPEN_ACCESS_CARDS
    ) {
      return fail(
        "too_many_cards",
        "Several requests are already waiting. Let the user answer those first.",
      );
    }
    const label = accessLabel(access);
    const decision = openCard(bot, access, {
      title:
        access.type === "secret"
          ? `${bot.name} needs ${label}`
          : `${bot.name} wants to use ${label}`,
      why,
      howTo,
      helpUrl,
      replaces,
    });
    return {
      ok: true,
      summary: `Asked for ${label}`,
      data: {
        status: "pending_user",
        decision_id: decision.id,
        guidance:
          "The card is in the chat. Say in one friendly line what you need and why, do whatever you can without it, then end your turn. You are told when it is done. Never ask for a key in the chat itself.",
      },
    };
  },
};

const search: ModuleAction = {
  description:
    "Find what would let you do something, in plain words: services to sign in to, tools and plugins.",
  args: '{ need: string (such as "read our Linear tickets" or "send email") }',
  effect: "read",
  run: async (args) => {
    const need = text(args.need);
    if (!need) return fail("missing_need");
    const { options } = await survey();
    const found = searchAccess(need, options);
    return {
      ok: true,
      summary: `Looked for a way to ${clip(need, 80)}`,
      data: {
        results: found.map((option) => ({
          id: option.id,
          type: option.type,
          name: option.name,
          does: clip(option.description, 160),
          how: option.how,
          connected: option.connected,
          ...(option.docsUrl ? { docs: option.docsUrl } : {}),
        })),
        guidance: found.some((o) => o.how !== "unavailable")
          ? "Pick the one that fits and request it by id. connected: true means the user already gave it; request it anyway to use it here."
          : "Nothing here connects in one step. You can still get there: ask for the service's API key by name and use its API from the terminal, or request {url} for its MCP server. Read the service's docs first so you can tell the user exactly where to click.",
      },
    };
  },
};

const list: ModuleAction = {
  description: "What you already have: connections, tools and saved key names.",
  args: "{}",
  effect: "read",
  run: async (_args, context) => {
    const [connections, tools, secrets, plugins] = await Promise.all([
      listConnections(),
      savedTools().catch(() => []),
      SecretsService.getSecrets(),
      PluginsManagementService.listInstalledPlugins().catch(() => []),
    ]);
    return {
      ok: true,
      summary: "Looked at what is connected",
      data: {
        connections: connections.map((c) => ({
          id: c.providerId,
          status: c.status,
        })),
        tools: tools.map((tool) => ({
          name: tool.name ?? tool.id,
          on: tool.enabled !== false,
        })),
        secret_names: secrets.map((secret) => secret.name),
        plugins: plugins.map((plugin) => plugin.name),
        waiting_for_user: openDecisions(context.bot)
          .filter((d) => d.access)
          .map((d) => accessLabel(d.access!)),
      },
    };
  },
};

const check: ModuleAction = {
  description:
    "Test every connected tool. One that fails gets a reconnect card for the user.",
  args: "{}",
  effect: "read",
  run: async (_args, context) => {
    const tools = (await savedTools()).filter((t) => t.enabled !== false);
    const broken = await findBrokenTools(tools);
    askToReconnect(context.bot.id, broken);
    return {
      ok: true,
      summary: broken.length
        ? `${broken.length} connected tools do not answer`
        : "Every connected tool answers",
      data: {
        tested: tools.length,
        broken: broken.map(({ server, problem }) => ({
          name: server.name ?? server.id,
          problem: clip(redactMcpSecrets(problem, server), 240),
        })),
        ...(broken.length
          ? { guidance: "The user has a card to reconnect each of them." }
          : {}),
      },
    };
  },
};

const REMOVERS: Record<
  string,
  (id: string, conversationId: string | null) => Promise<boolean>
> = {
  tool: async (id, conversationId) => {
    const tools = await savedTools();
    const entry = catalogEntry(id);
    const server =
      tools.find((tool) => (tool.name ?? tool.id) === id) ??
      (entry ? findInstalledEntryMatch(entry, tools) : null);
    if (!server) return false;
    await SettingsService.deleteMcpServer(server.id);
    if (conversationId)
      await switchOffTools(conversationId, [server.name ?? server.id]);
    await queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEYS.all });
    return true;
  },
  secret: async (id) => {
    const name = secretName(id);
    const saved = await SecretsService.getSecrets();
    if (!saved.some((secret) => secret.name === name)) return false;
    await SecretsService.deleteSecret(name);
    await queryClient.invalidateQueries({ queryKey: SECRETS_QUERY_KEY });
    return true;
  },
  connector: async (id) => {
    const connection = (await listConnections()).find(
      (c) => c.providerId === id,
    );
    if (!connection) return false;
    await EnvironmentService.disconnect(connection.id);
    await invalidateConnectionCaches(queryClient);
    return true;
  },
  plugin: async (id) => {
    const plugins = await PluginsManagementService.listInstalledPlugins();
    if (!plugins.some((plugin) => plugin.name === id)) return false;
    await PluginsManagementService.uninstallPlugin(id);
    return true;
  },
};

const remove: ModuleAction = {
  description:
    "Disconnect something for good, everywhere in Neo. Only when the user asked.",
  args: '{ type: "tool"|"secret"|"connector"|"plugin", id: string }',
  // It affects every other chat, so it is the user's click at any autonomy.
  effect: "always_ask",
  explain: (args) =>
    `Remove ${text(args.id)} (${text(args.type)}). Every chat, bot and automation that uses it loses it.`,
  run: async (args, context) => {
    const remover = Object.prototype.hasOwnProperty.call(
      REMOVERS,
      text(args.type),
    )
      ? REMOVERS[text(args.type)]
      : undefined;
    const id = text(args.id);
    if (!remover || !id) return fail("missing_type_or_id");
    if (!(await remover(id, context.conversationId))) return fail("not_found");
    return {
      ok: true,
      summary: `Removed ${id}`,
      data: { removed: id },
    };
  },
};

export const ACCESS_MODULE: ModuleSpec = {
  title: "Access",
  description:
    "Get whatever a job needs: sign-ins, API keys, tools, plugins. Always available.",
  path: "/environment",
  actions: { search, request, list, check, remove },
};
