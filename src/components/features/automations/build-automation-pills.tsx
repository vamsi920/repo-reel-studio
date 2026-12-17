import FolderIcon from "#/icons/folder.svg?react";
import ClockIcon from "#/icons/clock.svg?react";
import SparkleIcon from "#/icons/sparkle.svg?react";
import { Zap } from "lucide-react";
import type { SkillCardPill } from "#/components/features/skills/skill-card-pill-row";
import type { Automation } from "#/types/automation";
import { cn } from "#/utils/utils";
import { extensionModuleCardPillClassName } from "#/utils/extension-module-card-classes";
import { I18nKey } from "#/i18n/declaration";
import { formatEventOn } from "#/utils/automation-schedule";
import { describeGitHubTrigger } from "#/utils/github-trigger-labels";
import { isCustomWebhookSource } from "#/utils/automation-webhook";

type Translate = (key: I18nKey) => string;

/**
 * A webhook's source is a generated id and "*" means every call, so neither
 * says anything to a reader; an event filter they typed does.
 */
function eventTriggerLabel(
  trigger: Automation["trigger"],
  t: Translate,
): string {
  const github = describeGitHubTrigger(trigger);
  if (github) return t(github.eventKey);
  const event = trigger.on ? formatEventOn(trigger.on) : "";
  if (isCustomWebhookSource(trigger.source)) {
    const webhook = t(I18nKey.AUTOMATIONS$DETAIL$TRIGGER_WEBHOOK);
    return event && event !== "*" ? `${webhook}: ${event}` : webhook;
  }
  return [event, trigger.source ? `(${trigger.source})` : ""]
    .filter(Boolean)
    .join(" ");
}

export function buildAutomationMetadataPills(
  automation: Automation,
  scheduleLabel: string,
  t: Translate,
): SkillCardPill[] {
  const pills: SkillCardPill[] = [];

  if (automation.repository) {
    pills.push({
      id: "repository",
      node: (
        <span className={cn(extensionModuleCardPillClassName, "gap-1")}>
          <FolderIcon className="size-3 shrink-0" />
          {automation.repository}
        </span>
      ),
    });
  }

  if (automation.trigger.type === "event") {
    pills.push({
      id: "event-trigger",
      node: (
        <span className={cn(extensionModuleCardPillClassName, "gap-1")}>
          <Zap className="size-3 shrink-0" aria-hidden="true" />
          {eventTriggerLabel(automation.trigger, t)}
        </span>
      ),
    });
  } else {
    pills.push({
      id: "schedule",
      node: (
        <span className={cn(extensionModuleCardPillClassName, "gap-1")}>
          <ClockIcon className="size-3 shrink-0" />
          {scheduleLabel}
        </span>
      ),
    });
  }

  if (automation.model) {
    pills.push({
      id: "model",
      node: (
        <span className={cn(extensionModuleCardPillClassName, "gap-1")}>
          <SparkleIcon className="size-3 shrink-0" />
          {automation.model}
        </span>
      ),
    });
  }

  return pills;
}
