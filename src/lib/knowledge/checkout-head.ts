import AgentServerRuntimeService from "#/api/runtime-service/agent-server-runtime-service";

const HEAD_SHA_PATTERN = /^[0-9a-f]{7,64}$/;
const HEAD_COMMAND_TIMEOUT_SECONDS = 15;

/** Reads HEAD only; never fails the shell, so a non-checkout prints nothing. */
const READ_HEAD_COMMAND = "git rev-parse HEAD 2>/dev/null || true";

/** Reads HEAD only once `gitPath` is the top of a real clone (it has an
 * `origin`), so a folder whose clone has not run yet is not mistaken for one. */
const READ_CLONED_HEAD_COMMAND = [
  'test "$(git rev-parse --show-toplevel 2>/dev/null)" = "$(pwd -P)"',
  "git remote get-url origin >/dev/null 2>&1",
  "git rev-parse HEAD 2>/dev/null",
].join(" && ");

/**
 * The checkout's real HEAD, read through the runtime. The agent-server's
 * `/api/git/commits` lists only commits made since the conversation started,
 * so it is empty for a fresh clone; `git rev-parse HEAD` is not. Returns null
 * (never throws) when there is no readable HEAD yet.
 */
export async function readCheckoutHeadSha(
  conversationUrl: string | null,
  sessionApiKey: string | null,
  gitPath: string,
  options: { requireClone?: boolean } = {},
): Promise<string | null> {
  try {
    const result = await AgentServerRuntimeService.executeCommand(
      conversationUrl,
      sessionApiKey,
      options.requireClone
        ? `${READ_CLONED_HEAD_COMMAND} || true`
        : READ_HEAD_COMMAND,
      gitPath,
      HEAD_COMMAND_TIMEOUT_SECONDS,
    );
    const sha = result.stdout?.trim();
    return sha && HEAD_SHA_PATTERN.test(sha) ? sha : null;
  } catch {
    return null;
  }
}
