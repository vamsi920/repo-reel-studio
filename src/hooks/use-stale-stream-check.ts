import React from "react";
import EventService from "#/api/event-service/event-service.api";
import { useEventStore } from "#/stores/use-event-store";

/** How often the page asks itself whether the live stream went quiet. */
export const STREAM_CHECK_INTERVAL_MS = 15_000;
/** Quiet for this long is worth one small request to the server. */
export const STREAM_QUIET_MS = 30_000;
/** A quiet but healthy conversation is asked about less and less often. */
const MAX_QUIET_MS = 4 * 60_000;
/** An event this new may still be on its way over the socket. */
const DELIVERY_GRACE_MS = 3_000;

/**
 * Notices a live connection that looks open and delivers nothing.
 *
 * Browsers cannot see that the other side of a socket is gone: the page kept
 * showing an old step for minutes while the agent had moved on, until it was
 * reloaded. When nothing has arrived for a while, the newest event is read
 * over REST; if the page does not have it, the socket is reopened and the
 * server resends what was missed. No answer proves nothing (the server holds
 * its answer while a command runs), so it changes nothing.
 */
export function useStaleStreamCheck({
  enabled,
  conversationId,
  conversationUrl,
  sessionApiKey,
  reconnect,
}: {
  enabled: boolean;
  conversationId: string | undefined;
  conversationUrl: string | null | undefined;
  sessionApiKey: string | null | undefined;
  reconnect: () => void;
}): void {
  const reconnectRef = React.useRef(reconnect);
  reconnectRef.current = reconnect;

  React.useEffect(() => {
    if (!enabled || !conversationId) return undefined;
    let cancelled = false;
    let checking = false;
    let quietLimit = STREAM_QUIET_MS;
    let lastArrival = Date.now();
    // Events of a kind the page does not keep would look missing for ever.
    const reopenedFor = new Set<string>();
    const has = (id: string) => useEventStore.getState().eventIds.has(id);

    const unsubscribe = useEventStore.subscribe((state, previous) => {
      if (
        state.eventIds === previous.eventIds &&
        state.events === previous.events
      )
        return;
      lastArrival = Date.now();
      quietLimit = STREAM_QUIET_MS;
    });

    const check = async () => {
      if (checking || Date.now() - lastArrival < quietLimit) return;
      checking = true;
      try {
        const page = await EventService.searchEvents(
          conversationId,
          conversationUrl,
          sessionApiKey,
          { limit: 1, sortOrder: "TIMESTAMP_DESC" },
        );
        const newest = page.items?.[0]?.id;
        if (newest !== undefined) {
          const id = String(newest);
          if (!has(id)) {
            await new Promise((resolve) => {
              setTimeout(resolve, DELIVERY_GRACE_MS);
            });
          }
          if (!cancelled && !has(id) && !reopenedFor.has(id)) {
            reopenedFor.add(id);
            reconnectRef.current();
          }
        }
        quietLimit = Math.min(quietLimit * 2, MAX_QUIET_MS);
      } catch {
        // Busy or offline: the next check, or the socket's own close, tells.
      } finally {
        checking = false;
        lastArrival = Date.now();
      }
    };
    const timer = setInterval(() => void check(), STREAM_CHECK_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
      unsubscribe();
    };
  }, [enabled, conversationId, conversationUrl, sessionApiKey]);
}
