import { Link, useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { I18nKey } from "#/i18n/declaration";
import type { AgentOpsRun } from "#/api/agentops-service/agentops-service.types";
import {
  formatCostUsd,
  formatRunElapsed,
  runProgress,
  shortWorkspace,
} from "./agentops-formatting";
import { RunStatusBadge } from "./run-status-badge";
import { displayAgentName } from "./agent-name";
import { runDetailPath, type RunOrigin } from "./run-origin";

interface LiveRunsTableProps {
  runs: AgentOpsRun[];
  emptyMessage: string;
  /** Elapsed is derived from `Date.now()`, so callers re-render on a timer. */
  showElapsed?: boolean;
  /** The tab this table sits on, so a run's back link returns there. */
  origin?: RunOrigin;
}

export function LiveRunsTable({
  runs,
  emptyMessage,
  showElapsed = true,
  origin,
}: LiveRunsTableProps) {
  const navigate = useNavigate();
  const { t } = useTranslation("openhands");

  if (!runs.length) {
    return (
      <div className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border-color)] p-8 text-center text-sm text-[var(--text-secondary)]">
        {emptyMessage}
      </div>
    );
  }

  return (
    <div
      data-testid="agentops-runs-table"
      className="overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border-color)] bg-[var(--background-primary)]"
    >
      <table className="w-full min-w-[900px] border-collapse text-sm">
        <thead>
          <tr className="border-b border-[var(--border-color)] text-left text-xs uppercase tracking-wide text-[var(--text-tertiary)]">
            <th className="px-4 py-3 font-medium">
              {t(I18nKey.AGENTOPS$COL_AGENT)}
            </th>
            <th className="px-4 py-3 font-medium">
              {t(I18nKey.AGENTOPS$COL_TASK)}
            </th>
            <th className="px-4 py-3 font-medium">
              {t(I18nKey.AGENTOPS$COL_WORKSPACE)}
            </th>
            <th className="px-4 py-3 font-medium">
              {t(I18nKey.AGENTOPS$COL_STATUS)}
            </th>
            <th className="px-4 py-3 font-medium">
              {t(I18nKey.AGENTOPS$COL_PROGRESS)}
            </th>
            <th className="px-4 py-3 font-medium">
              {t(I18nKey.AGENTOPS$COL_MODEL)}
            </th>
            {showElapsed ? (
              <th className="px-4 py-3 font-medium">
                {t(I18nKey.AGENTOPS$COL_ELAPSED)}
              </th>
            ) : null}
            <th className="px-4 py-3 text-right font-medium">
              {t(I18nKey.AGENTOPS$COL_COST)}
            </th>
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => {
            const progress = runProgress(run);
            return (
              <tr
                key={run.runId}
                data-testid={`agentops-run-row-${run.runId}`}
                onClick={() => navigate(runDetailPath(run.runId, origin))}
                className="cursor-pointer border-b border-[var(--border-color)] last:border-b-0 hover:bg-[var(--background-secondary)]"
              >
                <td className="whitespace-nowrap px-4 py-3 text-[var(--text-primary)]">
                  {displayAgentName(run.agentName, t)}
                </td>
                <td className="max-w-[280px] px-4 py-3 text-[var(--text-primary)]">
                  {/* The row's own onClick is pointer-only. This link is what
                    makes a run reachable by keyboard and gives it a real
                    href, so it can also be opened in a new tab. */}
                  <Link
                    to={runDetailPath(run.runId, origin)}
                    onClick={(event) => event.stopPropagation()}
                    className="block truncate rounded-[var(--radius-sm)] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--primary-500)]"
                  >
                    {run.task}
                  </Link>
                </td>
                <td
                  className="whitespace-nowrap px-4 py-3 text-[var(--text-secondary)]"
                  title={run.workspaceId}
                >
                  {shortWorkspace(run.workspaceId)}
                </td>
                <td className="px-4 py-3">
                  <RunStatusBadge status={run.status} />
                </td>
                <td className="px-4 py-3">
                  <div
                    data-testid={`agentops-run-progress-${run.runId}`}
                    className="flex min-w-[140px] flex-col gap-1"
                  >
                    <span className="text-xs text-[var(--text-secondary)]">
                      {progress.labelKey ? t(progress.labelKey) : run.phase}
                    </span>
                    <span className="h-1 w-full overflow-hidden rounded-full bg-[var(--background-tertiary)]">
                      <span
                        data-testid="agentops-run-progress-bar"
                        className="block h-full rounded-full bg-[var(--primary-500)]"
                        style={{ width: `${progress.percent}%` }}
                      />
                    </span>
                  </div>
                </td>
                <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-[var(--text-secondary)]">
                  {run.model ?? "—"}
                </td>
                {showElapsed ? (
                  <td className="whitespace-nowrap px-4 py-3 text-[var(--text-secondary)]">
                    {formatRunElapsed(run)}
                  </td>
                ) : null}
                <td className="whitespace-nowrap px-4 py-3 text-right text-[var(--text-primary)]">
                  {formatCostUsd(run.costUsd)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
