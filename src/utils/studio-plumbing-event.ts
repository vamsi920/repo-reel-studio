import { isMessageEvent } from "#/types/agent-server/type-guards";
import type { OpenHandsEvent } from "#/types/agent-server/core";
import { parseMessageFromEvent } from "#/components/conversation-events/chat/event-content-helpers/parse-message-from-event";
import { isBotReceiptEvent } from "./bot-receipt";
import { isModernizationReceiptEvent } from "./modernization-receipt";
import { isOnboardingReceiptEvent } from "./onboarding-receipt";
import { isSynthReceiptEvent } from "./synth-receipt";
import { isTestReceiptEvent } from "./test-receipt";

/** How the runtime's reminder to the model starts. */
const RUNTIME_NUDGE_PREFIX = "Your last response did not include";

/**
 * Machine messages that a regular chat must not show as if someone wrote
 * them: the runtime's reminder to the model, and any studio's receipts (a
 * studio's chat can be opened from the sidebar, outside its studio). Other
 * runtime messages, such as a hook's feedback, stay visible.
 */
export function isStudioPlumbingEvent(event: OpenHandsEvent): boolean {
  if (!isMessageEvent(event)) return false;
  if (event.source === "environment") {
    return parseMessageFromEvent(event)
      .trimStart()
      .startsWith(RUNTIME_NUDGE_PREFIX);
  }
  return (
    isBotReceiptEvent(event) ||
    isModernizationReceiptEvent(event) ||
    isOnboardingReceiptEvent(event) ||
    isSynthReceiptEvent(event) ||
    isTestReceiptEvent(event)
  );
}
