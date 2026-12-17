import { I18nKey } from "#/i18n/declaration";

type Translate = (key: I18nKey, values?: Record<string, string>) => string;

/**
 * The collector writes its audit summaries in English and they stay on disk
 * as written (`scripts/agentops/map-events.mjs`, `collector.mjs`,
 * `run-control.mjs`). Known sentences are shown in the reader's language;
 * anything else, such as a runtime error, is shown as recorded.
 */
const AUDIT_SUMMARIES: [RegExp, I18nKey][] = [
  [/^Run started in (?<workspace>.+)$/s, I18nKey.AGENTOPS$AUDIT_RUN_STARTED],
  [/^User sent a follow-up message$/, I18nKey.AGENTOPS$AUDIT_FOLLOW_UP],
  [
    /^Run completed after (?<calls>\d+) tool calls?$/,
    I18nKey.AGENTOPS$AUDIT_RUN_COMPLETED,
  ],
  [/^Action rejected: (?<reason>.+)$/s, I18nKey.AGENTOPS$AUDIT_ACTION_REJECTED],
  [
    /^Tool call interrupted: (?<tool>.+)$/,
    I18nKey.AGENTOPS$AUDIT_TOOL_INTERRUPTED,
  ],
  [/^Run ended in an error state$/, I18nKey.AGENTOPS$AUDIT_RUN_ERROR],
  [/^Runtime halted the run: .*stuck/, I18nKey.AGENTOPS$AUDIT_RUN_STUCK],
  [/^Run paused$/, I18nKey.AGENTOPS$AUDIT_RUN_PAUSED],
  [/^Run resumed$/, I18nKey.AGENTOPS$AUDIT_RUN_RESUMED],
  [/^Agent is waiting for confirmation$/, I18nKey.AGENTOPS$AUDIT_WAITING],
  [
    /^Confirmation requested for (?<tool>.+)$/,
    I18nKey.AGENTOPS$AUDIT_CONFIRM_TOOL,
  ],
  [/^Confirmation requested$/, I18nKey.AGENTOPS$AUDIT_CONFIRM],
  [
    /^Run closed out: its conversation was deleted/,
    I18nKey.AGENTOPS$AUDIT_RUN_DELETED,
  ],
  [
    /^Run halted because a budget was exceeded$/,
    I18nKey.AGENTOPS$AUDIT_BUDGET_HALT,
  ],
  [/^Run paused from the Control Tower$/, I18nKey.AGENTOPS$AUDIT_USER_PAUSED],
  [/^Run resumed from the Control Tower$/, I18nKey.AGENTOPS$AUDIT_USER_RESUMED],
  [
    /^Run cancelled from the Control Tower$/,
    I18nKey.AGENTOPS$AUDIT_USER_CANCELLED,
  ],
  [
    /^Workspace\/agent policies updated$/,
    I18nKey.AGENTOPS$AUDIT_POLICY_UPDATED,
  ],
];

export function auditSummaryText(summary: string, t: Translate): string {
  for (const [pattern, key] of AUDIT_SUMMARIES) {
    const match = pattern.exec(summary);
    if (match) return t(key, { ...match.groups });
  }
  return summary;
}
