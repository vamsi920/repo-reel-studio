import {
  useEffect,
  useState,
  useMemo,
  useCallback,
  useRef,
  type ChangeEvent,
  type ReactNode,
} from "react";
import { Bell, FileUp } from "lucide-react";
import { useTranslation } from "react-i18next";
import { I18nKey } from "#/i18n/declaration";
import {
  displaySuccessToast,
  displaySuccessToastWithLink,
  displayErrorToast,
} from "#/utils/custom-toast-handlers";
import { getApiErrorMessage } from "#/utils/api-error-message";
import {
  useAutomations,
  useToggleAutomation,
  useDeleteAutomation,
  useDispatchAutomation,
  useImportAutomation,
} from "#/hooks/query/use-automations";
import { useAutomationHealth } from "#/hooks/query/use-automation-health";
import { useSingleFlight } from "#/hooks/use-single-flight";
import { useActiveBackend } from "#/contexts/active-backend-context";
import { useNavigation } from "#/context/navigation-context";
import { SearchInput } from "#/components/features/automations/search-input";
import { AutomationGroup } from "#/components/features/automations/automation-group";
import { AutomationViewToggle } from "#/components/features/automations/automation-view-toggle";
import {
  readStoredAutomationViewMode,
  writeStoredAutomationViewMode,
  type AutomationViewMode,
} from "#/components/features/automations/automation-view-mode";
import { AutomationCardSkeleton } from "#/components/features/automations/automation-card-skeleton";
import { EmptyState } from "#/components/features/automations/empty-state";
import { ErrorState } from "#/components/features/automations/error-state";
import { BackendNotConfigured } from "#/components/features/automations/backend-not-configured";
import { DeleteConfirmationModal } from "#/components/features/automations/delete-confirmation-modal";
import { TurnOffConfirmationModal } from "#/components/features/automations/turn-off-confirmation-modal";
import { EditAutomationModal } from "#/components/features/automations/detail/edit-automation-modal";
import { AddAutomationModal } from "#/components/features/automations/add-automation-modal";
import { ImportAutomationModal } from "#/components/features/automations/import-automation-modal";
import { AutomationAlertsModal } from "#/components/features/automations/automation-alerts-modal";
import { RecommendedAutomationsLauncher } from "#/components/features/automations/recommended-automations-launcher";
import { ProactivationFeatureCard } from "#/components/features/automations/proactivation/proactivation-feature-card";
import { BrandButton } from "#/components/features/settings/brand-button";
import { useTracking } from "#/hooks/use-tracking";
import type { Automation, AutomationSpec } from "#/types/automation";
import {
  describeAutomationFileError,
  getAutomationExportFilename,
  parseAutomationFile,
  serializeAutomation,
} from "#/utils/automation-export";
import {
  automationDetailPath,
  getDashboardSpec,
  getInterfaceCopy,
} from "#/manifests/automation-interface";
import {
  interfaceText,
  translateDashboardSpec,
  translateManifestCopy,
} from "#/manifests/automation-interface-copy";
import {
  applyDashboardView,
  computeOverviewTile,
  matchesAutomationSearch,
} from "#/manifests/automation-insights";
import type {
  DashboardSortValue,
  DashboardStatusValue,
  DashboardTriggerValue,
} from "#/manifests/types";
import { useAutomationRunSummaries } from "#/hooks/query/use-automation-run-summaries";
import { useAutomationSubPageNav } from "#/components/features/automations/dashboard/use-automation-sub-page-nav";
import { AutomationsDashboardControls } from "#/components/features/automations/dashboard/automations-dashboard-controls";
import { AutomationsFilteredEmptyState } from "#/components/features/automations/dashboard/automations-filtered-empty-state";
import { MANIFEST_ICON_BY_SLUG } from "#/components/features/manifest/manifest-icons";
import { ManifestOverviewTiles } from "#/components/features/manifest/manifest-overview-tiles";
import { ManifestSubpageLayout } from "#/components/features/manifest/manifest-subpage-layout";
import { cn, downloadBlob } from "#/utils/utils";
import { OtherEnvironmentAutomations } from "#/components/features/automations/other-environment-automations";
import { indexAutomations } from "#/lib/data-platform/automation-index";

