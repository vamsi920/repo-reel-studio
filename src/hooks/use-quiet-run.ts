import React from "react";
import { useEventStore } from "#/stores/use-event-store";
import {
  isActionEvent,
  isConversationStateUpdateEvent,
} from "#/types/agent-server/type-guards";
import type { OHEvent } from "#/stores/use-event-store";
import { agentServerTimestampMs } from "#/utils/agent-server-timestamp";

/**
 * How long a running conversation may go without a single new event before a
 * studio says so (BF-413). A model call that never answers keeps the run
 * "running" for up to 5 minutes per try, and the agent server tries six
 * times, so without this the page showed only its working motion for half an
 * hour.
 */
export const QUIET_RUN_NOTICE_MS = 5 * 60_000;
const QUIET_RUN_TICK_MS = 15_000;

export type QuietRun = {
  /** A command the agent started has not answered, or the model has not. */
  waitingOn: "command" | "model";
  minutes: number;
} | null;

/**
 * Non-null once `running` has stayed true with no new event in the loaded
 * conversation for `thresholdMs`. The clock starts when the page saw the
 * last live event. When events arrive in a batch (the history loaded after
 * a reload) it starts from the newest one's own time instead, so reopening
 * a hung run does not hide the notice for another five minutes; a live
 * event uses its arrival time, so a server clock that is off cannot raise
 * the notice on a busy run.
 */
export function useQuietRun(
  running: boolean,
  thresholdMs: number = QUIET_RUN_NOTICE_MS,
): QuietRun {
  const count = useEventStore((s) => s.events.length);
  // The state snapshot the server sends on every (re)connect is not activity.
  const last = useEventStore((s) => lastActivity(s.events));
  const lastId = last?.id ?? null;
  const lastAt = last?.timestamp;
  const lastIsCommand = Boolean(last && isActionEvent(last));
  const [since, setSince] = React.useState(() => Date.now());
  const [now, setNow] = React.useState(() => Date.now());
  const seenCountRef = React.useRef(0);

  React.useEffect(() => {
    const at = Date.now();
    // More than one event since the last render: a history load.
    const batch = count - seenCountRef.current > 1;
    const stamped = lastAt ? agentServerTimestampMs(lastAt) : NaN;
    setSince(batch && stamped <= at ? stamped : at);
    setNow(at);
    // Only new activity restarts the clock: not `count` (state snapshots),
    // and not `running`, which turns true after a reload once the state
    // arrives, after the history that dates the last activity.
  }, [lastId]);

  // After the effect above, so it compares against the previous render.
  React.useEffect(() => {
    seenCountRef.current = count;
  }, [count]);

  React.useEffect(() => {
    if (!running) return undefined;
    const id = setInterval(() => setNow(Date.now()), QUIET_RUN_TICK_MS);
    return () => clearInterval(id);
  }, [running]);

  const quietFor = now - since;
  if (!running || quietFor < thresholdMs) return null;
  return {
    waitingOn: lastIsCommand ? "command" : "model",
    minutes: Math.floor(quietFor / 60_000),
  };
}

function lastActivity(events: readonly OHEvent[]): OHEvent | undefined {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    if (!isConversationStateUpdateEvent(events[i])) return events[i];
  }
  return undefined;
}
