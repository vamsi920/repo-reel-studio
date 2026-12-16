import React from "react";
import { useTranslation } from "react-i18next";

import { I18nKey } from "#/i18n/declaration";
import type {
  WorkspaceActivityEvent,
  WorkspaceActivityMessageId,
} from "#/lib/workspace-memory";
import { formatRelativeTime } from "#/utils/format-relative-time";
import { formatCompactTokenCount } from "#/utils/format-token-count";

import { shortWorkspaceId } from "./usage-workspace-select";
import type { UsageData } from "./use-usage-data";
import { formatCount, formatPercent, formatUsd, UNKNOWN } from "./usage-format";
import {
  UsageEmptyState,
  UsageSection,
  UsageStat,
  UsageStatGrid,
} from "./usage-stat";

const ACTIVITY_MESSAGE_KEYS: Record<WorkspaceActivityMessageId, I18nKey> = {
  superseded: I18nKey.USAGE$ACTIVITY_SUPERSEDED,
  conflicted: I18nKey.USAGE$ACTIVITY_CONFLICTED,
  "cache-refreshed": I18nKey.USAGE$ACTIVITY_CACHE_REFRESHED,
  "facts-added": I18nKey.USAGE$ACTIVITY_FACTS_ADDED,
  "brain-heard-again": I18nKey.USAGE$ACTIVITY_HEARD_AGAIN,
  "brain-waiting-review": I18nKey.USAGE$ACTIVITY_WAITING_REVIEW,
  "brain-learned": I18nKey.USAGE$ACTIVITY_LEARNED,
  "brain-approved": I18nKey.USAGE$ACTIVITY_APPROVED,
  "brain-dismissed": I18nKey.USAGE$ACTIVITY_DISMISSED,
  "brain-forgotten": I18nKey.USAGE$ACTIVITY_FORGOTTEN,
  "brain-consolidated": I18nKey.USAGE$ACTIVITY_CONSOLIDATED,
};

/** Shown wherever a cost column is blank because a model has no known price. */
function UnpricedNote({ show }: { show: boolean }) {
  const { t } = useTranslation("openhands");
  if (!show) return null;
  return (
    <p className="text-xs text-[var(--text-secondary)]">
      {t(I18nKey.USAGE$UNPRICED_NOTE)}
    </p>
  );
}

export function UsageOverviewTab({ data }: { data: UsageData }) {
  const { t } = useTranslation("openhands");
  const { thisMonth, health } = data;
  if (thisMonth.samples === 0)
    return <UsageEmptyState message={t(I18nKey.USAGE$NO_DATA)} />;

  return (
    <div className="flex flex-col gap-6">
      <UsageSection
        title={t(I18nKey.USAGE$THIS_MONTH_TITLE)}
        description={t(I18nKey.USAGE$THIS_MONTH_DESCRIPTION)}
      >
        <UsageStatGrid>
          <UsageStat
            label={t(I18nKey.USAGE$TOKENS_USED_LABEL)}
            value={formatCompactTokenCount(thisMonth.tokensUsed)}
            hint={t(I18nKey.USAGE$TOKENS_USED_HINT)}
          />
          <UsageStat
            label={t(I18nKey.USAGE$TOKENS_AVOIDED_LABEL)}
            value={formatCompactTokenCount(thisMonth.tokensAvoided)}
            hint={t(I18nKey.USAGE$TOKENS_AVOIDED_HINT)}
          />
          <UsageStat
            label={t(I18nKey.USAGE$ESTIMATED_COST_LABEL)}
            value={formatUsd(thisMonth.costWithOptimization)}
          />
          <UsageStat
            label={t(I18nKey.USAGE$ESTIMATED_COST_AVOIDED_LABEL)}
            value={formatUsd(thisMonth.estimatedCostAvoided)}
          />
        </UsageStatGrid>
        <UnpricedNote show={thisMonth.hasUnpricedSamples} />
      </UsageSection>

      <UsageSection title={t(I18nKey.USAGE$MEMORY_AT_A_GLANCE_TITLE)}>
        <UsageStatGrid>
          <UsageStat
            label={t(I18nKey.USAGE$WORKSPACE_MEMORIES_LABEL)}
            value={formatCount(health.total)}
          />
          <UsageStat
            label={t(I18nKey.USAGE$CONFLICTS_LABEL)}
            value={formatCount(health.conflicted)}
          />
          <UsageStat
            label={t(I18nKey.USAGE$CACHE_HIT_RATE_LABEL)}
            value={formatPercent(thisMonth.cacheHitRate)}
          />
          <UsageStat
            label={t(I18nKey.USAGE$RETRIEVALS_LABEL)}
            value={formatCount(thisMonth.retrievalCount)}
          />
        </UsageStatGrid>
      </UsageSection>
    </div>
  );
}

