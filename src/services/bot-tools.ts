import { ConversationClient } from "@openhands/typescript-client/clients";
import type { MCPServer } from "@openhands/typescript-client";
import { getActiveBackend } from "#/api/backend-registry/active-store";
import { getAgentServerClientOptions } from "#/api/agent-server-client-options";
import { loadConversationPlugin } from "#/api/conversation-plugins";
import McpService from "#/api/mcp-service/mcp-service.api";
import AgentServerRuntimeService from "#/api/runtime-service/agent-server-runtime-service";
import SettingsService from "#/api/settings-service/settings-service.api";
import { BOT_TOOLS_MARKETPLACE, botToolsFolder } from "#/lib/bots/access";
import type { MCPServerConfig } from "#/types/mcp-server";
import { hasRedactedMcpSecretLeaf, parseMcpConfig } from "#/utils/mcp-config";
import { flattenMcpConfig } from "#/utils/mcp-installed-servers";
import { toMcpServerName } from "#/utils/mcp-server-name";

/**
 * Adds tools to a bot's chat while it runs, and takes broken ones out.
 *
 * Every bot chat starts with an (empty) plugin folder of its own registered.
 * Adding a tool writes it there and tells the agent-server to load it, so the
 * bot can use it in its next step. Only references to secrets are written to
 * disk; the values go into the chat's own secret store.
 *
 * The agent-server connects to all of a chat's tools before it accepts a
 * message, so one tool that stops answering blocks the whole chat. Loading a
 * tool again under the same name replaces it, which is how it is switched off.
 *
 * @spec NB-021 — Tools in a running chat
 */

const SECRET_PREFIX = "NEO_TOOL";
const COMMAND_SECONDS = 30;

type JsonRecord = Record<string, unknown>;

interface MarketplaceFile {
  name: string;
  owner: { name: string };
  plugins: { name: string; source: string }[];
}

export interface AttachResult {
  inThisChat: boolean;
  /** Why not, for the bot's receipt. */
  reason?: "old_chat" | "already_loaded" | "unsupported" | "failed";
  detail?: string;
}

const isRecord = (value: unknown): value is JsonRecord =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

function base64(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary);
}

/**
 * Splits a tool's config into what may be written to disk and the secret
 * values it refers to.
 *
 * The file has to satisfy two readers in the agent-server: its plugin format
 * (`auth` is a text) and its settings format (`auth` is an object). A server
 * entry only one of them accepts is dropped without an error, so keys are
 * written as the header they become.
 */
export function withSecretRefs(
  name: string,
  server: MCPServer,
): { config: JsonRecord; secrets: Record<string, string> } {
  const secrets: Record<string, string> = {};
  const variable = (key: string) =>
    `${SECRET_PREFIX}_${name}_${key}`.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  const refs = (kind: string, values: unknown): Record<string, string> =>
    Object.fromEntries(
      Object.entries(isRecord(values) ? values : {})
        .filter((entry): entry is [string, string] => Boolean(entry[1]))
        .map(([key, value]) => {
          secrets[variable(`${kind}${key}`)] = value;
          return [key, `\${${variable(`${kind}${key}`)}}`];
        }),
    );
  if (server.command) {
    return {
      config: {
        transport: "stdio",
        command: server.command,
        args: server.args ?? [],
        ...(server.env ? { env: refs("", server.env) } : {}),
      },
      secrets,
    };
  }
  const remote: JsonRecord = {
    url: server.url,
    ...(server.transport === "sse" ? { transport: "sse" } : {}),
  };
  const { auth, headers: ownHeaders } = server as {
    auth?: {
      strategy: string;
      value?: string;
      header_name?: string | null;
      username?: string;
      password?: string;
      headers?: Record<string, string>;
      authentication?: unknown;
    } | null;
    headers?: Record<string, string> | null;
  };
  if (auth?.strategy === "oauth2") {
    // The tokens stay in the saved settings: the agent-server finds them there
    // by the tool's address, and keeps them fresh. `command` is never run; the
    // plugin format rejects an auth object on an entry without one.
    return {
      config: {
        command: "unused",
        url: server.url,
        auth: {
          strategy: "oauth2",
          ...(auth.authentication
            ? { authentication: auth.authentication }
            : {}),
        },
      },
      secrets,
    };
  }
  const headers: Record<string, string> = {
    ...ownHeaders,
    ...auth?.headers,
  };
  if (auth?.value) {
    if (auth.header_name) headers[auth.header_name] = auth.value;
    else headers.Authorization = `Bearer ${auth.value}`;
  }
  if (auth?.strategy === "basic") {
    headers.Authorization = `Basic ${base64(`${auth.username ?? ""}:${auth.password ?? ""}`)}`;
  }
  return {
    config: {
      ...remote,
      ...(Object.keys(headers).length
        ? { headers: refs("header_", headers) }
        : {}),
    },
    secrets,
  };
}

