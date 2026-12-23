import React from "react";
import {
  useRouteError,
  isRouteErrorResponse,
  Outlet,
  useLocation,
} from "react-router";
import { useTranslation } from "react-i18next";
import { I18nKey } from "#/i18n/declaration";
import i18n from "#/i18n";
import { useConfig } from "#/hooks/query/use-config";
import { Sidebar } from "#/components/features/sidebar/sidebar";
import { SidebarMobileNavProvider } from "#/components/features/sidebar/sidebar-mobile-nav-context";
import { SidebarMobileMenuBar } from "#/components/features/sidebar/sidebar-mobile-menu-bar";
import { useSettings } from "#/hooks/query/use-settings";
import { useHarnessMigration } from "#/hooks/use-harness-migration";
import { useEnsureActiveProfile } from "#/hooks/use-ensure-active-profile";
import { useDocumentLanguage } from "#/hooks/use-document-language";
import { useSyncTelemetryConsent } from "#/hooks/use-sync-telemetry-consent";
import { useSyncAutomationTelemetryConsent } from "#/hooks/use-sync-automation-telemetry-consent";

import { useTelemetryIdentity } from "#/hooks/use-telemetry-identity";
import { LoadingSpinner } from "#/components/shared/loading-spinner";
import { isConversationPagePath } from "#/utils/mobile-section-nav";
import { useAppTitle } from "#/hooks/use-app-title";
import { ReactRouterNavigationProvider } from "./react-router-navigation-provider";
import { OnboardingHost } from "#/components/features/onboarding";
import { CommandMenuHost } from "#/components/features/command-menu/command-menu-host";
import { TutorialHost } from "#/components/features/tutorial";
import { ConnectionSyncSentinel } from "#/components/features/environment/connection-sync-sentinel";
import { useConversationArchiveSync } from "#/hooks/use-conversation-archive-sync";
import { useLlmProfileSync } from "#/hooks/use-llm-profile-sync";
import { useBotBackground } from "#/hooks/use-bot-background";
import { useOutletScroll } from "#/hooks/use-outlet-scroll";
import { useGithubSelfHeal } from "#/hooks/use-github-self-heal";

const EnvironmentSwitchOverlay = React.lazy(
  () => import("#/components/features/backends/environment-switch-overlay"),
);
const AlertBanner = React.lazy(() =>
  import("#/components/features/alerts/alert-banner").then((m) => ({
    default: m.AlertBanner,
  })),
);
// Lazy like the other always-mounted overlays: the dock carries the connector
// registry and its logo set, which no other route needs on first paint.
const OnboardingDock = React.lazy(() =>
  import("#/components/features/environment/copilot/onboarding-dock").then(
    (m) => ({ default: m.OnboardingDock }),
  ),
);

const BotCompanion = React.lazy(() =>
  import("#/components/features/bots/bot-companion").then((m) => ({
    default: m.BotCompanion,
  })),
);
const StorageFullBanner = React.lazy(() =>
  import("#/components/features/alerts/storage-full-banner").then((m) => ({
    default: m.StorageFullBanner,
  })),
);
const ConnectionHealthBanner = React.lazy(() =>
  import("#/components/features/environment/connection-health-banner").then(
    (m) => ({ default: m.ConnectionHealthBanner }),
  ),
);

export function ErrorBoundary() {
  const error = useRouteError();
  const { t } = useTranslation("openhands");

  if (isRouteErrorResponse(error)) {
    return (
      <div>
        <h1>{error.status}</h1>
        <p>{error.statusText}</p>
        <pre>
          {error.data instanceof Object
            ? JSON.stringify(error.data)
            : error.data}
        </pre>
      </div>
    );
  }
  if (error instanceof Error) {
    return (
      <div>
        <h1>{t(I18nKey.ERROR$GENERIC)}</h1>
        <pre>{error.message}</pre>
      </div>
    );
  }

  return (
    <div>
      <h1>{t(I18nKey.ERROR$UNKNOWN)}</h1>
    </div>
  );
}

/** Needs the navigation context, so it cannot be a hook call in MainApp. */
function BotBackground() {
  useBotBackground();
  return null;
}

/** Same: outside the provider every path reads "/" and navigate does nothing. */
function GithubSelfHeal() {
  useGithubSelfHeal();
  return null;
}

export default function MainApp() {
  const location = useLocation();
  const outletScroll = useOutletScroll();
  const appTitle = useAppTitle();
  const { data: settings } = useSettings();
  const config = useConfig();

  useSyncAutomationTelemetryConsent();
  useHarnessMigration(settings);

  useSyncTelemetryConsent();
  useTelemetryIdentity();
  // Local-mode policy: keep a profile active so a usable LLM is always selected.
  useEnsureActiveProfile();
  // Mirror the resolved language onto <html lang> for assistive technology.
  useDocumentLanguage();
  // Chats of this agent-server are indexed and archived per user so the
  // user's other environments (laptop, production) list and open them.
  useConversationArchiveSync();
  // Saved LLM profiles (keys encrypted in the user vault) follow the user.
  useLlmProfileSync();

  React.useEffect(() => {
    if (settings?.language) {
      i18n.changeLanguage(settings.language);
    }
  }, [settings?.language]);

  if (config.isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-base">
        <LoadingSpinner size="large" />
      </div>
    );
  }

  // Conversation + full-screen panel routes put the mobile menu control in the
  // chat / panel header; omit the extra top row so we don't duplicate chrome.
  const hideMobileSidebarMenuBar = isConversationPagePath(location.pathname);

  return (
    <ReactRouterNavigationProvider>
      <SidebarMobileNavProvider>
        <div
          data-testid="root-layout"
          className="h-screen lg:min-w-5xl flex flex-col md:flex-row bg-base neo-shell-wash overflow-hidden p-0"
        >
          <title>{appTitle}</title>
          <Sidebar />

          <div className="flex min-h-0 flex-col w-full min-w-0 h-full gap-3">
            {!hideMobileSidebarMenuBar ? <SidebarMobileMenuBar /> : null}
            {config.data &&
              (config.data.maintenance_start_time ||
                (config.data.faulty_models &&
                  config.data.faulty_models.length > 0) ||
                config.data.error_message) && (
                <React.Suspense fallback={null}>
                  <AlertBanner
                    maintenanceStartTime={config.data.maintenance_start_time}
                    faultyModels={config.data.faulty_models}
                    errorMessage={config.data.error_message}
                    updatedAt={config.data.updated_at}
                  />
                </React.Suspense>
              )}
            <React.Suspense fallback={null}>
              <StorageFullBanner />
              <ConnectionHealthBanner />
            </React.Suspense>
            <div
              id="root-outlet"
              ref={outletScroll.ref}
              onScroll={outletScroll.onScroll}
              className="relative flex-1 overflow-auto px-0 custom-scrollbar"
            >
              <Outlet />
            </div>
          </div>
        </div>
        <React.Suspense fallback={null}>
          <EnvironmentSwitchOverlay />
          <OnboardingDock />
          <BotCompanion />
        </React.Suspense>
        <CommandMenuHost />
        <BotBackground />
        <GithubSelfHeal />
        <ConnectionSyncSentinel />
        <OnboardingHost />
        <TutorialHost />
      </SidebarMobileNavProvider>
    </ReactRouterNavigationProvider>
  );
}
