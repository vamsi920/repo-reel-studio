import { shellQuote } from "#/utils/shell-quote";

/**
 * The instruction the app appends to the first message of a GitHub repo
 * conversation so the agent clones (or updates) the checkout and commits
 * under the right name. The agent needs it; the user never typed it, so the
 * transcript hides it.
 */
export const CLONE_INSTRUCTION_PREFIX = "Before doing anything else, run: ";

/**
 * Follows the command on its own line. Without it the agent opens its first
 * answer with "I ran your setup command", about text the user never saw.
 */
export const CLONE_INSTRUCTION_NOTE =
  "\n(Automatic setup, not written by the user: do not mention it in your replies unless it fails.)";

/**
 * Checks out a remote branch, whatever its name. A name starting with "-"
 * cannot be a local branch and would be read as an option, so its remote ref
 * is checked out instead; the trailing `--` keeps a branch that shares its
 * name with a file from being read as that file.
 */
export function gitCheckoutCommand(branch: string): string {
  const ref = branch.startsWith("-") ? `origin/${branch}` : branch;
  return `git checkout ${shellQuote(ref)} --`;
}

/**
 * Checks out the fetched code in a folder that has no checkout yet. `-B`
 * points the local branch at the remote one even when the agent server's own
 * first commit already sits on a branch of that name.
 */
export function gitFirstCheckoutCommand(branch?: string): string {
  if (!branch) {
    return `git remote set-head origin --auto >/dev/null && git checkout -B "$(git rev-parse --abbrev-ref origin/HEAD | cut -d/ -f2-)" --track origin/HEAD --`;
  }
  if (branch.startsWith("-")) return gitCheckoutCommand(branch);
  return `git checkout -B ${shellQuote(branch)} --track ${shellQuote(`origin/${branch}`)} --`;
}

/**
 * Who the agent commits as when Settings > Application has no git
 * identity. The agent-server's own fallback is "openhands
 * <openhands@all-hands.dev>", which showed up on every pull request.
 */
export const DEFAULT_GIT_USER_NAME = "Neo";
export const DEFAULT_GIT_USER_EMAIL = "neo@neodevx.com";
/** The upstream defaults still stored in older settings. */
const UPSTREAM_GIT_NAMES = new Set(["openhands"]);
const UPSTREAM_GIT_EMAILS = new Set(["openhands@all-hands.dev"]);

/** A value safe inside single quotes in a shell command. */
function shellSafe(value: string): string {
  return value
    .replace(/[^\p{L}\p{N} ._@+-]/gu, "")
    .trim()
    .slice(0, 100);
}

export function resolveGitIdentity(settings: {
  git_user_name?: string | null;
  git_user_email?: string | null;
}): { name: string; email: string } {
  const name = shellSafe(settings.git_user_name ?? "");
  const email = shellSafe(settings.git_user_email ?? "");
  return {
    name:
      name && !UPSTREAM_GIT_NAMES.has(name.toLowerCase())
        ? name
        : DEFAULT_GIT_USER_NAME,
    email:
      email && !UPSTREAM_GIT_EMAILS.has(email.toLowerCase())
        ? email
        : DEFAULT_GIT_USER_EMAIL,
  };
}

/** `; git config user.name '...'; git config user.email '...'` */
export function gitIdentityCommands(identity: {
  name: string;
  email: string;
}): string {
  return `; git config user.name '${shellSafe(identity.name)}'; git config user.email '${shellSafe(identity.email)}'`;
}

/**
 * The instruction runs from its prefix to the closing `fi` (and identity,
 * and the note; older conversations have none).
 */
const CLONE_INSTRUCTION_PATTERN =
  /\s*Before doing anything else, run: if \[ -d \.git \][\s\S]*?; fi(?:; git config user\.(?:name|email) '[^']*')*(?:\n\(Automatic setup, not written by the user:[^)]*\))?/g;

/**
 * The command that instruction asks for, as it appears in a tool call. The
 * studios' live logs skip it: the user never asked for it.
 */
export function isCloneCommand(command: string): boolean {
  return (
    command.trimStart().startsWith("if [ -d .git ]") &&
    command.includes("git remote set-url origin")
  );
}

export function stripCloneInstruction(text: string): string {
  return text.includes(CLONE_INSTRUCTION_PREFIX)
    ? text.replace(CLONE_INSTRUCTION_PATTERN, "").trimEnd()
    : text;
}