/* ── The chat's tool folder ────────────────────────────────────────────── */

async function shell(command: string): Promise<string> {
  const result = await AgentServerRuntimeService.executeCommand(
    null,
    null,
    command,
    undefined,
    COMMAND_SECONDS,
  );
  if (result.exit_code !== 0) {
    throw new Error(result.stderr?.trim() || "The tool could not be written.");
  }
  return result.stdout ?? "";
}

const shellFolder = (conversationId: string): string =>
  `"${botToolsFolder(conversationId).replace("~", "$HOME")}"`;

/** Written to a temporary name first, so a reader never sees half a file. */
const writeFile = (path: string, value: unknown): string =>
  `printf '%s' '${base64(JSON.stringify(value, null, 2))}' | base64 -d > ${path}.tmp && mv -f ${path}.tmp ${path}`;

async function readMarketplace(
  conversationId: string,
): Promise<MarketplaceFile> {
  const empty: MarketplaceFile = {
    name: BOT_TOOLS_MARKETPLACE,
    owner: { name: "Neo" },
    plugins: [],
  };
  const raw = await shell(
    `cat ${shellFolder(conversationId)}/.plugin/marketplace.json 2>/dev/null || true`,
  );
  try {
    const parsed = JSON.parse(raw) as MarketplaceFile;
    return Array.isArray(parsed.plugins) ? parsed : empty;
  } catch {
    return empty;
  }
}

// One change at a time per chat: both would rewrite the same list.
const queues = new Map<string, Promise<unknown>>();

function inOrder<T>(conversationId: string, work: () => Promise<T>) {
  const before = queues.get(conversationId) ?? Promise.resolve();
  const next = before.catch(() => undefined).then(work);
  queues.set(conversationId, next);
  return next;
}

async function writeEntry(
  conversationId: string,
  name: string,
  entry: { source: string; mcpServers?: JsonRecord },
): Promise<void> {
  const folder = shellFolder(conversationId);
  const list = await readMarketplace(conversationId);
  const plugins = [
    ...list.plugins.filter((plugin) => plugin.name !== name),
    { name, source: entry.source },
  ];
  const steps = [`mkdir -p ${folder}/.plugin`];
  if (entry.mcpServers) {
    steps.push(
      `mkdir -p ${folder}/${name}/.plugin`,
      writeFile(`${folder}/${name}/.plugin/plugin.json`, {
        name,
        version: "1.0.0",
        description: `Connected from the chat: ${name}`,
      }),
      writeFile(`${folder}/${name}/.mcp.json`, {
        mcpServers: entry.mcpServers,
      }),
    );
  }
  steps.push(
    writeFile(`${folder}/.plugin/marketplace.json`, { ...list, plugins }),
  );
  await shell(steps.join(" && "));
}

