import { ConversationClient } from "@openhands/typescript-client/clients";
import { getActiveBackend } from "#/api/backend-registry/active-store";
import { getAgentServerClientOptions } from "#/api/agent-server-client-options";
import { savedSecretRefs } from "#/api/agent-server-adapter";
import { SecretsService } from "#/api/secrets-service";

/**
 * A chat is given the saved secrets that exist when it starts. A secret
 * saved afterwards (typically because the agent asked for it) never reached
 * that chat, even after a restart, so the agent kept answering that it was
 * not set. Before each message the chat is given every saved secret it has
 * not been given yet in this tab. Never blocks or fails a send.
 *
 * Not covered: a secret deleted while a chat runs stays in that chat's
 * terminal (a long-lived shell keeps what it exported) until the chat's
 * server restarts; the agent-server has no way to unset it.
 */

const NAMES_TTL_MS = 30_000;
const PUSH_TIMEOUT_MS = 3_000;

let cachedNames: { at: number; version: number; names: string[] } | null = null;
let version = 0;
const pushed = new Map<string, string>();

/** Called when this tab saves, renames or deletes a secret. */
export function noteSecretsChanged(): void {
  version += 1;
  cachedNames = null;
}

async function savedNames(): Promise<string[]> {
  const now = Date.now();
  const cached = cachedNames;
  if (cached?.version === version && now - cached.at < NAMES_TTL_MS) {
    return cached.names;
  }
  const seenVersion = version;
  const names = (await SecretsService.getSecrets())
    .map((secret) => secret.name)
    .sort();
  if (seenVersion === version) {
    cachedNames = { at: now, version, names };
  }
  return names;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function push(conversationId: string): Promise<void> {
  const names = await savedNames();
  if (names.length === 0) return;
  const key = names.join("\n");
  if (pushed.get(conversationId) === key) return;
  await new ConversationClient(getAgentServerClientOptions()).updateSecrets(
    conversationId,
    { secrets: savedSecretRefs(names.map((name) => ({ name }))) } as never,
  );
  pushed.set(conversationId, key);
}

export async function syncSavedSecretsToChat(
  conversationId: string,
): Promise<void> {
  if (getActiveBackend().backend.kind === "cloud") return;
  try {
    // One budget for the whole step, so a slow server delays a send by
    // at most PUSH_TIMEOUT_MS.
    await withTimeout(push(conversationId), PUSH_TIMEOUT_MS);
  } catch {
    // The message still goes out; the next one tries again.
  }
}

/** Test seam. */
export function resetChatSecretSync(): void {
  cachedNames = null;
  version = 0;
  pushed.clear();
}