export function UsageTokensTab({ data }: { data: UsageData }) {
  const { t } = useTranslation("openhands");
  const { allTime, thisMonth } = data;
  if (allTime.samples === 0)
    return <UsageEmptyState message={t(I18nKey.USAGE$NO_DATA)} />;

  return (
    <div className="flex flex-col gap-6">
      <UsageSection
        title={t(I18nKey.USAGE$CONTEXT_TOKENS_TITLE)}
        description={t(I18nKey.USAGE$CONTEXT_TOKENS_DESCRIPTION)}
      >
        <UsageStatGrid>
          <UsageStat
            label={t(I18nKey.USAGE$SENT_THIS_MONTH_LABEL)}
            value={formatCompactTokenCount(thisMonth.tokensUsed)}
          />
          <UsageStat
            label={t(I18nKey.USAGE$SENT_ALL_TIME_LABEL)}
            value={formatCompactTokenCount(allTime.tokensUsed)}
          />
          <UsageStat
            label={t(I18nKey.USAGE$AVOIDED_ALL_TIME_LABEL)}
            value={formatCompactTokenCount(allTime.tokensAvoided)}
          />
          <UsageStat
            label={t(I18nKey.USAGE$REUSED_FROM_CACHE_LABEL)}
            value={formatCompactTokenCount(allTime.cachedTokensReused)}
            hint={t(I18nKey.USAGE$REUSED_FROM_CACHE_HINT)}
          />
        </UsageStatGrid>
      </UsageSection>
    </div>
  );
}

export function UsageCostsTab({ data }: { data: UsageData }) {
  const { t } = useTranslation("openhands");
  const { allTime, thisMonth } = data;
  if (allTime.samples === 0)
    return <UsageEmptyState message={t(I18nKey.USAGE$NO_DATA)} />;

  const rows: Array<{ label: string; summary: typeof allTime }> = [
    { label: t(I18nKey.USAGE$THIS_MONTH_TITLE), summary: thisMonth },
    { label: t(I18nKey.USAGE$ALL_TIME_ROW), summary: allTime },
  ];

  return (
    <UsageSection
      title={t(I18nKey.USAGE$ESTIMATED_COST_LABEL)}
      description={t(I18nKey.USAGE$ESTIMATED_COST_DESCRIPTION)}
    >
      <div className="overflow-x-auto">
        <table className="w-full min-w-[32rem] text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-[var(--text-secondary)]">
              <th className="py-2 pr-4 font-medium">
                {t(I18nKey.USAGE$PERIOD_COLUMN)}
              </th>
              <th className="py-2 pr-4 font-medium">
                {t(I18nKey.USAGE$WITH_OPTIMIZATION_COLUMN)}
              </th>
              <th className="py-2 pr-4 font-medium">
                {t(I18nKey.USAGE$WITHOUT_OPTIMIZATION_COLUMN)}
              </th>
              <th className="py-2 font-medium">
                {t(I18nKey.USAGE$AVOIDED_COLUMN)}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ label, summary }) => (
              <tr key={label} className="border-t border-[var(--border-color)]">
                <td className="py-2 pr-4">{label}</td>
                <td className="py-2 pr-4 tabular-nums">
                  {formatUsd(summary.costWithOptimization)}
                </td>
                <td className="py-2 pr-4 tabular-nums">
                  {formatUsd(summary.costWithoutOptimization)}
                </td>
                <td className="py-2 tabular-nums">
                  {formatUsd(summary.estimatedCostAvoided)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <UnpricedNote show={allTime.hasUnpricedSamples} />
    </UsageSection>
  );
}