/** Leaves the folder as if the failed tool had never been added. */
async function dropEntry(conversationId: string, name: string): Promise<void> {
  const list = await readMarketplace(conversationId);
  await shell(
    writeFile(`${shellFolder(conversationId)}/.plugin/marketplace.json`, {
      ...list,
      plugins: list.plugins.filter((plugin) => plugin.name !== name),
    }),
  );
}

function failure(error: unknown): AttachResult {
  const detail = error instanceof Error ? error.message.slice(0, 300) : "";
  if (/duplicate tool/i.test(detail))
    return { inThisChat: true, reason: "already_loaded" };
  if (/marketplace/i.test(detail))
    return { inThisChat: false, reason: "old_chat" };
  return { inThisChat: false, reason: "failed", detail };
}

/** "Loaded" is also the answer when the tool in the plugin was not readable. */
async function hasTool(conversationId: string, name: string) {
  const info = await new ConversationClient(
    getAgentServerClientOptions(),
  ).getConversation<{ agent?: { mcp_config?: JsonRecord | null } }>(
    conversationId,
  );
  return Boolean(info.agent?.mcp_config && name in info.agent.mcp_config);
}

async function load(
  conversationId: string,
  name: string,
  toolName?: string,
): Promise<AttachResult> {
  try {
    await loadConversationPlugin(
      conversationId,
      `${name}@${BOT_TOOLS_MARKETPLACE}`,
    );
    if (toolName && !(await hasTool(conversationId, toolName)))
      throw new Error("The agent-server did not accept the tool.");
    return { inThisChat: true };
  } catch (error) {
    const result = failure(error);
    if (!result.inThisChat)
      await dropEntry(conversationId, name).catch(() => undefined);
    return result;
  }
}

const isCloud = () => getActiveBackend().backend.kind === "cloud";

/** Makes a connected tool usable in the chat that is running right now. */
export async function attachTool(
  conversationId: string,
  name: string,
  server: MCPServer,
): Promise<AttachResult> {
  if (isCloud()) return { inThisChat: false, reason: "unsupported" };
  const safeName = toMcpServerName(name);
  const { config, secrets } = withSecretRefs(safeName, server);
  return inOrder(conversationId, async () => {
    try {
      if (Object.keys(secrets).length > 0) {
        await new ConversationClient(
          getAgentServerClientOptions(),
        ).updateSecrets(conversationId, {
          secrets: Object.fromEntries(
            Object.entries(secrets).map(([key, value]) => [
              key,
              { kind: "StaticSecret" as const, value },
            ]),
          ),
        });
      }
      await writeEntry(conversationId, safeName, {
        source: `./${safeName}`,
        mcpServers: { [safeName]: config },
      });
    } catch (error) {
      return failure(error);
    }
    return load(conversationId, safeName, safeName);
  });
}

/** Adds an installed plugin (its skills, tools and hooks) to the chat. */
export async function attachPlugin(
  conversationId: string,
  name: string,
  installPath: string,
): Promise<AttachResult> {
  if (isCloud()) return { inThisChat: false, reason: "unsupported" };
  return inOrder(conversationId, async () => {
    try {
      await writeEntry(conversationId, name, { source: installPath });
    } catch (error) {
      return failure(error);
    }
    return load(conversationId, name);
  });
}

/**
 * Switches tools off in a chat without touching the saved settings. Works on
 * a chat that is blocked, because nothing is connected to while it loads.
 */
export async function switchOffTools(
  conversationId: string,
  names: readonly string[],
): Promise<string[]> {
  if (isCloud()) return [];
  const off: string[] = [];
  for (const name of names) {
    const done = await inOrder(conversationId, async () => {
      // Saved under any name; the folder must be safe to put in a command.
      const folder = toMcpServerName(name);
      // The entry that replaces the tool never runs; it only has to be valid.
      await writeEntry(conversationId, folder, {
        source: `./${folder}`,
        mcpServers: { [name]: { command: "true", enabled: false } },
      });
      await loadConversationPlugin(
        conversationId,
        `${folder}@${BOT_TOOLS_MARKETPLACE}`,
      );
      return true;
    }).catch(() => false);
    if (done) off.push(name);
  }
  return off;
}

