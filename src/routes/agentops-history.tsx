import React from "react";
import { useTranslation } from "react-i18next";
import { I18nKey } from "#/i18n/declaration";
import { useAgentOpsAudit, useAgentOpsRuns } from "#/hooks/query/use-agentops";
import { AgentOpsPanel } from "#/components/features/agentops/agentops-panel";
import { AuditList } from "#/components/features/agentops/audit-list";
import { LiveRunsTable } from "#/components/features/agentops/live-runs-table";
import { BrandButton } from "#/components/features/settings/brand-button";

// Terminal statuses, mirroring the collector's isTerminalStatus(): a stuck
// run is history too — the runtime halted it and only a new message restarts
// it — and so is a cancelled one, closed out after its conversation was
// deleted from the runtime.
const FINISHED_STATUSES = "finished,error,stuck,cancelled";

/**
 * Rows drawn at first, and per "Show more". A busy server keeps hundreds of
 * runs and audit records; drawing them all made ~7,000 DOM nodes that were
 * re-rendered on every poll.
 */
const PAGE_SIZE = 50;

function ShowMore({
  testId,
  hidden,
  onClick,
}: {
  testId: string;
  hidden: number;
  onClick: () => void;
}) {
  const { t } = useTranslation("openhands");
  if (hidden <= 0) return null;
  return (
    <div>
      <BrandButton
        testId={testId}
        type="button"
        variant="secondary"
        onClick={onClick}
      >
        {t(I18nKey.TEAM$SHOW_MORE, { count: hidden })}
      </BrandButton>
    </div>
  );
}

function AgentOpsHistory() {
  const { t } = useTranslation("openhands");
  const runs = useAgentOpsRuns({ status: FINISHED_STATUSES, live: false });
  const audit = useAgentOpsAudit();
  const [runLimit, setRunLimit] = React.useState(PAGE_SIZE);
  const [auditLimit, setAuditLimit] = React.useState(PAGE_SIZE);
  const allRuns = runs.data ?? [];
  const allAudit = audit.data ?? [];

  return (
    // The audit log has its own query; gating only on `runs` rendered the
    // "no audit records yet" empty state while it was still loading, and
    // swallowed an audit-side failure entirely.
    //
    // `hasData` avoids swapping the already-loaded table/log for the
    // full-page "collector unavailable" card on a single failed background
    // poll — the same ~30s-per-deploy collector blip documented on the
    // Overview/Live Runs/Approvals/Budgets tabs (AGENTS.md INC-3).
    <AgentOpsPanel
      isLoading={runs.isLoading || audit.isLoading}
      error={runs.error ?? audit.error}
      hasData={Boolean(runs.data && audit.data)}
    >
      <div className="flex flex-col gap-6">
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            {t(I18nKey.AGENTOPS$SECTION_COMPLETED_RUNS)}
          </h2>
          <LiveRunsTable
            runs={allRuns.slice(0, runLimit)}
            emptyMessage={t(I18nKey.AGENTOPS$EMPTY_NO_COMPLETED_RUNS)}
            origin="history"
          />
          <ShowMore
            testId="agentops-history-more-runs"
            hidden={allRuns.length - runLimit}
            onClick={() => setRunLimit((n) => n + PAGE_SIZE)}
          />
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            {t(I18nKey.AGENTOPS$SECTION_AUDIT_LOG)}
          </h2>
          <p className="text-xs text-[var(--text-tertiary)]">
            {t(I18nKey.AGENTOPS$AUDIT_NO_REASONING_NOTE)}
          </p>
          <AuditList
            audit={allAudit.slice(0, auditLimit)}
            emptyMessage={t(I18nKey.AGENTOPS$EMPTY_NO_AUDIT)}
            showWorkspace
          />
          <ShowMore
            testId="agentops-history-more-audit"
            hidden={allAudit.length - auditLimit}
            onClick={() => setAuditLimit((n) => n + PAGE_SIZE)}
          />
        </section>
      </div>
    </AgentOpsPanel>
  );
}

export default AgentOpsHistory;