export function UsageSavingsTab({ data }: { data: UsageData }) {
  const { t } = useTranslation("openhands");
  const { allTime } = data;
  if (allTime.samples === 0)
    return <UsageEmptyState message={t(I18nKey.USAGE$NO_DATA)} />;

  return (
    <div className="flex flex-col gap-6">
      <UsageSection
        title={t(I18nKey.USAGE$SAVINGS_SOURCE_TITLE)}
        description={t(I18nKey.USAGE$SAVINGS_SOURCE_DESCRIPTION)}
      >
        <UsageStatGrid>
          <UsageStat
            label={t(I18nKey.USAGE$AVERAGE_COMPRESSION_LABEL)}
            value={formatPercent(allTime.averageCompressionRatio, 1)}
            hint={t(I18nKey.USAGE$AVERAGE_COMPRESSION_HINT)}
          />
          <UsageStat
            label={t(I18nKey.USAGE$CACHE_HIT_RATE_LABEL)}
            value={formatPercent(allTime.cacheHitRate)}
          />
          <UsageStat
            label={t(I18nKey.USAGE$TOKENS_AVOIDED_LABEL)}
            value={formatCompactTokenCount(allTime.tokensAvoided)}
          />
          <UsageStat
            label={t(I18nKey.USAGE$COST_AVOIDED_LABEL)}
            value={formatUsd(allTime.estimatedCostAvoided)}
          />
        </UsageStatGrid>
        <UnpricedNote show={allTime.hasUnpricedSamples} />
      </UsageSection>
    </div>
  );
}

