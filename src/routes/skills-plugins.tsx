import React from "react";
import { useTranslation } from "react-i18next";
import { ExtensionsNavigation } from "#/components/features/skills/extensions-navigation";
import { PluginCard } from "#/components/features/plugins/plugin-card";
import { PluginsToolbar } from "#/components/features/plugins/plugins-toolbar";
import { PluginDetailModal } from "#/components/features/plugins/plugin-detail-modal";
import { AddPluginModal } from "#/components/features/plugins/add-plugin-modal";
import { BrandButton } from "#/components/features/settings/brand-button";
import {
  buildPluginsViewModel,
  matchesPluginSearch,
  matchesPluginStatus,
  type PluginStatusFilter,
  type PluginViewModel,
} from "#/components/features/plugins/build-plugins-view-model";
import { usePluginsMarketplace } from "#/hooks/query/use-plugins-marketplace";
import { usePlugins } from "#/hooks/query/use-plugins";
import { useLocalPlugins } from "#/hooks/query/use-local-plugins";
import { useInstallPlugin } from "#/hooks/mutation/use-install-plugin";
import { useSetPluginEnabled } from "#/hooks/mutation/use-set-plugin-enabled";
import { useUninstallPlugin } from "#/hooks/mutation/use-uninstall-plugin";
import { useRefreshPlugin } from "#/hooks/mutation/use-refresh-plugin";
import { useSingleFlight } from "#/hooks/use-single-flight";
import { useActiveBackend } from "#/contexts/active-backend-context";
import { useNavigation } from "#/context/navigation-context";
import { I18nKey } from "#/i18n/declaration";
import { cn } from "#/utils/utils";
import { buildPluginLaunchPath } from "#/utils/plugin-launch-url";
import {
  extensionsPageShellClassName,
  settingsLikeMainScrollClassName,
} from "#/utils/settings-like-page-layout-classes";
import {
  extensionModuleCardGridClassName,
  extensionModuleCardGridContainerClassName,
  extensionModuleEmptyStateClassName,
} from "#/utils/extension-module-card-classes";

// Empty-state copy for each status chip when no search query is active. "all"
// is omitted because it can only be empty when there are no plugins at all,
// which the page reports separately as SETTINGS$PLUGINS_NO_PLUGINS.
const STATUS_FILTER_EMPTY_KEYS: Partial<Record<PluginStatusFilter, I18nKey>> = {
  installed: I18nKey.SETTINGS$PLUGINS_NO_INSTALLED,
  available: I18nKey.SETTINGS$PLUGINS_NO_AVAILABLE,
  local: I18nKey.SETTINGS$PLUGINS_NO_LOCAL,
};

