/**
 * Translations for the interface manifest's English copy.
 *
 * `@openhands/extensions` publishes the automation pages' captions in English
 * only. This maps each caption it ships today to one of the host's translation
 * keys. A caption that is not listed (upstream changed its wording, or another
 * manifest is installed) is rendered as published.
 */

import { I18nKey } from "#/i18n/declaration";
import type { DashboardSpec } from "./automation-interface";
import { interpolateValues } from "./manifest-template";

type Translate = (
  key: I18nKey,
  options?: Record<string, string | number>,
) => string;

const KEY_BY_MANIFEST_COPY: ReadonlyMap<string, I18nKey> = new Map([
  // Navigation and page identity
  ["Automate", I18nKey.SIDEBAR$AUTOMATIONS],
  ["Automations", I18nKey.AUTOMATIONS$TITLE],
  [
    "Review scheduled and webhook automations.",
    I18nKey.COMMAND_MENU$AUTOMATIONS_DESCRIPTION,
  ],
  [
    "automate cron schedule webhook jobs",
    I18nKey.COMMAND_MENU$AUTOMATIONS_KEYWORDS,
  ],
  ["Dashboard", I18nKey.AUTOMATIONS$DASHBOARD$TITLE],
  [
    "Health, activity, and run performance across your automations.",
    I18nKey.AUTOMATIONS$DASHBOARD$SUBTITLE,
  ],
  ["Templates", I18nKey.AUTOMATIONS$TEMPLATES$TITLE],
  [
    "Browse proven automations and beta ideas, then launch one into a conversation to tailor it to your work.",
    I18nKey.AUTOMATIONS$TEMPLATES$DESCRIPTION,
  ],
  ["Back to Automations", I18nKey.AUTOMATIONS$DETAIL$BACK_TO_LIST],
  ["Edit automation", I18nKey.AUTOMATIONS$EDIT_TITLE],
  // Overview tiles
  ["Automation overview", I18nKey.AUTOMATIONS$DASHBOARD$OVERVIEW_LABEL],
  ["{{active}} active", I18nKey.AUTOMATIONS$DASHBOARD$ACTIVE_COUNT],
  ["Needs attention", I18nKey.AUTOMATIONS$DASHBOARD$NEEDS_ATTENTION],
  ["Latest run failed", I18nKey.AUTOMATIONS$DASHBOARD$LATEST_RUN_FAILED],
  ["No latest-run failures", I18nKey.AUTOMATIONS$DASHBOARD$NO_LATEST_FAILURES],
  ["Total runs", I18nKey.AUTOMATIONS$DASHBOARD$TOTAL_RUNS],
  ["Across loaded automations", I18nKey.AUTOMATIONS$DASHBOARD$ACROSS_LOADED],
  ["Average duration", I18nKey.AUTOMATIONS$DASHBOARD$AVERAGE_DURATION],
  ["Recent completed runs", I18nKey.AUTOMATIONS$DASHBOARD$RECENT_COMPLETED],
  // Filters and sort
  ["Filter by status", I18nKey.AUTOMATIONS$DASHBOARD$FILTER_STATUS],
  ["All statuses", I18nKey.AUTOMATIONS$DASHBOARD$ALL_STATUSES],
  ["Active", I18nKey.AUTOMATIONS$ACTIVE],
  ["Disabled", I18nKey.AUTOMATIONS$DASHBOARD$DISABLED],
  ["Filter by trigger", I18nKey.AUTOMATIONS$DASHBOARD$FILTER_TRIGGER],
  ["All triggers", I18nKey.AUTOMATIONS$DASHBOARD$ALL_TRIGGERS],
  ["Scheduled", I18nKey.AUTOMATIONS$DASHBOARD$SCHEDULED],
  ["Event-driven", I18nKey.AUTOMATIONS$DASHBOARD$EVENT_DRIVEN],
  ["Sort automations", I18nKey.AUTOMATIONS$DASHBOARD$SORT_LABEL],
  ["Latest run", I18nKey.AUTOMATIONS$DASHBOARD$SORT_LATEST_RUN],
  ["Most runs", I18nKey.AUTOMATIONS$DASHBOARD$SORT_MOST_RUNS],
  ["Name", I18nKey.AUTOMATIONS$NAME],
  // Run insights
  ["Healthy", I18nKey.AUTOMATIONS$DASHBOARD$HEALTHY],
  ["Failing", I18nKey.AUTOMATIONS$DASHBOARD$FAILING],
  ["Running", I18nKey.AUTOMATIONS$DETAIL$RUNNING],
  ["Never run", I18nKey.AUTOMATIONS$DASHBOARD$NEVER_RUN],
  ["Checking", I18nKey.AUTOMATIONS$DASHBOARD$CHECKING],
  ["Last run", I18nKey.AUTOMATIONS$DETAIL$LAST_RUN],
  ["Never", I18nKey.AUTOMATIONS$DETAIL$TIME_NEVER],
  ["Just now", I18nKey.AUTOMATIONS$DETAIL$TIME_JUST_NOW],
  ["Runs", I18nKey.AUTOMATIONS$DASHBOARD$RUNS],
  ["Recent success", I18nKey.AUTOMATIONS$DASHBOARD$RECENT_SUCCESS],
  ["Avg. duration", I18nKey.AUTOMATIONS$DASHBOARD$AVG_DURATION],
  // Edit dialog attributes
  ["Prompt", I18nKey.AUTOMATIONS$PROMPT],
  ["Edits apply to future runs only.", I18nKey.AUTOMATIONS$EDIT_PROMPT_HINT],
  ["LLM profile", I18nKey.AUTOMATIONS$DETAIL$MODEL],
  ["Timeout (seconds)", I18nKey.AUTOMATIONS$TIMEOUT],
  [
    "Maximum time a single run may take. Leave empty for the default of 600 seconds (10 minutes); maximum 1800 seconds (30 minutes).",
    I18nKey.AUTOMATIONS$TIMEOUT_HINT,
  ],
  ["Frequency", I18nKey.AUTOMATIONS$FREQUENCY],
]);

