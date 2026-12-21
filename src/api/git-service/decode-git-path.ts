/** One or more octal byte escapes at or above 0x80, as in `\346\227\245`. */
const NON_ASCII_ESCAPES = /^(?:[\\/][23][0-7]{2})+/;

const decodeUtf8 = (escapes: string): string | null => {
  const bytes = escapes
    .slice(1)
    .split(/[\\/]/)
    .map((octal) => parseInt(octal, 8));
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(
      new Uint8Array(bytes),
    );
  } catch {
    return null;
  }
};

/**
 * Undo git's quoting of unusual file names.
 *
 * Git prints a path holding non-ASCII bytes or a double quote as a quoted C
 * string (`"\346\227\245.csv"`), and the agent-server passes that on with
 * every backslash turned into a slash (`"/346/227/245.csv"`). Shown as is the
 * name is unreadable, and asking for its diff fails because no such file
 * exists. Bytes that are not valid UTF-8 are left alone: in the slash form they
 * are more likely a real folder named `346`.
 */
export function decodeGitPath(path: string): string {
  // Files of a repository below the workspace carry its folder in front of
  // git's quote: `app/"/346/227/245.csv"`.
  const start = path.startsWith('"') ? 0 : path.indexOf('/"') + 1;
  if (path[start] !== '"' || !path.endsWith('"') || path.length < start + 3) {
    return path;
  }

  const quoted = path.slice(start + 1, -1);
  let decoded = path.slice(0, start);
  let index = 0;
  while (index < quoted.length) {
    const char = quoted[index];
    const isEscape = char === "\\" || char === "/";
    const escapes = isEscape
      ? NON_ASCII_ESCAPES.exec(quoted.slice(index))?.[0]
      : undefined;
    const text = escapes ? decodeUtf8(escapes) : null;

    if (escapes && text !== null) {
      decoded += text;
      index += escapes.length;
    } else if (
      (isEscape && quoted[index + 1] === '"') ||
      (char === "\\" && quoted[index + 1] === "\\")
    ) {
      decoded += quoted[index + 1];
      index += 2;
    } else {
      decoded += char;
      index += 1;
    }
  }
  return decoded;
}
