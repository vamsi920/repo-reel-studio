import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { I18nKey } from "#/i18n/declaration";
import type { Automation } from "#/types/automation";
import { KebabMenu } from "./kebab-menu";
import { useHasPermission } from "#/hooks/use-has-permission";
import { useNavigation } from "#/context/navigation-context";
import PlayIcon from "#/icons/play.svg?react";
import ClockIcon from "#/icons/clock.svg?react";
import { Zap } from "lucide-react";
import { StyledTooltip } from "#/components/shared/buttons/styled-tooltip";
import { SkillCardPillRow } from "#/components/features/skills/skill-card-pill-row";
import { cn } from "#/utils/utils";
import { automationIconActionButtonClassName } from "./automation-action-button-classes";
import { buildAutomationMetadataPills } from "./build-automation-pills";
import { buildAutomationMenuItems } from "./build-automation-menu-items";
import {
  automationListRowClassName,
  automationListCellClassName,
} from "./automation-view-mode";
import { AutomationHealthBadge } from "./automation-health-badge";
import { UnsupportedTriggerBadge } from "./unsupported-trigger-badge";
import {
  averageDurationDisplay,
  lastRunText,
  runCountDisplay,
} from "./automation-run-insights";
import { deriveAutomationHealth } from "#/manifests/automation-insights";
import type { AutomationInsightsProps } from "./automation-card";
import { describeSchedule } from "#/utils/automation-schedule";
import { isUnsupportedEventTrigger } from "#/utils/automation-trigger";
import { useSupportedEventSources } from "#/hooks/query/use-supported-event-sources";

interface AutomationListRowProps {
  automation: Automation;
  onToggle: (id: string, enabled: boolean) => void;
  isTogglePending?: boolean;
  onRunNow: (id: string) => void;
  isRunPending?: boolean;
  onDelete: (id: string) => void;
  onExport: (automation: Automation) => void;
  onEdit?: (id: string) => void;
  insights?: AutomationInsightsProps;
}

export function AutomationListRow({
  automation,
  onToggle,
  isTogglePending = false,
  onRunNow,
  isRunPending = false,
  onDelete,
  onExport,
  onEdit,
  insights,
}: AutomationListRowProps) {
  const supportedSources = useSupportedEventSources();
  const { navigate } = useNavigation();
  const { t, i18n } = useTranslation("openhands");
  const canManage = useHasPermission("manage_automations");

  const scheduleLabel =
    describeSchedule(automation, i18n?.language, t) || automation.trigger.type;
  const pills = useMemo(
    () => buildAutomationMetadataPills(automation, scheduleLabel, t),
    [automation, scheduleLabel, t],
  );

  const handleView = () => {
    navigate?.(`/automations/${automation.id}`);
  };

  const menuItems = buildAutomationMenuItems({
    automation,
    t,
    canManage,
    onRunNow,
    isRunPending,
    onView: handleView,
    onExport,
    onEdit,
    onToggle,
    isTogglePending,
    onDelete,
  });

  const handleRowClick = () => {
    handleView();
  };

  return (
    <tr
      data-testid={`automation-list-row-${automation.id}`}
      onClick={handleRowClick}
      onKeyDown={(event) => {
        // Only treat Enter as "activate the row" when it lands on the row
        // itself -- otherwise Enter on a focused Run Now button or kebab
        // trigger bubbles up here too, firing that control's own action
        // *and* navigating away from underneath it.
        if (event.key === "Enter" && event.target === event.currentTarget) {
          handleRowClick();
        }
      }}
      tabIndex={0}
      className={cn(automationListRowClassName, "cursor-pointer")}
    >
      <td className={automationListCellClassName}>
        <div className="flex min-w-0 items-center gap-1.5">
          {automation.trigger.type === "event" ? (
            <Zap className="size-4 shrink-0 text-muted" aria-hidden="true" />
          ) : (
            <ClockIcon className="size-4 shrink-0 text-muted" />
          )}
          <span
            className="max-w-[40%] shrink-0 truncate text-sm font-medium text-white"
            title={automation.name}
          >
            {automation.name}
          </span>
          {isUnsupportedEventTrigger(automation.trigger, supportedSources) && (
            <UnsupportedTriggerBadge className="shrink-0" />
          )}
          {pills.length > 0 ? (
            <div className="min-w-0 flex-1">
              <SkillCardPillRow
                pills={pills}
                testId={`automation-pills-${automation.id}`}
              />
            </div>
          ) : null}
        </div>
      </td>

      {insights ? (
        <>
          <td
            data-testid={`automation-health-${automation.id}`}
            className={cn(
              "hidden w-[110px] @min-[36rem]:table-cell",
              automationListCellClassName,
            )}
          >
            <AutomationHealthBadge
              health={deriveAutomationHealth(automation, insights.state)}
              labels={insights.spec.health}
            />
          </td>
          <td
            data-testid={`automation-last-run-${automation.id}`}
            className={cn(
              "hidden w-[84px] whitespace-nowrap text-xs text-muted @min-[44rem]:table-cell",
              automationListCellClassName,
            )}
          >
            {lastRunText(
              insights.state?.summary?.latestRun?.started_at,
              automation.last_triggered_at,
              insights.spec.lastRun,
              t(I18nKey.CONVERSATION$AGO),
            )}
          </td>
          <td
            data-testid={`automation-run-stats-${automation.id}`}
            title={`${insights.spec.stats.runs} · ${insights.spec.stats.averageDuration}`}
            className={cn(
              "hidden w-[140px] whitespace-nowrap text-right text-xs text-muted @min-[56rem]:table-cell",
              automationListCellClassName,
            )}
          >
            {`${runCountDisplay(insights.state)} · ${averageDurationDisplay(insights.state)}`}
          </td>
        </>
      ) : null}

      <td
        className={cn(
          insights ? "w-[90px]" : "w-0",
          "whitespace-nowrap",
          automationListCellClassName,
        )}
      >
        <div className="flex items-center justify-end gap-0.5">
          {canManage ? (
            <StyledTooltip
              content={t(I18nKey.AUTOMATIONS$RUN_NOW)}
              placement="top"
            >
              <button
                type="button"
                data-testid={`automation-run-now-${automation.id}`}
                aria-label={t(I18nKey.AUTOMATIONS$RUN_NOW)}
                aria-busy={isRunPending}
                disabled={isRunPending || !automation.enabled}
                onClick={(event) => {
                  event.stopPropagation();
                  onRunNow(automation.id);
                }}
                className={automationIconActionButtonClassName}
              >
                <PlayIcon className="size-4 shrink-0" aria-hidden />
              </button>
            </StyledTooltip>
          ) : null}
          <KebabMenu items={menuItems} />
        </div>
      </td>
    </tr>
  );
}