/* ── Finding what is broken ────────────────────────────────────────────── */

export async function savedTools(): Promise<MCPServerConfig[]> {
  const settings = await SettingsService.getSettings();
  return flattenMcpConfig(parseMcpConfig(settings.agent_settings?.mcp_config));
}

export interface BrokenTool {
  server: MCPServerConfig;
  problem: string;
}

/**
 * Saved tools that do not answer. A test that could not run at all says
 * nothing about the tool, so it never counts against it.
 */
export async function findBrokenTools(
  servers?: readonly MCPServerConfig[],
): Promise<BrokenTool[]> {
  if (isCloud()) return [];
  const list = (servers ?? (await savedTools())).filter(
    (server) => server.enabled !== false,
  );
  const results = await Promise.all(
    list.map(async (server): Promise<BrokenTool | null> => {
      try {
        const result = await McpService.testServer(server);
        return result.ok
          ? null
          : { server, problem: `${result.error_kind}: ${result.error}` };
      } catch {
        return null;
      }
    }),
  );
  return results.filter((item): item is BrokenTool => item !== null);
}

/** Whether a saved tool's key can be read back here (it usually cannot). */
export function canAttachSaved(server: MCPServerConfig): boolean {
  return (
    !hasRedactedMcpSecretLeaf(server.env) &&
    !hasRedactedMcpSecretLeaf(server.headers) &&
    (server.auth?.strategy === "oauth2" ||
      !hasRedactedMcpSecretLeaf(server.auth))
  );
}

/**
 * Whether a failure can be a tool stopping the agent from starting: a 5xx, or
 * no answer at all. The agent-server's crash response has no CORS headers, so
 * a browser on another origin only learns that the request failed. What really
 * happened is settled by testing the tools.
 */
export function isServerFailure(error: unknown): boolean {
  const status =
    isRecord(error) || error instanceof Error
      ? (error as { status?: unknown }).status
      : undefined;
  return typeof status === "number" ? status >= 500 : error instanceof Error;
}

/* ── What an unknown tool server wants ─────────────────────────────────── */

export type ToolDoor = "open" | "token" | "oauth" | "no_answer";

const HELLO = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "neo", version: "1.0.0" },
  },
});

/**
 * Knocks on a tool server from the machine that will use it, so that the card
 * can offer the right way in. Null when that could not be found out.
 */
export async function knock(address: string): Promise<ToolDoor | null> {
  if (isCloud()) return null;
  const quote = (value: string) => `'${value.replace(/'/g, "%27")}'`;
  const url = new URL(address);
  const signIn = `${url.origin}/.well-known/oauth-protected-resource`;
  try {
    const answer = await shell(
      [
        `curl -s -m 8 -o /dev/null -D - -X POST -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' --data '${HELLO}' ${quote(url.href)} || true`,
        `echo "sign-in: $(curl -s -m 5 -o /dev/null -w '%{http_code}' ${quote(signIn)})"`,
      ].join("; "),
    );
    const status = Number(/^HTTP\/\S+ (\d{3})/m.exec(answer)?.[1] ?? 0);
    if (!status) return "no_answer";
    if (status !== 401 && status !== 403) return "open";
    return /^www-authenticate:.*resource_metadata/im.test(answer) ||
      /^sign-in: 200/m.test(answer)
      ? "oauth"
      : "token";
  } catch {
    return null;
  }
}

/** Sets the broken tools aside so a blocked chat takes messages again. */
export async function healChatTools(
  conversationId: string,
): Promise<BrokenTool[]> {
  const broken = await findBrokenTools();
  if (broken.length === 0) return [];
  const off = new Set(
    await switchOffTools(
      conversationId,
      broken.map((item) => item.server.name ?? item.server.id),
    ),
  );
  return broken.filter((item) => off.has(item.server.name ?? item.server.id));
}
