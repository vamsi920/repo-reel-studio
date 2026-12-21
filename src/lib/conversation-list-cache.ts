import type { InfiniteData } from "@tanstack/react-query";
import type {
  AppConversation,
  AppConversationPage,
} from "#/api/conversation-service/agent-server-conversation-service.types";

/**
 * The last conversation list the sidebar showed, so a reload can paint it
 * while the agent-server is inside a tool call and cannot answer.
 *
 * One entry for the whole browser, owned by one user on one backend: reading
 * it as anybody else finds nothing and deletes it.
 */
const STORAGE_KEY = "neodevex-conversation-list";

export interface ConversationListScope {
  backendId: string;
  orgId: string | null;
  /** Signed-in user id, or a constant where there is no sign-in. */
  owner: string;
}

const REMEMBERED_FIELDS = [
  "id",
  "title",
  "created_at",
  "updated_at",
  // What the sidebar groups by.
  "selected_repository",
  "selected_branch",
  "git_provider",
  "selected_workspace",
] as const satisfies readonly (keyof AppConversation)[];

type RememberedConversation = Pick<
  AppConversation,
  (typeof REMEMBERED_FIELDS)[number]
>;

const scopeKey = (scope: ConversationListScope): string =>
  JSON.stringify([scope.backendId, scope.orgId, scope.owner]);

export function clearConversationListCache(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // storage unavailable: nothing was kept either
  }
}

const toRemembered = (conversation: AppConversation): RememberedConversation =>
  Object.fromEntries(
    REMEMBERED_FIELDS.map((field) => [field, conversation[field] ?? null]),
  ) as RememberedConversation;

export function writeConversationListCache(
  scope: ConversationListScope,
  conversations: readonly AppConversation[],
): void {
  const items = conversations.map(toRemembered);
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ scope: scopeKey(scope), items }),
    );
  } catch {
    // quota / privacy mode: the next reload shows the skeleton
  }
}

let revision = 0;
const listeners = new Set<() => void>();

/** For `useSyncExternalStore`: changes when a user's own edit is applied. */
export const getConversationListRevision = (): number => revision;

export function subscribeConversationListEdits(
  listener: () => void,
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Applies the user's own rename, delete or create to the remembered list. The
 * server may not answer the list for minutes, and a reload meanwhile would
 * show the state from before.
 */
export function editConversationListCache(
  edit: (
    items: RememberedConversation[],
    backendId: string,
  ) => RememberedConversation[],
): void {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const { scope, items } = JSON.parse(raw) as {
      scope: string;
      items: RememberedConversation[];
    };
    const [backendId] = JSON.parse(scope) as [string];
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        scope,
        // Only the remembered fields, whatever the edit put in.
        items: edit(items, backendId).map((item) =>
          toRemembered(item as AppConversation),
        ),
      }),
    );
  } catch {
    // Unreadable or no room: the next real answer replaces it.
    return;
  }
  revision += 1;
  listeners.forEach((listener) => listener());
}

// Status, address and key are unknown until the server answers.
const toConversation = (item: RememberedConversation): AppConversation => ({
  ...item,
  created_by_user_id: null,
  trigger: null,
  pr_number: [],
  llm_model: null,
  metrics: null,
  execution_status: null,
  conversation_url: null,
  session_api_key: null,
  sandbox_id: null,
  sub_conversation_ids: [],
});

export function readConversationListCache(
  scope: ConversationListScope,
): InfiniteData<AppConversationPage, string | undefined> | undefined {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return undefined;
    const stored = JSON.parse(raw) as {
      scope?: string;
      items?: RememberedConversation[];
    };
    if (stored.scope !== scopeKey(scope)) {
      clearConversationListCache();
      return undefined;
    }
    if (!Array.isArray(stored.items) || stored.items.length === 0) {
      return undefined;
    }
    return {
      pages: [{ items: stored.items.map(toConversation), next_page_id: null }],
      pageParams: [undefined],
    };
  } catch {
    clearConversationListCache();
    return undefined;
  }
}
