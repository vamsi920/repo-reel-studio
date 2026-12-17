import FolderIcon from "#/icons/folder.svg?react";
import ClockIcon from "#/icons/clock.svg?react";
import SparkleIcon from "#/icons/sparkle.svg?react";
import { Zap } from "lucide-react";
import type { SkillCardPill } from "#/components/features/skills/skill-card-pill-row";
import type { Automation } from "#/types/automation";
import { cn } from "#/utils/utils";
import { extensionModuleCardPillClassName } from "#/utils/extension-module-card-classes";
import { I18nKey } from "#/i18n/declaration";
import {
  describeEventTrigger,
  describeGitHubTrigger,
} from "#/utils/github-trigger-labels";
import { isCustomWebhookSource } from "#/utils/automation-webhook";

type Translate = (key: I18nKey) => string;

function eventTriggerLabel(
  trigger: Automation["trigger"],
  t: Translate,
): string {
  const label = describeEventTrigger(trigger, t);
  const isNamed =
    describeGitHubTrigger(trigger) !== null ||
    isCustomWebhookSource(trigger.source);
  if (isNamed || !trigger.source) return label;
  return [label, `(${trigger.source})`].filter(Boolean).join(" ");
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
