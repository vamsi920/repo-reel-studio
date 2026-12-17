import { DEFAULT_WORKING_DIR } from "#/api/agent-server-config";

export function getGitPath(
  selectedRepository: string | null | undefined,
  workingDir?: string | null,
): string {
  const normalizedWorkingDir = workingDir?.trim();
  if (normalizedWorkingDir) {
    return normalizedWorkingDir;
  }

  if (!selectedRepository) {
    return DEFAULT_WORKING_DIR;
  }

  const parts = selectedRepository.split("/");
  const repoName = parts[parts.length - 1];

  return `${DEFAULT_WORKING_DIR}/${repoName}`;
}

/**
 * The folder a repository connected in the middle of a chat was cloned into:
 * `<workspace>/<repo>`. Null when the workspace is the repository itself.
 */
export function getNestedRepoDir(
  selectedRepository: string | null | undefined,
  gitPath: string,
): string | null {
  const repoName = selectedRepository?.split("/").pop()?.trim();
  if (!repoName) return null;
  return gitPath.replace(/\/+$/, "").split("/").pop() === repoName
    ? null
    : repoName;
}

/**
 * Asks the workspace root first, then the repository cloned inside it. The
 * root's own answer (or error) stands when the nested one knows no more.
 */
export async function readRootThenNestedRepo<T>(
  nestedDir: string | null,
  read: (nested: string | null) => Promise<T>,
  isEmpty: (result: T) => boolean,
): Promise<T> {
  if (!nestedDir) return read(null);
  const root = await read(null).then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  if (root.ok && !isEmpty(root.value)) return root.value;
  const nested = await read(nestedDir).catch(() => null);
  if (nested !== null && !isEmpty(nested)) return nested;
  if (root.ok) return root.value;
  throw root.error;
}
