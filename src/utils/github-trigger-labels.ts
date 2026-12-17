import { I18nKey } from "#/i18n/declaration";
import type { AutomationTrigger } from "#/types/automation";
import { formatEventOn } from "#/utils/automation-schedule";
import { isCustomWebhookSource } from "#/utils/automation-webhook";
import {
  parseGitHubEventTrigger,
  type GitHubTriggerEvent,
} from "#/utils/automation-event-trigger";

export const GITHUB_EVENT_LABELS: Record<GitHubTriggerEvent, I18nKey> = {
  issue_opened: I18nKey.AUTOMATIONS$GITHUB_EVENT_ISSUE_OPENED,
  issue_comment: I18nKey.AUTOMATIONS$GITHUB_EVENT_ISSUE_COMMENT,
  pr_opened: I18nKey.AUTOMATIONS$GITHUB_EVENT_PR_OPENED,
  push: I18nKey.AUTOMATIONS$GITHUB_EVENT_PUSH,
  ci_failed: I18nKey.AUTOMATIONS$GITHUB_EVENT_CI_FAILED,
};

/** What the one optional condition means for each event. */
export const GITHUB_MATCH_LABELS: Record<GitHubTriggerEvent, I18nKey> = {
  issue_opened: I18nKey.AUTOMATIONS$GITHUB_MATCH_TITLE,
  issue_comment: I18nKey.AUTOMATIONS$GITHUB_MATCH_COMMENT,
  pr_opened: I18nKey.AUTOMATIONS$GITHUB_MATCH_BRANCH_PREFIX,
  push: I18nKey.AUTOMATIONS$GITHUB_MATCH_BRANCH,
  ci_failed: I18nKey.AUTOMATIONS$GITHUB_MATCH_BRANCH_PREFIX,
};

/**
 * A GitHub trigger in the words of the create form, or null for one that was
 * written by hand and that the form could not have made.
 */
export function describeGitHubTrigger(
  trigger: AutomationTrigger,
): { eventKey: I18nKey; matchKey: I18nKey; match: string } | null {
  const parsed = parseGitHubEventTrigger(trigger);
  if (!parsed) return null;
  return {
    eventKey: GITHUB_EVENT_LABELS[parsed.event],
    matchKey: GITHUB_MATCH_LABELS[parsed.event],
    match: parsed.match,
  };
}

/**
 * An event trigger in a few words, for lists. A webhook's source is a
 * generated id and "*" means every call, so neither says anything to a reader;
 * an event filter they typed does.
 */
export function describeEventTrigger(
  trigger: AutomationTrigger,
  t: (key: I18nKey) => string,
): string {
  const github = describeGitHubTrigger(trigger);
  if (github) return t(github.eventKey);
  const event = trigger.on ? formatEventOn(trigger.on) : "";
  if (!isCustomWebhookSource(trigger.source)) return event;
  const webhook = t(I18nKey.AUTOMATIONS$DETAIL$TRIGGER_WEBHOOK);
  return event && event !== "*" ? `${webhook}: ${event}` : webhook;
}
