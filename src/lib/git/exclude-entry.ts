/**
 * Shell step that keeps a folder Neo writes out of the user's commits, without
 * touching their `.gitignore`. Git is asked for the file: in a worktree, where
 * conversations run by default, `.git` is a file and `.git/info` is not there.
 * Never fails, so it can sit in an `&&` chain. `entry` must be a constant.
 */
export function gitExcludeCommand(entry: string): string {
  const file = '"$(git rev-parse --git-path info/exclude)"';
  return `if git rev-parse --git-dir >/dev/null 2>&1 && ! grep -qxF '${entry}' ${file} 2>/dev/null; then mkdir -p "$(dirname ${file})" && printf '\\n%s\\n' '${entry}' >> ${file} || true; fi`;
}
