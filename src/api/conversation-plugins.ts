import { ConversationClient } from "@openhands/typescript-client/clients";
import { getActiveBackend } from "./backend-registry/active-store";
import { getAgentServerClientOptions } from "./agent-server-client-options";

/**
 * Adds a plugin to a conversation that is already running.
 *
 * The agent-server has the route (`load_plugin`), but the released
 * typescript-client has no method for it yet, so this uses the typed
 * client's own transport. Drop the cast once the client ships the method.
 */
interface PostTransport {
  post: (path: string, body: unknown) => Promise<unknown>;
}

const LOAD_TIMEOUT_MS = 90_000;

export async function loadConversationPlugin(
  conversationId: string,
  pluginRef: string,
): Promise<void> {
  if (getActiveBackend().backend.kind === "cloud") {
    throw new Error("Adding tools to a running chat needs a local backend.");
  }
  const client = new ConversationClient(
    getAgentServerClientOptions({ timeout: LOAD_TIMEOUT_MS }),
  );
  const transport = (client as unknown as { client: PostTransport }).client;
  await transport.post(
    `/api/conversations/${encodeURIComponent(conversationId)}/load_plugin`,
    { plugin_ref: pluginRef },
  );
}
