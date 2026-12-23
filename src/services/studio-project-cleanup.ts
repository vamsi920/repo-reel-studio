import { BashClient } from "@openhands/typescript-client/clients";
import { buildProjectWorkspaceRoot } from "#/api/agent-server-config";
import { getAgentServerClientOptions } from "#/api/agent-server-client-options";
import { getActiveBackend } from "#/api/backend-registry/active-store";
import { pauseConversation } from "#/hooks/mutation/conversation-mutation-utils";
import { shellQuote } from "#/utils/shell-quote";
import type { ModernizationProject } from "#/stores/modernization-studio-store";

const REMOVE_TIMEOUT_SECONDS = 60;

/**
 * Stop the agent of a studio project the user just deleted (Neo ME, Synth,
 * Neo Test). Without this the agent kept running and spending with no studio
 * page left to pause it. Best effort, reversible: the chat stays in the
 * conversation list and can be resumed there.
 */
export async function stopDeletedProjectAgent(
  conversationId: string | null | undefined,
): Promise<void> {
  if (!conversationId) return;
  await pauseConversation(conversationId).catch(() => {});
}

/**
 * Everything a deleted Neo ME project still holds on the runtime.
 *
 * Removing the project from the store alone left its agent running (and
 * spending) with no studio page to stop it, and left its own checkout
 * (`<base>/projects/<id>/...`, BF-409) on the agent-server's disk (BF-412).
 * Both steps are best effort: the project is already gone for the user, so a
 * failure here is never shown as a failed delete.
 *
 * Only the project's own folder is removed. Projects created before BF-409
 * share `<base>/repos/<owner>/<repo>` with ordinary chats and have no
 * `workspaceKey`, so their folder is left alone, as is any local folder the
 * user picked.
 */
export async function releaseDeletedNeoMeProject(
  project: Pick<ModernizationProject, "conversationId" | "source">,
): Promise<void> {
  await stopDeletedProjectAgent(project.conversationId);

  const { source } = project;
  if (source.kind !== "repository" || !source.workspaceKey) return;
  if (getActiveBackend().backend.kind === "cloud") return;
  const root = buildProjectWorkspaceRoot(source.workspaceKey);
  if (!root) return;

  await new BashClient(getAgentServerClientOptions())
    .executeCommand(
      `rm -rf -- ${shellQuote(root)}`,
      undefined,
      REMOVE_TIMEOUT_SECONDS,
    )
    .catch(() => {});
}
