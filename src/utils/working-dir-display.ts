const trimRoot = (workingDir?: string | null): string =>
  workingDir?.trim().replace(/\/+$/, "") ?? "";

/**
 * A command as shown in a title: without the leading `cd <workdir> &&` agents
 * put in front of nearly everything. Only the exact working directory is
 * dropped; a `cd` anywhere else says something.
 */
export function commandForTitle(
  command: string,
  workingDir?: string | null,
): string {
  const root = trimRoot(workingDir);
  const match = /^\s*cd\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|"']+))\s*&&\s*/.exec(
    command,
  );
  if (!root || !match) return command;
  const target = trimRoot(match[1] ?? match[2] ?? match[3]);
  return (target === root && command.slice(match[0].length)) || command;
}

/** A path as shown in a title: relative inside the working directory. */
export function pathForTitle(path: string, workingDir?: string | null): string {
  const root = trimRoot(workingDir);
  return (
    (root && path.startsWith(`${root}/`) && path.slice(root.length + 1)) || path
  );
}