export default function SkillsPluginsScreen() {
  const { t } = useTranslation("openhands");
  const { backend } = useActiveBackend();
  const { navigate } = useNavigation();
  const isLocal = backend.kind === "local";

  const {
    data: marketplace,
    isLoading: marketplaceLoading,
    isError: marketplaceFailed,
    refetch: refetchMarketplace,
  } = usePluginsMarketplace();
  const {
    data: installed,
    isLoading: installedLoading,
    isError: installedFailed,
    refetch: refetchInstalled,
  } = usePlugins();
  const {
    data: local,
    isLoading: localLoading,
    isError: localFailed,
    refetch: refetchLocal,
  } = useLocalPlugins();

  const installPlugin = useInstallPlugin();
  const singleFlight = useSingleFlight();
  const setPluginEnabled = useSetPluginEnabled();
  const uninstallPlugin = useUninstallPlugin();
  const refreshPlugin = useRefreshPlugin();

  const [searchQuery, setSearchQuery] = React.useState("");
  const [statusFilter, setStatusFilter] =
    React.useState<PluginStatusFilter>("all");
  const [selectedName, setSelectedName] = React.useState<string | null>(null);
  const [showAddModal, setShowAddModal] = React.useState(false);
  // `installPlugin`/`setPluginEnabled`/`uninstallPlugin`/`refreshPlugin` are
  // each one shared mutation instance for every card, so their own
  // `isPending`/`variables` reflect only the most recently issued call --
  // overlapping actions on two different plugins would otherwise report only
  // the latter as busy once it settles, letting the other's control
  // re-enable and fire a second request while its first is still in flight.
  // Track in-flight plugin names explicitly instead, and use `mutateAsync`
  // (rather than `mutate` with per-call options) everywhere below so both the
  // "clear busy" step and any per-call callback are tied to this specific
  // execution's own promise -- per-call options passed to `mutate()` live on
  // the shared mutation observer and a second concurrent `mutate()` call
  // overwrites them before the first one settles.
  const [pendingBusyNames, setPendingBusyNames] = React.useState<Set<string>>(
    new Set(),
  );

  const markBusy = (name: string) => {
    setPendingBusyNames((prev) => new Set(prev).add(name));
  };
  const clearBusy = (name: string) => {
    setPendingBusyNames((prev) => {
      if (!prev.has(name)) return prev;
      const next = new Set(prev);
      next.delete(name);
      return next;
    });
  };

  const plugins = React.useMemo(
    () => buildPluginsViewModel(marketplace, installed, local),
    [marketplace, installed, local],
  );

  const filteredPlugins = React.useMemo(
    () =>
      plugins.filter(
        (plugin) =>
          matchesPluginStatus(plugin, statusFilter) &&
          matchesPluginSearch(plugin, searchQuery),
      ),
    [plugins, statusFilter, searchQuery],
  );

  // A search query is the user's own filter, so an empty list under it is
  // a "no match". With no query, an empty list under a status chip describes
  // the real state (nothing installed, nothing installable, no local plugins)
  // and "match your search" would blame a search the user never typed.
  const hasSearchQuery = searchQuery.trim().length > 0;
  const filterEmptyKey = hasSearchQuery
    ? null
    : (STATUS_FILTER_EMPTY_KEYS[statusFilter] ?? null);

  const selectedPlugin = selectedName
    ? (plugins.find((plugin) => plugin.name === selectedName) ?? null)
    : null;

  const isLoading = marketplaceLoading || installedLoading || localLoading;
  // Any failed source means the list below is incomplete. Saying "no plugins"
  // then would report a fetch failure as an empty catalog.
  const hasFailedSource = marketplaceFailed || installedFailed || localFailed;

  const handleRetryFailedSources = () => {
    if (marketplaceFailed) void refetchMarketplace();
    if (installedFailed) void refetchInstalled();
    if (localFailed) void refetchLocal();
  };

  const isPluginBusy = (plugin: PluginViewModel): boolean =>
    pendingBusyNames.has(plugin.name);

  const handleInstall = (plugin: PluginViewModel) => {
    const { name, source, ref, repoPath } = plugin;
    if (!source) return;
    void singleFlight(name, async () => {
      markBusy(name);
      await installPlugin
        .mutateAsync({ source, ref, repo_path: repoPath })
        .catch(() => {
          // Already reported via the hook's own onError toast.
        })
        .finally(() => clearBusy(name));
    });
  };

  const handleToggle = (plugin: PluginViewModel, enabled: boolean) => {
    markBusy(plugin.name);
    setPluginEnabled
      .mutateAsync({ name: plugin.name, enabled })
      .catch(() => {
        // Already reported via the hook's own onError toast.
      })
      .finally(() => clearBusy(plugin.name));
  };

  const handleUninstall = (plugin: PluginViewModel) => {
    markBusy(plugin.name);
    uninstallPlugin
      .mutateAsync(plugin.name)
      .then(() => {
        setSelectedName((prev) => (prev === plugin.name ? null : prev));
      })
      .catch(() => {
        // Already reported via the hook's own onError toast.
      })
      .finally(() => clearBusy(plugin.name));
  };

  const handleRefresh = (plugin: PluginViewModel) => {
    markBusy(plugin.name);
    refreshPlugin
      .mutateAsync(plugin.name)
      .catch(() => {
        // Already reported via the hook's own onError toast.
      })
      .finally(() => clearBusy(plugin.name));
  };

  const handleStartConversation = (plugin: PluginViewModel) => {
    if (!plugin.source) return;
    navigate(
      buildPluginLaunchPath([
        { source: plugin.source, ref: plugin.ref, repo_path: plugin.repoPath },
      ]),
    );
  };

  return (
    <div
      data-testid="skills-plugins-screen"
      className={extensionsPageShellClassName}
    >
      <ExtensionsNavigation />
      <main className={cn(settingsLikeMainScrollClassName, "h-full")}>
        <div className="mx-auto flex w-full min-w-0 max-w-[800px] flex-col gap-6">
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1 basis-64 space-y-1">
              <h2 className="text-xl font-semibold leading-6 text-foreground">
                {t(I18nKey.SETTINGS$PLUGINS_TITLE)}
              </h2>
              <div
                data-testid="plugins-settings-description"
                className="max-w-2xl text-sm text-tertiary-light"
              >
                {t(I18nKey.SETTINGS$PLUGINS_PAGE_DESCRIPTION)}
              </div>
            </div>
            <BrandButton
              type="button"
              variant="secondary"
              testId="plugins-add-plugin-button"
              isDisabled={!isLocal}
              className="flex-shrink-0 whitespace-nowrap"
              onClick={() => setShowAddModal(true)}
            >
              {t(I18nKey.SETTINGS$PLUGINS_ADD_BUTTON)}
            </BrandButton>
          </div>

          {isLoading && (
            <div
              data-testid="plugins-loading"
              role="status"
              aria-live="polite"
              className="flex flex-col gap-4"
            >
              <span className="sr-only">{t(I18nKey.HOME$LOADING)}</span>
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  aria-hidden="true"
                  className="h-24 rounded-2xl bg-tertiary animate-pulse"
                />
              ))}
            </div>
          )}

          {!isLoading && hasFailedSource && (
            <div
              role="alert"
              data-testid="plugins-error"
              className={extensionModuleEmptyStateClassName}
            >
              <p className="text-sm text-tertiary-light">
                {t(I18nKey.PLUGINS$PICKER_ERROR)}
              </p>
              <button
                type="button"
                data-testid="plugins-error-retry"
                onClick={handleRetryFailedSources}
                className="mt-3 cursor-pointer text-sm text-tertiary-alt underline hover:text-white"
              >
                {t(I18nKey.FILES$RETRY)}
              </button>
            </div>
          )}

          {!isLoading && !hasFailedSource && plugins.length === 0 && (
            <div
              data-testid="plugins-empty"
              className={extensionModuleEmptyStateClassName}
            >
              <p className="text-sm text-tertiary-light">
                {t(I18nKey.SETTINGS$PLUGINS_NO_PLUGINS)}
              </p>
            </div>
          )}

          {!isLoading && plugins.length > 0 && (
            <>
              <PluginsToolbar
                search={searchQuery}
                onSearchChange={setSearchQuery}
                statusFilter={statusFilter}
                onStatusFilterChange={setStatusFilter}
              />
              {filteredPlugins.length === 0 ? (
                <div
                  data-testid={
                    filterEmptyKey
                      ? `plugins-filter-empty-${statusFilter}`
                      : "plugins-no-match"
                  }
                  className={extensionModuleEmptyStateClassName}
                >
                  <p className="text-sm text-tertiary-light">
                    {t(filterEmptyKey ?? I18nKey.SETTINGS$PLUGINS_NO_MATCH)}
                  </p>
                </div>
              ) : (
                <section
                  className={cn(
                    "flex min-w-0 flex-col gap-3",
                    extensionModuleCardGridContainerClassName,
                  )}
                >
                  <div className={extensionModuleCardGridClassName}>
                    {filteredPlugins.map((plugin) => (
                      <PluginCard
                        key={plugin.name}
                        plugin={plugin}
                        isBusy={isPluginBusy(plugin)}
                        isDisabled={!isLocal}
                        onOpen={() => setSelectedName(plugin.name)}
                        onInstall={() => handleInstall(plugin)}
                        onToggle={(enabled) => handleToggle(plugin, enabled)}
                      />
                    ))}
                  </div>
                </section>
              )}
            </>
          )}

          {selectedPlugin && (
            <PluginDetailModal
              plugin={selectedPlugin}
              isBusy={isPluginBusy(selectedPlugin)}
              isDisabled={!isLocal}
              onToggle={(enabled) => handleToggle(selectedPlugin, enabled)}
              onInstall={() => handleInstall(selectedPlugin)}
              onUninstall={() => handleUninstall(selectedPlugin)}
              onRefresh={() => handleRefresh(selectedPlugin)}
              onStartConversation={() =>
                handleStartConversation(selectedPlugin)
              }
              onClose={() => setSelectedName(null)}
            />
          )}

          {showAddModal && (
            <AddPluginModal onClose={() => setShowAddModal(false)} />
          )}
        </div>
      </main>
    </div>
  );
}