const PAGE_SIZE = 50;

export default function AutomationsList() {
  const { t } = useTranslation("openhands");
  const { navigate } = useNavigation();
  const interfaceCopy = getInterfaceCopy();
  const listTitle = interfaceText(
    t,
    interfaceCopy.listTitle,
    I18nKey.AUTOMATIONS$TITLE,
  );
  const listSubtitle = interfaceText(
    t,
    interfaceCopy.listSubtitle,
    I18nKey.AUTOMATIONS$SUBTITLE,
  );
  // Admission is stable for the session; only the language changes the copy.
  const dashboardSpec = useMemo(() => {
    const spec = getDashboardSpec();
    return spec && translateDashboardSpec(spec, t);
  }, [t]);
  const subPageNav = useAutomationSubPageNav();
  // The manifest's dashboard surface is all-or-nothing, so either both are
  // present (dashboard mode) or neither is (today's plain list).
  const dashboard =
    dashboardSpec && subPageNav
      ? { spec: dashboardSpec, nav: subPageNav }
      : null;
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<DashboardStatusValue>("all");
  const [triggerFilter, setTriggerFilter] =
    useState<DashboardTriggerValue>("all");
  const [sortValue, setSortValue] = useState<DashboardSortValue>(
    dashboardSpec?.sort.default ?? "last-run",
  );
  const [viewMode, setViewMode] = useState<AutomationViewMode>(() =>
    readStoredAutomationViewMode(),
  );
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [deleteTarget, setDeleteTarget] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [turnOffTarget, setTurnOffTarget] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [editTarget, setEditTarget] = useState<Automation | null>(null);
  const [isAddAutomationOpen, setIsAddAutomationOpen] = useState(false);
  const [importSpec, setImportSpec] = useState<AutomationSpec | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const [isAlertsOpen, setIsAlertsOpen] = useState(false);

  const active = useActiveBackend();
  // Edit is a local-backend-only feature in MVP — cloud automations
  // are managed elsewhere and we don't yet surface them here.
  const canEdit = active.backend.kind === "local";

  const {
    data: healthData,
    isLoading: isHealthLoading,
    refetch: refetchHealth,
  } = useAutomationHealth();

  const isBackendHealthy = healthData?.status === "ok";

  // Only fetch automations if the backend is healthy
  const { data, isLoading, isError, refetch } = useAutomations({
    limit,
    offset: 0,
    enabled: isBackendHealthy,
  });
  // Lets the user's other environments list (and copy) these automations.
  useEffect(() => {
    if (data?.automations) indexAutomations(data.automations).catch(() => {});
  }, [data]);
  // One runs query per listed automation — dashboard mode only.
  const runSummaries = useAutomationRunSummaries(data?.automations ?? [], {
    enabled: isBackendHealthy && dashboard !== null,
  });
  const { trackPrebuiltAutomationEnabled, trackAutomationExported } =
    useTracking();
  const toggleMutation = useToggleAutomation();
  const deleteMutation = useDeleteAutomation();
  const dispatchMutation = useDispatchAutomation();
  const singleFlight = useSingleFlight();
  const importMutation = useImportAutomation();

  const visible = useMemo(() => {
    if (!data?.automations) return [];
    if (!dashboardSpec) {
      return data.automations.filter((a) =>
        matchesAutomationSearch(a, searchQuery),
      );
    }
    return applyDashboardView(
      data.automations,
      {
        search: searchQuery,
        status: statusFilter,
        trigger: triggerFilter,
        sort: sortValue,
      },
      runSummaries,
    );
  }, [
    data?.automations,
    dashboardSpec,
    searchQuery,
    statusFilter,
    triggerFilter,
    sortValue,
    runSummaries,
  ]);

  const activeAutomations = useMemo(
    () => visible.filter((a) => a.enabled),
    [visible],
  );
  const inactive = useMemo(() => visible.filter((a) => !a.enabled), [visible]);

  const [pendingToggleIds, setPendingToggleIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const performToggle = async (id: string, willEnable: boolean) => {
    if (willEnable) {
      const automation = data?.automations.find((a) => a.id === id);
      trackPrebuiltAutomationEnabled({
        automationId: id,
        automationName: automation?.name ?? id,
      });
    }
    // Mirrors `pendingRunIds` below: without this, a rapid double-click on
    // the same automation's toggle before the first PATCH settles reads the
    // same (not-yet-updated) `currentEnabled` value twice and fires a second,
    // redundant request instead of actually toggling twice.
    setPendingToggleIds((prev) => new Set(prev).add(id));
    try {
      // `toggleMutation` is one mutation instance shared by every row, so a
      // second `.mutate()` call before the first settles drops the first
      // call's `onError`/`onSuccess` (react-query's mutation observer keeps
      // only the latest call's per-call callbacks) -- toggling two
      // automations back-to-back used to leave the earlier one's failure
      // completely silent. `mutateAsync` returns this specific call's own
      // promise, so awaiting it here is safe under concurrency.
      await toggleMutation.mutateAsync({ id, enabled: willEnable });
    } catch (error) {
      displayErrorToast(
        getApiErrorMessage(
          error,
          t(
            willEnable
              ? I18nKey.AUTOMATIONS$EDIT_ERROR
              : I18nKey.AUTOMATIONS$TURN_OFF_ERROR,
          ),
        ),
      );
    } finally {
      setPendingToggleIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  const handleToggle = (id: string, currentEnabled: boolean) => {
    const willEnable = !currentEnabled;
    // Turning off silently disables an automation's schedule/triggers with
    // no undo, so confirm first — mirrors the home page's pinned-card
    // behavior (`useHomeAutomationActions`), which already gates the same
    // action behind `TurnOffConfirmationModal`. Turning on has no similarly
    // surprising consequence, so it still fires immediately.
    if (!willEnable) {
      const automation = data?.automations.find((a) => a.id === id);
      setTurnOffTarget({ id, name: automation?.name ?? id });
      return;
    }
    void performToggle(id, willEnable);
  };

  const handleTurnOffConfirm = () => {
    if (!turnOffTarget) return;
    const { id } = turnOffTarget;
    setTurnOffTarget(null);
    void performToggle(id, false);
  };

  const handleTurnOffCancel = () => {
    setTurnOffTarget(null);
  };

  const [pendingRunIds, setPendingRunIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  // Every dispatch is a paid run, so a double click must not start two.
  const handleRunNow = (id: string) =>
    singleFlight(id, async () => {
      // `dispatchMutation` is one mutation shared by every row (see
      // `pendingRunIds` above), and react-query's mutation observer keeps only
      // the *last* `mutate()` call's per-call `onSuccess`/`onError`/`onSettled`
      // -- dispatching a second automation while the first is still in flight
      // silently drops the first call's callbacks (no toast, stuck spinner).
      // `mutateAsync` sidesteps that: it returns the promise for this specific
      // call's own execution, so awaiting it here is safe under concurrency.
      setPendingRunIds((prev) => new Set(prev).add(id));
      try {
        await dispatchMutation.mutateAsync(id);
        displaySuccessToast(t(I18nKey.AUTOMATIONS$RUN_NOW_SUCCESS));
      } catch (error) {
        displayErrorToast(
          getApiErrorMessage(error, t(I18nKey.AUTOMATIONS$RUN_NOW_ERROR)),
        );
      } finally {
        setPendingRunIds((prev) => {
          if (!prev.has(id)) return prev;
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }
    });

  const handleDeleteRequest = (id: string) => {
    const automation = data?.automations.find((a) => a.id === id);
    if (automation) {
      setDeleteTarget({ id, name: automation.name });
    }
  };

  const handleEditRequest = (id: string) => {
    const automation = data?.automations.find((a) => a.id === id);
    if (automation) {
      setEditTarget(automation);
    }
  };

  const handleExport = (automation: Automation) => {
    const contents = `${JSON.stringify(serializeAutomation(automation), null, 2)}\n`;
    downloadBlob(
      new Blob([contents], { type: "application/json" }),
      getAutomationExportFilename(automation),
    );
    trackAutomationExported({ backendKind: active.backend.kind });
  };

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;

    try {
      let parsed: unknown;
      try {
        parsed = JSON.parse(await file.text()) as unknown;
      } catch {
        displayErrorToast(t(I18nKey.AUTOMATIONS$IMPORT_INVALID_JSON));
        return;
      }
      setImportSpec(parseAutomationFile(parsed));
    } catch (error) {
      displayErrorToast(describeAutomationFileError(error, t));
    }
  };

  // Every import creates an automation, so a double click must not make two.
  const handleImportConfirm = () =>
    singleFlight("import", async () => {
      if (!importSpec) return;
      try {
        const created = await importMutation.mutateAsync({
          ...importSpec,
          enabled: false,
        });
        setImportSpec(null);
        displaySuccessToastWithLink(
          t(I18nKey.AUTOMATIONS$IMPORT_SUCCESS, { name: created.name }),
          t(I18nKey.AUTOMATIONS$IMPORT_VIEW),
          automationDetailPath(created.id),
        );
      } catch (error) {
        displayErrorToast(getApiErrorMessage(error, t(I18nKey.ERROR$GENERIC)));
      }
    });

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    const { id } = deleteTarget;
    setDeleteTarget(null);
    try {
      // `deleteMutation` is one mutation instance shared by every row, so
      // confirming a delete on a second automation before the first
      // settles used to drop the first call's `onError` (react-query keeps
      // only the latest call's per-call callbacks) -- a failed delete
      // looked exactly like a successful one until the list refetched.
      await deleteMutation.mutateAsync(id);
    } catch (error) {
      displayErrorToast(getApiErrorMessage(error, t(I18nKey.ERROR$GENERIC)));
    }
  };

  const handleViewModeChange = useCallback((view: AutomationViewMode) => {
    setViewMode(view);
    writeStoredAutomationViewMode(view);
  }, []);

  // Resets what filters to nothing: search and the dropdowns, never the sort.
  const handleClearFilters = () => {
    setSearchQuery("");
    setStatusFilter("all");
    setTriggerFilter("all");
  };

  const overviewTiles = useMemo(() => {
    // While the automations query is loading or errored, `data` is either
    // absent or stale -- rendering tiles from `[]` here would flash
    // fabricated "0" values and "no automations yet" copy under the
    // skeleton, even for accounts with dozens of automations.
    if (!dashboardSpec || isLoading || isError) return [];
    const automations = data?.automations ?? [];
    return dashboardSpec.overview.tiles.map((tile) => {
      const value = computeOverviewTile(
        tile.metric,
        automations,
        runSummaries,
        data?.total,
      );
      const template =
        value.isZero && tile.zeroDetail ? tile.zeroDetail : tile.detail;
      return {
        key: tile.metric,
        label: tile.label,
        value: value.display,
        detail: translateManifestCopy(t, template, value.placeholderValues),
        Icon: MANIFEST_ICON_BY_SLUG[tile.icon],
      };
    });
  }, [
    dashboardSpec,
    isLoading,
    isError,
    data?.automations,
    data?.total,
    runSummaries,
    t,
  ]);

  const groupInsights = dashboard
    ? { spec: dashboard.spec.insights, byId: runSummaries }
    : undefined;

  // Dashboard mode wraps the page in the manifest's sub-page shell; without a
  // manifest the wrapper — like everything else — is exactly today's.
  const renderShell = (content: ReactNode) =>
    dashboard ? (
      <ManifestSubpageLayout
        heading={dashboard.nav.heading}
        navTestIdBase="automations-navbar"
        items={dashboard.nav.items}
      >
        {content}
      </ManifestSubpageLayout>
    ) : (
      <div className="min-h-full">
        <div className="p-6 pb-24 max-w-4xl mx-auto">{content}</div>
      </div>
    );

  const hasMore = data ? data.total > data.automations.length : false;
  const hasNoAutomations =
    !isLoading && !isError && data?.automations.length === 0;

  // Show loading state while checking health
  if (isHealthLoading) {
    return renderShell(
      <div>
        <h1 className="text-xl font-medium text-content">{listTitle}</h1>
        <p className="mt-1 text-sm text-muted">{listSubtitle}</p>
        <div className="mt-6 flex flex-col gap-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <AutomationCardSkeleton key={`skeleton-${String(i)}`} />
          ))}
        </div>
      </div>,
    );
  }

  // Show backend not configured state if health check failed
  if (!isBackendHealthy) {
    return renderShell(
      <div>
        <h1 className="text-xl font-medium text-content">{listTitle}</h1>
        <p className="mt-1 text-sm text-muted">{listSubtitle}</p>
        <BackendNotConfigured onRetry={refetchHealth} />
      </div>,
    );
  }

  return renderShell(
    <>
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-[220px]">
          <h1 className="text-xl font-semibold text-content">{listTitle}</h1>
          <p className="mt-1 text-sm text-muted">{listSubtitle}</p>
        </div>
        <div className="flex flex-wrap gap-2 sm:justify-end">
          {active.backend.kind === "local" && (
            <BrandButton
              type="button"
              variant="secondary"
              testId="automations-alerts"
              className="whitespace-nowrap"
              onClick={() => setIsAlertsOpen(true)}
              startContent={<Bell className="size-4" aria-hidden />}
            >
              {t(I18nKey.AUTOMATIONS$ALERTS$BUTTON)}
            </BrandButton>
          )}
          <BrandButton
            type="button"
            variant="secondary"
            testId="automations-pull-requests-link"
            className="whitespace-nowrap"
            onClick={() => navigate?.("/automations/pull-requests")}
          >
            {t(I18nKey.AUTOMATIONS$PULL_REQUESTS$NAV_LABEL)}
          </BrandButton>
          <BrandButton
            type="button"
            variant="secondary"
            testId="automations-import-automation"
            className="whitespace-nowrap"
            onClick={() => importInputRef.current?.click()}
            startContent={<FileUp className="size-4" aria-hidden />}
          >
            {t(I18nKey.AUTOMATIONS$IMPORT)}
          </BrandButton>
          <input
            ref={importInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            data-testid="automations-import-file"
            onChange={handleImportFile}
          />
          {isAlertsOpen && (
            <AutomationAlertsModal
              isOpen
              onClose={() => setIsAlertsOpen(false)}
            />
          )}
          <BrandButton
            type="button"
            variant="secondary"
            testId="automations-add-automation"
            className="whitespace-nowrap"
            onClick={() => setIsAddAutomationOpen(true)}
          >
            {t(I18nKey.AUTOMATIONS$ADD_AUTOMATION)}
          </BrandButton>
        </div>
      </div>

      {/* Proactivation — highlighted first-class automation */}
      <div className={cn(dashboard ? "mt-4" : "mt-6")}>
        <ProactivationFeatureCard automations={data?.automations ?? []} />
      </div>

      {/* Overview tiles — dashboard mode only, once real data has loaded */}
      {dashboard && overviewTiles.length > 0 && (
        <ManifestOverviewTiles
          label={dashboard.spec.overview.label}
          tiles={overviewTiles}
        />
      )}

      {/* Search */}
      <div
        className={cn(
          "flex items-stretch gap-2",
          dashboard ? "flex-wrap" : "mt-6",
        )}
      >
        {/* With a minimum width the filters wrap below; without one they
            squeezed the field down to a few letters. */}
        <SearchInput
          value={searchQuery}
          onChange={setSearchQuery}
          className={dashboard ? "min-w-56" : undefined}
        />
        {dashboard && (
          <AutomationsDashboardControls
            spec={dashboard.spec}
            status={statusFilter}
            trigger={triggerFilter}
            sort={sortValue}
            onStatusChange={setStatusFilter}
            onTriggerChange={setTriggerFilter}
            onSortChange={setSortValue}
          />
        )}
        <AutomationViewToggle
          view={viewMode}
          onChange={handleViewModeChange}
          disabled={hasNoAutomations}
        />
      </div>

      {/* Content */}
      <div className={cn("flex flex-col gap-6", !dashboard && "mt-6")}>
        {isLoading && (
          <div className="flex flex-col gap-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <AutomationCardSkeleton key={`skeleton-${String(i)}`} />
            ))}
          </div>
        )}

        {isError && !isLoading && <ErrorState onRetry={refetch} />}

        {hasNoAutomations && <EmptyState />}

        {!isLoading &&
          !isError &&
          data &&
          data.automations.length > 0 &&
          (dashboard && visible.length === 0 ? (
            <>
              <AutomationsFilteredEmptyState onClear={handleClearFilters} />
              {/* Search and filters only cover the loaded page; without this
                  a match beyond it was reported as "no matches" with no way
                  to look further. */}
              {hasMore && (
                <button
                  type="button"
                  onClick={() => setLimit((prev) => prev + PAGE_SIZE)}
                  className="self-center rounded-lg border border-[var(--oh-border)] px-6 py-2 text-sm text-white hover:bg-surface-raised"
                >
                  {t(I18nKey.AUTOMATIONS$LOAD_MORE)}
                </button>
              )}
            </>
          ) : (
            <>
              <AutomationGroup
                title={t(I18nKey.AUTOMATIONS$ACTIVE)}
                count={activeAutomations.length}
                automations={activeAutomations}
                view={viewMode}
                onToggle={handleToggle}
                pendingToggleIds={pendingToggleIds}
                onRunNow={handleRunNow}
                pendingRunIds={pendingRunIds}
                onDelete={handleDeleteRequest}
                onExport={handleExport}
                onEdit={canEdit ? handleEditRequest : undefined}
                insights={groupInsights}
              />
              <AutomationGroup
                title={t(I18nKey.AUTOMATIONS$INACTIVE)}
                count={inactive.length}
                automations={inactive}
                view={viewMode}
                onToggle={handleToggle}
                pendingToggleIds={pendingToggleIds}
                onRunNow={handleRunNow}
                pendingRunIds={pendingRunIds}
                onDelete={handleDeleteRequest}
                onExport={handleExport}
                onEdit={canEdit ? handleEditRequest : undefined}
                insights={groupInsights}
              />

              {hasMore && (
                <button
                  type="button"
                  onClick={() => setLimit((prev) => prev + PAGE_SIZE)}
                  className="self-center rounded-lg border border-[var(--oh-border)] px-6 py-2 text-sm text-white hover:bg-surface-raised"
                >
                  {t(I18nKey.AUTOMATIONS$LOAD_MORE)}
                </button>
              )}
            </>
          ))}
      </div>

      {/* Suggested automations. Previously dashboard mode hid these entirely,
          leaving a new user staring at an empty page while every ready-made
          automation sat one unmarked tab away. The templates sub-page is still
          the full browse surface; this is the same launcher, shown where
          people actually land. */}
      <div className="mt-6">
        <OtherEnvironmentAutomations />
      </div>

      <div className="mt-6">
        <RecommendedAutomationsLauncher query={searchQuery} />
      </div>

      {/* Delete confirmation modal */}
      <DeleteConfirmationModal
        automationName={deleteTarget?.name ?? ""}
        isOpen={deleteTarget !== null}
        onConfirm={handleDeleteConfirm}
        onCancel={() => setDeleteTarget(null)}
      />

      {/* Turn-off confirmation modal */}
      <TurnOffConfirmationModal
        automationName={turnOffTarget?.name ?? ""}
        isOpen={turnOffTarget !== null}
        onConfirm={handleTurnOffConfirm}
        onCancel={handleTurnOffCancel}
      />

      {/* Edit modal — local backends only */}
      {editTarget && (
        <EditAutomationModal
          automation={editTarget}
          isOpen={editTarget !== null}
          onClose={() => setEditTarget(null)}
        />
      )}

      <AddAutomationModal
        isOpen={isAddAutomationOpen}
        onClose={() => setIsAddAutomationOpen(false)}
      />

      <ImportAutomationModal
        isOpen={importSpec !== null}
        spec={importSpec}
        isImporting={importMutation.isPending}
        onClose={() => setImportSpec(null)}
        onImport={handleImportConfirm}
      />
    </>,
  );
}
