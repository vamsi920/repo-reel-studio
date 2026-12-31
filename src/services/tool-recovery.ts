import i18n from "i18next";
import { v4 as uuidv4 } from "uuid";
import { ConversationClient } from "@openhands/typescript-client/clients";
import { getAgentServerClientOptions } from "#/api/agent-server-client-options";
import { botToolsFolder } from "#/lib/bots/access";
import { I18nKey } from "#/i18n/declaration";
import { OPENHANDS_I18N_NAMESPACE } from "#/i18n";
import { findBotForConversation } from "#/stores/bots-store";
import { displayErrorToast } from "#/utils/custom-toast-handlers";
import {
  findBrokenTools,
  healChatTools,
  isServerFailure,
  type BrokenTool,
} from "./bot-tools";

/**
 * The agent-server connects to every saved tool before it starts a chat or
 * takes a message, and answers 500 when one of them does not respond: a single
 * expired key used to stop every new chat. These find the tool at fault, set
 * it aside and let the chat go on without it.
 *
 * @spec NB-022 — A broken tool never blocks a chat
 */

const nameOf = (tool: BrokenTool): string => tool.server.name ?? tool.server.id;

function announce(broken: readonly BrokenTool[]) {
  displayErrorToast(
    i18n.t(I18nKey.BOTS$TOOLS_SET_ASIDE, {
      ns: OPENHANDS_I18N_NAMESPACE,
      names: broken.map(nameOf).join(", "),
    }),
  );
}

/** True when a tool was switched off and the message is worth sending again. */
export async function recoverBlockedChat(
  conversationId: string,
  error: unknown,
): Promise<boolean> {
  // Only a bot's chat has the folder that lets its tools be changed later.
  if (!isServerFailure(error)) return false;
  const bot = findBotForConversation(conversationId);
  if (!bot) return false;
  const broken = await healChatTools(conversationId).catch(() => []);
  if (broken.length === 0) return false;
  const { askToReconnect } = await import("./bot-access");
  askToReconnect(bot.id, broken);
  announce(broken);
  return true;
}

/**
 * The server keeps the chat it could not start, and answers a second request
 * for the same id with that one. Start over under a new id instead.
 */
async function startUnderNewId(
  payload: Record<string, unknown>,
): Promise<void> {
  const failedId = payload.conversation_id;
  if (typeof failedId !== "string") return;
  const context = (
    payload.agent_settings as { agent_context?: Record<string, unknown> }
  ).agent_context;
  const id = uuidv4();
  // The caller sends this same object again.
  Object.assign(payload, { conversation_id: id });
  // A chat without a chosen folder works in a folder named after its id, and
  // the failed start already made that folder (a git worktree of it, too):
  // starting there again failed with a 500 of its own, so the new chat gets
  // the folder of its new id. A folder the user chose is kept as it is.
  const workspace = payload.workspace as { working_dir?: unknown } | undefined;
  const oldHex = failedId.replace(/-/g, "");
  if (
    workspace &&
    typeof workspace.working_dir === "string" &&
    workspace.working_dir.replace(/\/+$/, "").endsWith(`/${oldHex}`)
  ) {
    workspace.working_dir = `${workspace.working_dir
      .replace(/\/+$/, "")
      .slice(0, -oldHex.length)}${id.replace(/-/g, "")}`;
  }
  if (Array.isArray(context?.registered_marketplaces)) {
    context.registered_marketplaces = context.registered_marketplaces.map(
      (entry: Record<string, unknown>) =>
        entry.source === botToolsFolder(failedId)
          ? { ...entry, source: botToolsFolder(id) }
          : entry,
    );
  }
  await new ConversationClient(getAgentServerClientOptions())
    .deleteConversation(failedId)
    .catch(() => undefined);
}

/** Takes broken tools out of a start request. True when there were any. */
export async function dropBrokenTools(
  payload: Record<string, unknown>,
  error: unknown,
): Promise<boolean> {
  if (!isServerFailure(error)) return false;
  const agent = payload.agent_settings as
    | { mcp_config?: Record<string, unknown> | null }
    | undefined;
  if (!agent?.mcp_config || Object.keys(agent.mcp_config).length === 0)
    return false;
  const broken = (await findBrokenTools().catch(() => [])).filter(
    (tool) => nameOf(tool) in agent.mcp_config!,
  );
  if (broken.length === 0) return false;
  const names = new Set(broken.map(nameOf));
  agent.mcp_config = Object.fromEntries(
    Object.entries(agent.mcp_config).filter(([name]) => !names.has(name)),
  );
  await startUnderNewId(payload);
  announce(broken);
  return true;
}
