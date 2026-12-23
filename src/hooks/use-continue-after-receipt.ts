import React from "react";

import { nudgeOnce } from "#/services/studio-call-claim";
import { deliverReceipt } from "#/services/client-tool-receipts";
import { useEventStore } from "#/stores/use-event-store";
import type { OpenHandsEvent } from "#/types/agent-server/core";

/** Time for a receipt to start a run by itself before the agent is nudged. */
const CONTINUE_DELAY_MS = 2500;

/**
 * One nudge when the agent sits idle with a receipt it never acted on (the
 * answer to a card included): a receipt that lands mid-turn starts no new run.
 */
export function useContinueAfterReceipt({
  conversationId,
  agentIdle,
  findReceiptId,
  message,
}: {
  conversationId: string;
  agentIdle: boolean;
  findReceiptId: (
    events: readonly OpenHandsEvent[],
    now: number,
  ) => string | null;
  message: string;
}) {
  const nudgedReceiptRef = React.useRef<string | null>(null);
  const eventCount = useEventStore((s) => s.events.length);

  React.useEffect(() => {
    if (!agentIdle) return undefined;
    const receiptId = findReceiptId(
      useEventStore.getState().events,
      Date.now(),
    );
    if (receiptId === null || nudgedReceiptRef.current === receiptId)
      return undefined;
    const timer = setTimeout(() => {
      // Marked only when sent: if the receipt itself starts a run, or another
      // event arrives first, the cleanup cancels this and it is judged again.
      nudgedReceiptRef.current = receiptId;
      // Every open tab of this chat sees the same receipt lie there: one asks.
      void nudgeOnce(receiptId, () => deliverReceipt(conversationId, message));
    }, CONTINUE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [agentIdle, conversationId, eventCount, findReceiptId, message]);
}
