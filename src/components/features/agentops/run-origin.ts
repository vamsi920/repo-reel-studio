import { I18nKey } from "#/i18n/declaration";

/** Query parameter a run link carries so the run page knows where it came from. */
export const RUN_ORIGIN_PARAM = "from";

/** Tabs that open a run and expect its back link to return to them. */
export type RunOrigin = "history";

const LIVE_RUNS_PATH = "/agentops/live";
const HISTORY_PATH = "/agentops/history";

export function runDetailPath(runId: string, origin?: RunOrigin): string {
  const path = `/agentops/runs/${runId}`;
  return origin ? `${path}?${RUN_ORIGIN_PARAM}=${origin}` : path;
}

/**
 * Where the run page's back link goes. A run opened from History goes back
 * to History; anything else (Live Runs, approvals, a pasted link) goes to
 * Live Runs.
 */
export function runBackTarget(origin: string | null): {
  path: string;
  labelKey: I18nKey;
} {
  if (origin === "history") {
    return { path: HISTORY_PATH, labelKey: I18nKey.AGENTOPS$RUN_BACK_HISTORY };
  }
  return { path: LIVE_RUNS_PATH, labelKey: I18nKey.AGENTOPS$RUN_BACK };
}
