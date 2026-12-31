import { create } from "zustand";

export type PendingUserMessageStatus = "sending" | "error";

/**
 * How long a pending message is allowed to stay in "sending" state before we
 * give up and flip it to "error" with a retry link. This guards against the
 * "server crashed / websocket dropped after our send resolved, echo never
 * arrives" scenario where the message would otherwise hang forever.
 *
 * Exported so tests can override it via vi.fakeTimers without hard-coding the
 * value.
 */
export const PENDING_MESSAGE_TIMEOUT_MS = 150_000;

export interface PendingUserMessage {
  id: string;
  /**
   * The conversation this pending message belongs to. The chat UI filters the
   * global queue by the active conversation id so messages enqueued in one
   * conversation never leak into another when the user switches.
   */
  conversationId: string;
  /** User-visible bubble text (what the user typed; no file annotations). */
  text: string;
  /**
   * The exact string sent to the server (may include the appended
   * "Files uploaded: …" prompt when attachments are present). Used as the
   * primary key when matching against the echoed `UserMessageEvent`.
   */
  content: string;
  status: PendingUserMessageStatus;
  imageUrls: string[];
  fileUrls: string[];
  timestamp: string;
  errorMessage?: string;
  /**
   * True once the underlying `send()` call has resolved successfully, i.e.
   * the message has actually been handed off to the server (over the
   * WebSocket or the REST fallback). Before that point "sending" only means
   * "queued locally" and a Stop/cancel action can genuinely prevent the send;
   * after it, the server already has the message and Stop can no longer stop
   * anything real — it would just hide the local bubble while the agent
   * still processes the message, risking a duplicate turn if the user
   * resends the restored draft. Callers that don't go through the standard
   * send path (e.g. cloud task provisioning) never set this, so their
   * entries keep the original always-show-Stop behavior.
   */
  dispatched?: boolean;
}

interface OptimisticUserMessageState {
  pendingMessages: PendingUserMessage[];
}

export interface EnqueuePendingMessagePayload {
  conversationId: string;
  /** User-visible text for the bubble. */
  text: string;
  /**
   * The exact string sent to the server. Defaults to `text` for call sites
   * that don't transform the content (e.g. git-control-bar, task-card).
   */
  content?: string;
  imageUrls?: string[];
  fileUrls?: string[];
  timestamp?: string;
}

interface OptimisticUserMessageActions {
  /**
   * Append a new user message to the queue with status "sending".
   * Returns the locally-generated id for later updates. Schedules a
   * `PENDING_MESSAGE_TIMEOUT_MS` watchdog that flips the entry to "error" if
   * it's still in "sending" state when the timer fires.
   */
  enqueuePendingMessage: (payload: EnqueuePendingMessagePayload) => string;
  /** Mark a pending message as failed (the API rejected it). */
  markPendingMessageError: (id: string, errorMessage?: string) => void;
  /**
   * The server answered a message on the socket with a ServerErrorEvent: it
   * did not take it. Every message of that conversation still "sending" is
   * failed at once (with Retry) instead of waiting for the watchdog, which
   * keeps waiting while the agent looks busy.
   */
  failSendingMessages: (conversationId: string, errorMessage?: string) => void;
  /** Mark a pending message as sending again (used when retrying). */
  markPendingMessageSending: (id: string) => void;
  /**
   * Mark a pending message as actually dispatched to the server (the
   * underlying `send()` resolved successfully). Hides the Stop affordance
   * for it, since cancelling locally can no longer prevent the real send.
   * No-ops if the id is no longer in the queue (e.g. already stopped/removed
   * or already consumed by the echo).
   */
  markPendingMessageDispatched: (id: string) => void;
  /** Drop a pending message from the queue (e.g., after success/cancellation). */
  removePendingMessage: (id: string) => void;
  /**
   * Remove the pending message that matches the given echoed `content` in
   * the given conversation. Matching is done by exact content equality on
   * messages still in "sending" state; if no match exists we fall back to
   * removing the oldest "sending" entry in that conversation so that an echo
   * with a slightly munged body (e.g. trailing-whitespace stripped by the
   * server) still clears its bubble. Scoping by `conversationId` ensures a
   * stale ack for one conversation never pops a pending entry belonging to
   * another.
   */
  consumeMatchingPendingMessage: (
    conversationId: string,
    content: string,
    options?: {
      /**
       * Never fall back to the oldest entry. For echoes read back from
       * history: those are older messages, and the fallback let one of them
       * clear a message just sent (then refused) without a word.
       */
      exactOnly?: boolean;
    },
  ) => PendingUserMessage | null;
  /** Wipe all queued messages (e.g., when changing conversations). */
  clearPendingMessages: () => void;
  /**
   * Move pending entries from a provisional task URL (`task-{uuid}`) to the
   * real conversation id once cloud provisioning finishes.
   */
  reassignPendingMessages: (
    fromConversationId: string,
    toConversationId: string,
  ) => void;
}

