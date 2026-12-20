import { Link, useParams, useSearchParams } from "react-router";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";
import { I18nKey } from "#/i18n/declaration";
import { isAgentOpsNotFoundError } from "#/api/agentops-service/agentops-service.api";
import { useAgentOpsRun } from "#/hooks/query/use-agentops";
import { useUserConversation } from "#/hooks/query/use-user-conversation";
import { useLiveElapsedTick } from "#/hooks/use-live-elapsed-tick";
import { AgentOpsPanel } from "#/components/features/agentops/agentops-panel";
import { RunNotFound } from "#/components/features/agentops/run-not-found";
import { AuditList } from "#/components/features/agentops/audit-list";
import { ApprovalsQueue } from "#/components/features/agentops/approvals-queue";
import { RunControls } from "#/components/features/agentops/run-controls";
import { RunStatusBadge } from "#/components/features/agentops/run-status-badge";
import { displayAgentName } from "#/components/features/agentops/agent-name";
import { RunTimeline } from "#/components/features/agentops/run-timeline";
import {
  RUN_ORIGIN_PARAM,
  runBackTarget,
} from "#/components/features/agentops/run-origin";
import {
  formatCompactTokenCount,
  formatCostUsd,
  formatRunElapsed,
} from "#/components/features/agentops/agentops-formatting";

interface StatProps {
  label: string;
  value: string;
}

function Stat({ label, value }: StatProps) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs uppercase tracking-wide text-[var(--text-tertiary)]">
        {label}
      </span>
      <span className="text-sm font-medium text-[var(--text-primary)]">
        {value}
      </span>
    </div>
  );
}

function AgentOpsRunDetailScreen() {
  const { t } = useTranslation("openhands");
  const { runId } = useParams<{ runId: string }>();
  const { data, isLoading, error } = useAgentOpsRun(runId ?? null);
  const [searchParams] = useSearchParams();
  const back = runBackTarget(searchParams.get(RUN_ORIGIN_PARAM));
  // The run *is* a conversation in the runtime, but it may since have been
  // deleted there. Only link to it once the runtime confirms it exists; a
  // link to a deleted conversation lands on a "does not exist" toast.
  const conversation = useUserConversation(data?.run.runId ?? null);
  const conversationExists = Boolean(conversation.data);
  const conversationDeleted =
    conversation.isSuccess && conversation.data === null;

  // The "Elapsed" stat below is computed from `Date.now()` at render time —
  // tick while the run hasn't ended so it keeps advancing even when a poll
  // returns unchanged data (no re-render).
  useLiveElapsedTick(data ? data.run.endedAt === null : false);

  // The collector is up and simply has no such run — not a "collector down"
  // condition, so it gets its own empty state rather than the start command.
  if (isAgentOpsNotFoundError(error)) {
    return <RunNotFound runId={runId ?? ""} back={back} />;
  }

  return (
    // The run detail page can render a pending approval's ApprovalsQueue card,
    // which holds an operator-typed reason/headroom (see approvals-queue.tsx).
    // A run still in progress polls every 3s; without `hasData`, the first
    // failed poll would unmount that form behind CollectorUnavailable instead
    // of showing the stale banner — the same fix agentops-budgets.tsx applies
    // to its own form.
    <AgentOpsPanel isLoading={isLoading} error={error} hasData={Boolean(data)}>
      {data ? (
        <div data-testid="agentops-run-detail" className="flex flex-col gap-5">
          <Link
            to={back.path}
            className="inline-flex w-fit items-center gap-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft size={14} />
            {t(back.labelKey)}
          </Link>

          <header className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-1">
              <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                {data.run.task}
              </h2>
              <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-tertiary)]">
                <RunStatusBadge status={data.run.status} />
                <span>{displayAgentName(data.run.agentName, t)}</span>
                <span className="font-mono">{data.run.workspaceId}</span>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <RunControls run={data.run} />
              {conversationExists ? (
                <Link
                  to={`/conversations/${data.run.runId}`}
                  className="inline-flex items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-color)] px-3 py-1.5 text-sm text-[var(--text-primary)] hover:bg-[var(--background-secondary)]"
                >
                  <ExternalLink size={14} />
                  {t(I18nKey.AGENTOPS$RUN_OPEN_CONVERSATION)}
                </Link>
              ) : null}
              {conversationDeleted ? (
                <span
                  data-testid="agentops-run-conversation-deleted"
                  className="text-xs text-[var(--text-tertiary)]"
                >
                  {t(I18nKey.AGENTOPS$RUN_CONVERSATION_DELETED)}
                </span>
              ) : null}
            </div>
          </header>

          <section className="grid grid-cols-2 gap-4 rounded-[var(--radius-lg)] border border-[var(--border-color)] bg-[var(--background-primary)] p-4 sm:grid-cols-3 lg:grid-cols-7">
            <Stat
              label={t(I18nKey.AGENTOPS$COL_MODEL)}
              value={data.run.model ?? "—"}
            />
            <Stat
              label={t(I18nKey.AGENTOPS$COL_ELAPSED)}
              value={formatRunElapsed(data.run)}
            />
            <Stat
              label={t(I18nKey.AGENTOPS$RUN_TOKENS)}
              value={formatCompactTokenCount(data.run.tokens.total)}
            />
            <Stat
              label={t(I18nKey.AGENTOPS$COL_COST)}
              value={formatCostUsd(data.run.costUsd)}
            />
            <Stat
              label={t(I18nKey.AGENTOPS$RUN_TOOL_CALLS)}
              value={String(data.run.toolCallCount)}
            />
            <Stat
              label={t(I18nKey.AGENTOPS$RUN_LLM_CALLS)}
              value={String(data.run.llmCallCount)}
            />
            <Stat
              label={t(I18nKey.AGENTOPS$RUN_KT_DOCS_READS)}
              value={String(data.run.ktDocsReadCount ?? 0)}
            />
          </section>

          {data.approvals.some((approval) => approval.state === "pending") ? (
            <section className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                {t(I18nKey.AGENTOPS$SECTION_WAITING_ON_YOU)}
              </h3>
              <ApprovalsQueue
                approvals={data.approvals.filter(
                  (approval) => approval.state === "pending",
                )}
                emptyMessage=""
              />
            </section>
          ) : null}

          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              {t(I18nKey.AGENTOPS$SECTION_TIMELINE)}
            </h3>
            <RunTimeline run={data.run} spans={data.spans} />
          </section>

          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              {t(I18nKey.AGENTOPS$SECTION_AUDIT)}
            </h3>
            <AuditList
              audit={data.audit}
              emptyMessage={t(I18nKey.AGENTOPS$EMPTY_NO_RUN_AUDIT)}
            />
          </section>
        </div>
      ) : null}
    </AgentOpsPanel>
  );
}

export default AgentOpsRunDetailScreen;