export function MemoryHealthTab({
  data,
  workspaceLabels = {},
}: {
  data: UsageData;
  /** Display names for the `byWorkspace` breakdown, keyed by workspace id. */
  workspaceLabels?: Record<string, string>;
}) {
  const { t, i18n } = useTranslation("openhands");
  const { health, workspaceId } = data;
  const isAllWorkspaces = workspaceId === null;

  if (!isAllWorkspaces && health.total === 0) {
    return <UsageEmptyState message={t(I18nKey.USAGE$NO_WORKSPACE_MEMORY)} />;
  }

  return (
    <div className="flex flex-col gap-6">
      <UsageSection title={t(I18nKey.USAGE$MEMORY_HEALTH_TITLE)}>
        <UsageStatGrid>
          <UsageStat
            label={t(I18nKey.USAGE$WORKSPACE_MEMORIES_LABEL)}
            value={formatCount(health.total)}
          />
          <UsageStat
            label={t(I18nKey.USAGE$VALIDATED_LABEL)}
            value={formatCount(health.validated)}
            hint={t(I18nKey.USAGE$VALIDATED_HINT)}
          />
          <UsageStat
            label={t(I18nKey.USAGE$CONFLICTS_LABEL)}
            value={formatCount(health.conflicted)}
          />
          <UsageStat
            label={t(I18nKey.USAGE$STALE_REPOSITORY_MEMORIES_LABEL)}
            value={formatCount(health.staleRepositoryMemories)}
            hint={t(I18nKey.USAGE$STALE_REPOSITORY_MEMORIES_HINT)}
          />
        </UsageStatGrid>
      </UsageSection>

      <UsageSection
        title={t(I18nKey.USAGE$DURABLE_COPY_TITLE)}
        description={t(I18nKey.USAGE$DURABLE_COPY_DESCRIPTION)}
      >
        <UsageStatGrid>
          <UsageStat
            label={t(I18nKey.USAGE$WAITING_TO_BE_WRITTEN_LABEL)}
            value={formatCount(health.pendingMirror)}
          />
          {isAllWorkspaces ? null : (
            <UsageStat
              label={t(I18nKey.USAGE$LAST_WRITE_LABEL)}
              value={
                health.lastMirror
                  ? formatRelativeTime(health.lastMirror.at, i18n.language, t)
                  : UNKNOWN
              }
              hint={
                health.lastMirror?.error
                  ? t(I18nKey.USAGE$LAST_WRITE_FAILED, {
                      error: health.lastMirror.error,
                    })
                  : health.lastMirror
                    ? t(I18nKey.USAGE$LAST_WRITE_RECORDS, {
                        count: health.lastMirror.flushed,
                      })
                    : t(I18nKey.USAGE$NO_WRITE_YET)
              }
            />
          )}
        </UsageStatGrid>
      </UsageSection>

      {isAllWorkspaces && health.byWorkspace.length > 0 ? (
        <UsageSection
          title={t(I18nKey.USAGE$BY_WORKSPACE_TITLE)}
          description={t(I18nKey.USAGE$BY_WORKSPACE_DESCRIPTION)}
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[32rem] text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-[var(--text-secondary)]">
                  <th className="py-2 pr-4 font-medium">
                    {t(I18nKey.USAGE$WORKSPACE_COLUMN)}
                  </th>
                  <th className="py-2 pr-4 font-medium">
                    {t(I18nKey.USAGE$MEMORIES_COLUMN)}
                  </th>
                  <th className="py-2 pr-4 font-medium">
                    {t(I18nKey.USAGE$CONFLICTS_LABEL)}
                  </th>
                  <th className="py-2 font-medium">
                    {t(I18nKey.USAGE$PENDING_WRITE_COLUMN)}
                  </th>
                </tr>
              </thead>
              <tbody>
                {health.byWorkspace.map((row) => (
                  <tr
                    key={row.workspaceId}
                    className="border-t border-[var(--border-color)]"
                  >
                    <td className="py-2 pr-4">
                      {workspaceLabels[row.workspaceId] ??
                        t(I18nKey.USAGE$UNKNOWN_WORKSPACE, {
                          id: shortWorkspaceId(row.workspaceId),
                        })}
                    </td>
                    <td className="py-2 pr-4 tabular-nums">
                      {formatCount(row.total)}
                    </td>
                    <td className="py-2 pr-4 tabular-nums">
                      {formatCount(row.conflicted)}
                    </td>
                    <td className="py-2 tabular-nums">
                      {formatCount(row.pendingMirror)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </UsageSection>
      ) : null}

      {!isAllWorkspaces && health.conflicts.length > 0 ? (
        <UsageSection
          title={t(I18nKey.USAGE$CONFLICTING_RECORDS_TITLE)}
          description={t(I18nKey.USAGE$CONFLICTING_RECORDS_DESCRIPTION)}
        >
          <ul className="flex flex-col gap-3">
            {health.conflicts.map(({ record, peers }) => (
              <li
                key={record.id}
                className="ame-alert ame-alert-warning p-3 text-sm"
              >
                <div className="font-medium text-[var(--text-primary)]">
                  {record.subject}
                </div>
                <div className="mt-1 text-[var(--text-secondary)]">
                  {record.statement}
                </div>
                {peers.map((peer) => (
                  <div
                    key={peer.id}
                    className="mt-1 text-[var(--text-secondary)]"
                  >
                    {t(I18nKey.USAGE$VS_PREFIX)} {peer.statement}
                  </div>
                ))}
              </li>
            ))}
          </ul>
        </UsageSection>
      ) : null}
    </div>
  );
}

export function WorkspaceActivityFeed({
  events,
}: {
  events: Array<
    Pick<WorkspaceActivityEvent, "id" | "at" | "summary" | "message">
  >;
}) {
  const { t, i18n } = useTranslation("openhands");
  if (events.length === 0) {
    return <UsageEmptyState message={t(I18nKey.USAGE$NO_ACTIVITY)} />;
  }
  return (
    <ul className="flex flex-col gap-2 text-sm">
      {events.map((event) => (
        <li
          key={event.id}
          className="flex items-baseline justify-between gap-4 border-b border-[var(--border-color)] pb-2 last:border-0"
        >
          <span className="text-[var(--text-secondary)]">
            {event.message
              ? t(ACTIVITY_MESSAGE_KEYS[event.message.id], event.message.values)
              : event.summary}
          </span>
          <span className="shrink-0 text-xs text-[var(--text-secondary)]">
            {formatRelativeTime(event.at, i18n.language, t)}
          </span>
        </li>
      ))}
    </ul>
  );
}
