import type { OpenHandsEvent } from "#/types/agent-server/core";
import {
  isActionEvent,
  isMessageEvent,
} from "#/types/agent-server/type-guards";
import { parseMessageFromEvent } from "#/components/conversation-events/chat/event-content-helpers/parse-message-from-event";

/**
 * Did the agent stop on purpose? The studios (Neo ME, Synth, Test) nudge an
 * agent that goes idle mid-plan, because some models end a turn with "Now
 * I'll start the characterization tests" and nothing else. An agent that
 * explicitly hands the turn to the user ("Tell me when to continue") must
 * not be nudged: that overrides the user and spends their money.
 */

/** "Say go", "reply with 'continue'": the words the agent waits for. */
const GO_WORDS =
  "(?:go|yes|ok(?:ay)?|continue|proceed|start|resume|when|the word|approved?)";
const CLAUSE_START =
  "(?:^|[,;:(–—-]\\s*|\\b(?:please|just|and|then|or|so|simply)\\s+)";

const HANDOFF_PATTERNS: RegExp[] = [
  new RegExp(
    `${CLAUSE_START}(?:tell|ping|message|notify)\\s+me\\b(?!\\s+(?:about|more)\\b)`,
    "i",
  ),
  /\blet me know\b/i,
  /\b(?:wait(?:ing)?|hold(?:ing)?|paus(?:e|ed|ing)|stand(?:ing)? by|stop(?:ped|ping)?)\b[^.!?]{0,30}\b(?:for|until|till)\s+(?:you|your|the user)\b/i,
  /\bawaiting\s+(?:you|your|the user)\b/i,
  /\b(?:i['’]ll|i will|i['’]m|i am)\s+(?:now\s+)?(?:wait(?:ing)?|hold(?:ing)?|paus(?:e|ing)|stop(?:ping)?|standing by)(?:\s+(?:here|now|there|off))?\s*[.!]*$/i,
  /\b(?:when(?:ever)?|once|until|after|as soon as)\s+you(?:['’]re|\s+are)?\s+(?:ready|done|happy|back|say|confirm|approve|agree|give|tell|answer|reply|respond|choose|pick|select|decide|review(?:ed)?|want me)\b/i,
  new RegExp(
    `${CLAUSE_START}(?:say|reply|respond|type|answer|write)\\s+(?:with\\s+)?["'“‘\`*]*${GO_WORDS}\\b`,
    "i",
  ),
  /\b(?:your (?:call|turn|move)|up to you|over to you)\b/i,
  /\bneed\s+your\s+(?:\w+\s+)?(?:go-ahead|approval|answer|input|decision|confirmation|choice)\b/i,
  /^please\s+(?:confirm|approve|choose|pick|select|answer|review|decide)\b/i,
];

/** "No need to wait for you": the opposite of a handoff. */
const NOT_WAITING =
  /\b(?:no need to|without|not|don['’]t|won['’]t)\s+(?:\w+\s+)?(?:wait|hold|paus|stop)/i;

/** A closing courtesy, not a condition for going on. */
const COURTESY =
  /\blet me know\s+if\s+(?:you\s+(?:have|need|want|['’]d like)|there(?:['’]s| is| are)|anything)\b/i;

/** The agent announces its own next action. */
const ANNOUNCEMENT =
  /^(?:(?:ok(?:ay)?|now|next|then|great|so)\b[,:]?\s+)*(?:i['’]ll|i will|i['’]m (?:going to|now|starting)|i am (?:going to|now)|let me(?! know)|starting|proceeding|moving on|continuing)\b/i;

function lastSentences(text: string): string[] {
  return text
    .replace(/```[\s\S]*?(?:```|$)/g, " ")
    .split(/\n+|(?<=[.!?])["'”’)*_]*\s+/)
    .map((s) => s.replace(/^[\s>#*_•-]+|[\s*_]+$/g, "").trim())
    .filter((s) => /\w/.test(s))
    .slice(-2);
}

const isHandoff = (sentence: string) =>
  !NOT_WAITING.test(sentence) &&
  HANDOFF_PATTERNS.some((pattern) => pattern.test(sentence));

/** True when the message ends by waiting for the user. */
export function handsTurnToUser(text: string | null | undefined): boolean {
  if (!text) return false;
  const sentences = lastSentences(text);
  const last = sentences[sentences.length - 1];
  if (!last) return false;
  if (/\?["'”’)\]]*$/.test(last)) return true;
  const previous = sentences.length > 1 ? sentences[0] : "";
  if (COURTESY.test(last)) {
    return !ANNOUNCEMENT.test(previous) || isHandoff(previous);
  }
  if (isHandoff(last)) return true;
  // "Say go to start. The plan has nine steps." still waits; "Let me know
  // what you think. Now I'll write the tests." does not.
  return !ANNOUNCEMENT.test(last) && !COURTESY.test(previous)
    ? isHandoff(previous)
    : false;
}

/**
 * What the agent last said to the user, or null when it has acted since:
 * an old "tell me when" must not silence the nudge after later work that
 * ended without a word.
 */
export function agentClosingText(
  events: readonly OpenHandsEvent[],
): string | null {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i];
    if (isMessageEvent(event) && event.source === "agent")
      return parseMessageFromEvent(event);
    if (isActionEvent(event))
      return event.action.kind === "FinishAction" ? event.action.message : null;
  }
  return null;
}

/**
 * True when the agent worked after `sinceEventId` (the newest event when
 * the user answered a card) and then handed the turn back. A handoff with
 * no work in between was written before the agent read the answer.
 */
export function handedBackSince(
  events: readonly OpenHandsEvent[],
  sinceEventId: string | null,
): boolean {
  if (!handsTurnToUser(agentClosingText(events))) return false;
  const from = events.findIndex((event) => event.id === sinceEventId);
  return events
    .slice(from + 1)
    .some(
      (event) => isActionEvent(event) && event.action.kind !== "FinishAction",
    );
}
