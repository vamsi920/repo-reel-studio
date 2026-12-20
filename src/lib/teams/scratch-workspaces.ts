import { resolveActiveTeam } from "#/lib/data-platform/repositories/repository-identity";
import { teamRepository } from "#/lib/data-platform/repositories/team-repository";

/** A conversation id with its dashes removed: how the agent-server names its folder. */
const CONVERSATION_FOLDER = /^[0-9a-f]{32}$/;

function folderKey(value: string): string {
  return value.replace(/-/g, "").toLowerCase();
}

function lastSegment(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? "";
}

/**
 * A chat started without a project runs in a folder of its own named after
 * the conversation (`<working dir>/<conversation id>`), and that folder is
 * registered as a team workspace like any other. Once the chat is deleted the
 * folder means nothing, so its rows go too -- every row for that folder, since
 * the same path registered from two backends is two rows.
 *
 * Only a folder whose name IS the conversation's id is touched: a folder or
 * repository the user chose never is. Best-effort: never throws, and a row
 * the user may not delete simply stays.
 */
export async function removeConversationScratchWorkspaces(
  conversationId: string,
): Promise<number> {
  const key = folderKey(conversationId);
  if (!CONVERSATION_FOLDER.test(key)) return 0;
  try {
    const team = await resolveActiveTeam();
    if (!team) return 0;
    const rows = await teamRepository.listWorkspaces(team.id);
    const scratch = rows.filter(
      (row) => folderKey(lastSegment(row.path)) === key,
    );
    let removed = 0;
    for (const row of scratch) {
      try {
        await teamRepository.deleteWorkspace(row.id);
        removed += 1;
      } catch {
        // Not allowed to delete this one (a teammate's): leave it.
      }
    }
    return removed;
  } catch {
    return 0;
  }
}