/** The translation key for a manifest caption, or null when it is unknown. */
export function manifestCopyKey(text: string): I18nKey | null {
  return KEY_BY_MANIFEST_COPY.get(text) ?? null;
}

/**
 * A manifest caption in the user's language, with `{{name}}` placeholders
 * filled from `values`. Unknown captions are returned as published.
 */
export function translateManifestCopy(
  t: Translate,
  text: string,
  values: Record<string, string | number> = {},
): string {
  const key = manifestCopyKey(text);
  return key ? t(key, values) : interpolateValues(text, values);
}

/** A seam value: the manifest's caption, or the host's own when it has none. */
export function interfaceText(
  t: Translate,
  text: string | null,
  fallbackKey: I18nKey,
): string {
  return text === null ? t(fallbackKey) : translateManifestCopy(t, text);
}

/**
 * A caption only when the host cannot translate it, for surfaces that already
 * carry their own translation keys.
 */
export function unlistedManifestCopy(text: string | null): string | undefined {
  return text !== null && !manifestCopyKey(text) ? text : undefined;
}

/**
 * The dashboard spec with every caption translated, except the overview tiles'
 * details: those carry placeholders, so the page translates them with values.
 */
export function translateDashboardSpec(
  spec: DashboardSpec,
  t: Translate,
): DashboardSpec {
  const tr = (text: string) => translateManifestCopy(t, text);
  const { health, lastRun, stats } = spec.insights;
  return {
    overview: {
      label: tr(spec.overview.label),
      tiles: spec.overview.tiles.map((tile) => ({
        ...tile,
        label: tr(tile.label),
      })),
    },
    filters: spec.filters.map((filter) => ({
      ...filter,
      label: tr(filter.label),
      options: filter.options.map((option) => ({
        ...option,
        label: tr(option.label),
      })),
    })) as DashboardSpec["filters"],
    sort: {
      ...spec.sort,
      label: tr(spec.sort.label),
      options: spec.sort.options.map((option) => ({
        ...option,
        label: tr(option.label),
      })),
    },
    insights: {
      health: {
        healthy: tr(health.healthy),
        failing: tr(health.failing),
        running: tr(health.running),
        disabled: tr(health.disabled),
        neverRun: tr(health.neverRun),
        checking: tr(health.checking),
      },
      lastRun: {
        label: tr(lastRun.label),
        never: tr(lastRun.never),
        justNow: tr(lastRun.justNow),
      },
      stats: {
        runs: tr(stats.runs),
        recentSuccess: tr(stats.recentSuccess),
        averageDuration: tr(stats.averageDuration),
      },
    },
  };
}