type OptimisticUserMessageStore = OptimisticUserMessageState &
  OptimisticUserMessageActions;

const initialState: OptimisticUserMessageState = {
  pendingMessages: [],
};

// Use a timestamp + random suffix instead of a module-level counter so ids
// stay unique across test resets and don't accumulate state between runs.
// `crypto.randomUUID` would be ideal but isn't available in older test
// environments, so a base36 random suffix is a safe lowest-common-denominator.
const generatePendingId = (): string =>
  `pending-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

// Conversations whose agent is in the middle of a step. The runtime holds a
// conversation's lock for the whole of a tool call, so a message handed to it
// while a long command runs is only echoed back once that command ends, which
// can be minutes later. Such a message was delivered, not lost: the watchdog
// must not call it failed (a Retry would send it a second time).
const busyConversations = new Set<string>();

/**
 * Tell the pending-message watchdog whether this conversation's agent is in
 * the middle of a step. Called by the chat as the agent state changes.
 */
export const setPendingConversationBusy = (
  conversationId: string,
  busy: boolean,
) => {
  if (busy) busyConversations.add(conversationId);
  else busyConversations.delete(conversationId);
};

export const isPendingConversationBusy = (conversationId: string) =>
  busyConversations.has(conversationId);

// One live watchdog per pending id. Re-arming (retry) replaces the previous
// timer so an attempt always gets the full `PENDING_MESSAGE_TIMEOUT_MS`
// instead of inheriting whatever was left on the first send's clock.
const watchdogTimers = new Map<string, ReturnType<typeof setTimeout>>();

// Watchdog: if the server echo never lands (WS dropped, server crashed,
// network partition), flip this entry to "error" so the user gets a
// retry link instead of a permanently-pinned "Sending…" bubble.
const armWatchdog = (id: string) => {
  const previous = watchdogTimers.get(id);
  if (previous !== undefined) clearTimeout(previous);
  watchdogTimers.set(
    id,
    setTimeout(() => {
      watchdogTimers.delete(id);
      const store = useOptimisticUserMessageStore.getState();
      const current = store.pendingMessages.find((m) => m.id === id);
      if (current?.status !== "sending") return;
      // Handed to the server while its agent is busy: the echo comes when
      // the current step ends. Keep waiting instead of offering a Retry
      // that would deliver the message twice.
      if (current.dispatched && busyConversations.has(current.conversationId)) {
        armWatchdog(id);
        return;
      }
      store.markPendingMessageError(id, "Send timed out");
    }, PENDING_MESSAGE_TIMEOUT_MS),
  );
};

// Cancel and forget a pending message's watchdog once it no longer needs
// one (removed, matched by an echo, or its conversation was cleared) so the
// timer doesn't keep running in the background until it fires as a no-op.
const clearWatchdog = (id: string | undefined) => {
  if (id === undefined) return;
  const timer = watchdogTimers.get(id);
  if (timer !== undefined) {
    clearTimeout(timer);
    watchdogTimers.delete(id);
  }
};

export const useOptimisticUserMessageStore = create<OptimisticUserMessageStore>(
  (set) => ({
    ...initialState,

    enqueuePendingMessage: (payload) => {
      const id = generatePendingId();
      const message: PendingUserMessage = {
        id,
        conversationId: payload.conversationId,
        text: payload.text,
        content: payload.content ?? payload.text,
        status: "sending",
        imageUrls: payload.imageUrls ?? [],
        fileUrls: payload.fileUrls ?? [],
        timestamp: payload.timestamp ?? new Date().toISOString(),
        dispatched: false,
      };
      set((state) => ({
        pendingMessages: [...state.pendingMessages, message],
      }));

      armWatchdog(id);

      return id;
    },

    markPendingMessageError: (id, errorMessage) =>
      set((state) => ({
        pendingMessages: state.pendingMessages.map((message) =>
          message.id === id
            ? { ...message, status: "error", errorMessage }
            : message,
        ),
      })),

    failSendingMessages: (conversationId, errorMessage) => {
      const failed = useOptimisticUserMessageStore
        .getState()
        .pendingMessages.filter(
          (message) =>
            message.status === "sending" &&
            message.conversationId === conversationId,
        );
      failed.forEach((message) => clearWatchdog(message.id));
      if (failed.length === 0) return;
      const ids = new Set(failed.map((message) => message.id));
      set((state) => ({
        pendingMessages: state.pendingMessages.map((message) =>
          ids.has(message.id)
            ? // Refused, so not delivered: a later echo must not count it.
              { ...message, status: "error", errorMessage, dispatched: false }
            : message,
        ),
      }));
    },

    // A retry is a fresh send, so it gets a fresh watchdog: without one, a
    // retry whose echo never arrives would sit on "Sending…" forever because
    // the only timer ever scheduled was the first send's.
    markPendingMessageSending: (id) => {
      set((state) => ({
        pendingMessages: state.pendingMessages.map((message) =>
          message.id === id
            ? {
                ...message,
                status: "sending",
                errorMessage: undefined,
                dispatched: false,
              }
            : message,
        ),
      }));
      armWatchdog(id);
    },

    markPendingMessageDispatched: (id) =>
      set((state) => ({
        pendingMessages: state.pendingMessages.map((message) =>
          message.id === id ? { ...message, dispatched: true } : message,
        ),
      })),

    removePendingMessage: (id) => {
      clearWatchdog(id);
      set((state) => ({
        pendingMessages: state.pendingMessages.filter(
          (message) => message.id !== id,
        ),
      }));
    },

    consumeMatchingPendingMessage: (conversationId, content, options) => {
      // Single atomic `set` so the find + filter can't observe an interleaved
      // mutation from another action. We prefer an exact content match (this
      // is what makes out-of-order echoes safe: an echo of "world" will pop
      // the "world" bubble, not the older "hello" one). If no exact match
      // exists — e.g. the server slightly munged the body — fall back to the
      // oldest "sending" entry in this conversation so the user doesn't end
      // up with a permanently-stuck bubble in the happy-path single-message
      // case.
      // Widen via cast (not just an annotation): TS's control-flow analysis
      // narrows a `let null` initializer to the literal `null` type for every
      // read in this outer scope, since it never traces the reassignment
      // inside the nested `set` callback below — without the cast, reading
      // `consumed` afterward incorrectly type-errors as `never`.
      let consumed = null as PendingUserMessage | null;
      set((state) => {
        const indexed = state.pendingMessages.map((m, i) => ({ m, i }));
        const sending = indexed.filter(
          ({ m }) =>
            m.status === "sending" && m.conversationId === conversationId,
        );
        const exact = sending.find(({ m }) => m.content === content);
        // A message that reached the server but timed out waiting for its
        // echo was delivered after all: its late echo clears the failed
        // bubble, so the user is not left a Retry that sends it twice.
        const lateDelivered = indexed.find(
          ({ m }) =>
            m.status === "error" &&
            m.dispatched === true &&
            m.conversationId === conversationId &&
            m.content === content,
        );
        const target =
          exact ??
          lateDelivered ??
          (options?.exactOnly ? undefined : sending[0]);
        if (!target) return state;
        consumed = target.m;
        return {
          pendingMessages: [
            ...state.pendingMessages.slice(0, target.i),
            ...state.pendingMessages.slice(target.i + 1),
          ],
        };
      });
      clearWatchdog(consumed?.id);
      return consumed;
    },

    clearPendingMessages: () =>
      set((state) => {
        state.pendingMessages.forEach((message) => clearWatchdog(message.id));
        return { ...initialState };
      }),

    reassignPendingMessages: (fromConversationId, toConversationId) =>
      set((state) => ({
        pendingMessages: state.pendingMessages.map((message) =>
          message.conversationId === fromConversationId
            ? { ...message, conversationId: toConversationId }
            : message,
        ),
      })),
  }),
);
