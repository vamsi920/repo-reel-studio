import { ConversationClient } from "@openhands/typescript-client/clients";
import { getAgentServerClientOptions } from "#/api/agent-server-client-options";
import { findBrokenTools, savedTools } from "./bot-tools";

export { isServerFailure } from "./bot-tools";

/**
 * Why the agent-server refused a chat message, when a tool is the reason.
 *
 * The server (re)connects every tool of a chat before it takes a message, for
 * example after it restarted. When one of them does not answer, it replies on
 * the socket with a ServerErrorEvent whose detail is the tool library's own
 * text ("Connection closed"), and the chat cannot take any message until that
 * tool works again. The page used to show only that text and leave the
 * message on "Sending…" forever.
 *
 * @spec NB-022 — A broken tool never blocks a chat
 */

type ChatAgent = { mcp_config?: Record<string, unknown> | null };

async function chatToolNames(conversationId: string): Promise<string[] | null> {
  try {
    const info = (await new ConversationClient(
      getAgentServerClientOptions(),
    ).getConversation(conversationId)) as unknown as { agent?: ChatAgent };
    const config = info?.agent?.mcp_config;
    if (!config || typeof config !== "object") return [];
    const servers =
      "mcpServers" in config &&
      config.mcpServers &&
      typeof config.mcpServers === "object"
        ? (config.mcpServers as Record<string, unknown>)
        : config;
    return Object.keys(servers);
  } catch {
    return null;
  }
}

/**
 * Names of this chat's tools that do not answer now; empty when no tool
 * explains the refusal or it could not be found out. A tool removed from
 * the settings since the chat started cannot be tested here (its secrets
 * are not served back), so it is never blamed.
 */
export async function findToolsBlockingChat(
  conversationId: string,
): Promise<string[]> {
  const names = await chatToolNames(conversationId);
  if (names !== null && names.length === 0) return [];
  const saved = await savedTools().catch(() => null);
  if (!saved) return [];
  const nameOf = (server: { name?: string; id: string }) =>
    server.name ?? server.id;
  const inChat = names
    ? saved.filter((server) => names.includes(nameOf(server)))
    : saved;
  const broken = await findBrokenTools(inChat).catch(() => []);
  return broken.map((tool) => nameOf(tool.server));
}
