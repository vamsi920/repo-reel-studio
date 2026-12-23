import { I18nKey } from "#/i18n/declaration";
import type { OpenHandsEvent } from "#/types/agent-server/core";
import {
  isAgentErrorEvent,
  isDisplayableErrorEvent,
  isUserMessageEvent,
} from "#/types/agent-server/type-guards";

/** How the agent server words it when it comes back; keep in sync with it. */
const RESTART_PREFIX = "A restart occurred while this tool was in progress.";

/**
 * Why a run that ended with status "error" stopped, when nothing in the chat
 * says so: after a restart of the server only the status changes. Null when
 * the run reported its own error, which has its own banner.
 */
export function interruptedRunMessage(
  events: readonly OpenHandsEvent[],
): I18nKey | null {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i];
    if (isDisplayableErrorEvent(event)) return null;
    if (isAgentErrorEvent(event) && event.error.startsWith(RESTART_PREFIX)) {
      return I18nKey.CHAT_INTERFACE$RUN_STOPPED_BY_RESTART;
    }
    if (isUserMessageEvent(event)) break;
  }
  return I18nKey.CHAT_INTERFACE$RUN_STOPPED;
}
