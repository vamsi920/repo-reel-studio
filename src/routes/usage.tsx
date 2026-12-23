import React from "react";
import { useTranslation } from "react-i18next";

import { I18nKey } from "#/i18n/declaration";
import {
  useUsageData,
  type UsageSelection,
} from "#/components/features/usage/use-usage-data";
import {
  MemoryHealthTab,
  UsageCostsTab,
  UsageOverviewTab,
  UsageSavingsTab,
  UsageTokensTab,
  WorkspaceActivityFeed,
} from "#/components/features/usage/usage-tabs";
import { UsageSection } from "#/components/features/usage/usage-stat";
import { NeoBrainPanel } from "#/components/features/neo-brain/neo-brain-panel";
import {
  UsageWorkspaceSelect,
  useUsageWorkspaceOptions,
} from "#/components/features/usage/usage-workspace-select";
import { useRealUsageRealtime } from "#/hooks/use-real-usage-realtime";
import useWorkspaceMemoryStore from "#/stores/workspace-memory-store";
import { keepActiveTabVisible } from "#/utils/keep-active-tab-visible";

const TABS = [
  { id: "overview", labelKey: I18nKey.USAGE$TAB_OVERVIEW },
  { id: "tokens", labelKey: I18nKey.USAGE$TAB_TOKENS },
  { id: "costs", labelKey: I18nKey.USAGE$TAB_COSTS },
  { id: "savings", labelKey: I18nKey.USAGE$TAB_SAVINGS },
  { id: "memory-health", labelKey: I18nKey.USAGE$MEMORY_HEALTH_TITLE },
  { id: "brain", labelKey: I18nKey.USAGE$TAB_BRAIN },
] as const;

const TAB_PANEL_ID = "usage-tabpanel";

type Tab = (typeof TABS)[number]["id"];

const SELECTED_WORKSPACE_KEY = "oh:usage-selected-workspace-id";

function getStoredSelection(): UsageSelection {
  if (typeof window === "undefined") return { all: true };
  try {
    const stored = window.sessionStorage.getItem(SELECTED_WORKSPACE_KEY);
    return stored ? { workspaceId: stored } : { all: true };
  } catch {
    return { all: true };
  }
}

function storeSelection(selection: UsageSelection): void {
  if (typeof window === "undefined") return;
  try {
    if ("workspaceId" in selection) {
      window.sessionStorage.setItem(
        SELECTED_WORKSPACE_KEY,
        selection.workspaceId,
      );
    } else {
      window.sessionStorage.removeItem(SELECTED_WORKSPACE_KEY);
    }
  } catch {
    // Session storage unavailable — the selection just won't survive a reload.
  }
}

/**
 * The only user-facing surface of workspace memory.
 *
 * Memory itself stays background infrastructure -- there is no "Memory" nav
 * item and nothing here asks the user to curate anything. This page answers
 * one question: what did the optimization actually do.
 *
 * Defaults to "all workspaces" so it never shows a blank page just because no
 * conversation happens to be open — this route has no active conversation to
 * derive a workspace from, unlike the rest of the app.
 */
export default function UsageRoute() {
  const { t } = useTranslation("openhands");
  const [tab, setTab] = React.useState<Tab>("overview");
  const [selection, setSelection] = React.useState<UsageSelection>(() =>
    getStoredSelection(),
  );
  const { labelByWorkspaceId } = useUsageWorkspaceOptions();
  const data = useUsageData(selection);
  const activity = useWorkspaceMemoryStore((state) => state.activity);
  // Live cross-tab updates for whichever single workspace is selected -- a
  // second tab's usage shows up here without a reload.
  useRealUsageRealtime(data.workspaceId);

  const handleSelectionChange = React.useCallback((next: UsageSelection) => {
    setSelection(next);
    storeSelection(next);
  }, []);

  const workspaceActivity = React.useMemo(
    () =>
      data.workspaceId
        ? activity.filter((event) => event.workspaceId === data.workspaceId)
        : activity,
    [activity, data.workspaceId],
  );

  return (
    <div
      data-testid="usage-route"
      className="flex h-full flex-col gap-6 overflow-y-auto p-4 md:p-6 md:pb-16"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-[var(--text-primary)]">
            {t(I18nKey.USAGE$PAGE_TITLE)}
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            {t(I18nKey.USAGE$PAGE_DESCRIPTION)}
          </p>
        </div>
        <UsageWorkspaceSelect
          selection={selection}
          onChange={handleSelectionChange}
        />
      </header>

      <div
        ref={keepActiveTabVisible}
        role="tablist"
        aria-label={t(I18nKey.USAGE$PAGE_TITLE)}
        className="flex shrink-0 gap-1 overflow-x-auto overflow-y-hidden border-b border-[var(--border-color)] [&>*]:shrink-0"
      >
        {TABS.map(({ id, labelKey }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`usage-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={TAB_PANEL_ID}
            data-testid={`usage-tab-${id}`}
            onClick={() => setTab(id)}
            className={
              tab === id
                ? "border-b-2 border-[var(--primary-500)] px-3 py-2 text-sm font-medium text-[var(--text-primary)]"
                : "border-b-2 border-transparent px-3 py-2 text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }
          >
            {t(labelKey)}
          </button>
        ))}
      </div>

      <div
        role="tabpanel"
        id={TAB_PANEL_ID}
        aria-labelledby={`usage-tab-${tab}`}
      >
        {tab === "overview" ? <UsageOverviewTab data={data} /> : null}
        {tab === "tokens" ? <UsageTokensTab data={data} /> : null}
        {tab === "costs" ? <UsageCostsTab data={data} /> : null}
        {tab === "savings" ? <UsageSavingsTab data={data} /> : null}
        {tab === "memory-health" ? (
          <MemoryHealthTab data={data} workspaceLabels={labelByWorkspaceId} />
        ) : null}
        {tab === "brain" ? (
          <NeoBrainPanel workspaceId={data.workspaceId} />
        ) : null}
      </div>

      <UsageSection
        title={t(I18nKey.USAGE$RECENT_MEMORY_UPDATES_TITLE)}
        description={t(I18nKey.USAGE$RECENT_MEMORY_UPDATES_DESCRIPTION)}
      >
        <WorkspaceActivityFeed events={workspaceActivity} />
      </UsageSection>
    </div>
  );
}
