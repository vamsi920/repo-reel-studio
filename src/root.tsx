import {
  Links,
  LinksFunction,
  Meta,
  MetaFunction,
  Outlet,
  Scripts,
  ScrollRestoration,
  useLocation,
  useNavigate,
  useNavigation as useRouterNavigation,
} from "react-router";
import "./tailwind.css";
import "./index.css";
import "./styles/neo-tokens.css";
import "./styles/neo-design-system.css";
import React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Toaster } from "react-hot-toast";
import {
  clearCachedAgentServerInfo,
  isAgentServerUnavailableError,
  isAgentServerUnreachableError,
  isAgentServerAuthError,
  isSdkHttpStatusError,
} from "#/api/agent-server-compatibility";
import {
  getLockedCloudAuthMode,
  getLockedCloudHost,
  isAuthRequiredAndMissing,
  isSameCloudHost,
  usesUserSessions,
} from "#/api/agent-server-config";
import {
  authenticateWithMainAppCookie,
  redirectToMainAppLogin,
  shouldUseMainAppCookieAuth,
} from "#/api/main-app-auth";
import { getEffectiveLocalBackend } from "#/api/backend-registry/active-store";
import { useActiveBackendContext } from "#/contexts/active-backend-context";
import {
  isCloudBackendApiKeyOrNetworkHealthError,
  isCloudBackendLoggedOutHealthError,
  useBackendsHealth,
} from "#/hooks/query/use-backends-health";
import { TOAST_OPTIONS } from "#/utils/custom-toast-handlers";
import { LoadingSpinner } from "#/components/shared/loading-spinner";
import { useConfig } from "#/hooks/query/use-config";
import { QUERY_KEYS } from "#/hooks/query/query-keys";
import { AgentServerUIRoot } from "#/components/providers";
import { DefaultTelemetryConsent } from "#/components/features/analytics/default-telemetry-consent";
import { buildAgentCanvasPath } from "#/utils/base-path";
import { isDesktopApp } from "#/utils/utils";
import { useOnboardingCompletion } from "#/components/features/onboarding/use-onboarding-completion";
import { useSeedGeminiDefaultProfile } from "#/hooks/use-seed-gemini-default-profile";
import { useModelRoutingSync } from "#/hooks/use-model-routing-sync";
import { useCloudStateSync } from "#/hooks/use-cloud-state-sync";
import { NavigationProvider } from "#/context/navigation-context";
import {
  applyColorTheme,
  readPersistedColorTheme,
} from "#/themes/color-themes";
import { isSupabaseConfigured } from "#/lib/data-platform/client";
import { useSupabaseSession } from "#/hooks/query/use-supabase-session";
import { rememberPostLoginPath } from "#/lib/teams/invites";
import { useTranslation } from "react-i18next";
import { I18nKey } from "#/i18n/declaration";
import { useApplyAppearance } from "#/hooks/use-appearance";
import {
  BOTS_PAGE_PATH as MEET_BOTS_PATH,
  signedOutDestination,
} from "#/components/features/landing/bots-page-copy";

/**
 * Drives light/dark: resolves the persisted appearance (or the OS setting),
 * applies the dark ramp to the scope roots, and feeds `AgentServerUIRoot`
 * the HeroUI theme class.
 */
function ThemedRoot({ children }: { children: React.ReactNode }) {
  const appearance = useApplyAppearance();
  return (
    <AgentServerUIRoot contentClassName="min-h-screen" theme={appearance}>
      {children}
    </AgentServerUIRoot>
  );
}

/** Applies the persisted color-theme palette to document.body on mount. */
function ColorThemeApplier() {
  React.useEffect(() => {
    applyColorTheme(readPersistedColorTheme());
  }, []);
  return null;
}

// Only rendered when the active backend is unreachable; keep the modal out of
// the default root graph.
const ManageBackendsModal = React.lazy(() =>
  import("#/components/features/backends/manage-backends-modal").then((m) => ({
    default: m.ManageBackendsModal,
  })),
);

// Rendered when the backend returns 401 (public mode — user must paste key).
const ApiKeyEntryScreen = React.lazy(
  () => import("#/components/features/backends/api-key-entry-screen"),
);

// Rendered only for first-run public/frontend-only bootstraps; keep the
// onboarding flow out of the root bundle until this rare gate is active.
const OnboardingModal = React.lazy(() =>
  import("#/components/features/onboarding/onboarding-modal").then((m) => ({
    default: m.OnboardingModal,
  })),
);

// Rendered for first-run in locked-to-Cloud mode; shows Cloud login directly
// without the onboarding progress bars.
const BackendFormModal = React.lazy(() =>
  import("#/components/features/backends/backend-form-modal").then((m) => ({
    default: m.BackendFormModal,
  })),
);

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <Meta />
        <Links />
      </head>
      <body data-agent-server-ui="" className="m-0">
        <ThemedRoot>
          <ColorThemeApplier />
          {children}
          <Toaster toastOptions={TOAST_OPTIONS} />
          <div id="modal-portal-exit" />
        </ThemedRoot>
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

/**
 * Prerendered into the static index.html (ssr: false), so something is on
 * screen while the app bundle downloads and boots instead of a blank page for
 * the first one to two seconds. Kept free of theme surfaces: the prerendered
 * shell carries the default theme tokens before the user's appearance applies.
 */
export function HydrateFallback() {
  return (
    <div
      data-testid="app-boot-loading"
      className="flex min-h-screen items-center justify-center"
    >
      <LoadingSpinner size="large" />
    </div>
  );
}

function AgentServerBootstrapLoading() {
  return (
    <main className="min-h-screen bg-base px-6 py-10 text-white">
      <div className="mx-auto flex min-h-screen max-w-6xl items-center justify-center">
        <div className="rounded-3xl border border-white/10 bg-base/80 px-8 py-10 shadow-2xl">
          <LoadingSpinner size="large" />
        </div>
      </div>
    </main>
  );
}

/**
 * When the active backend is unreachable, the rest of the app cannot
 * render (most queries chain off of `/server_info`). Drop a minimal
 * placeholder behind the Manage Backends modal so the user can edit,
 * add, or pick another backend right away.
 */
function MissingAgentServerScreen() {
  const queryClient = useQueryClient();

  // The modal is the no-backend gate. Selecting or adding a reachable
  // backend must re-run the /server_info probe; otherwise the app stays
  // behind the recovery screen because the failed bootstrap query will not
  // re-fire on its own. Re-fetch only when a backend now exists.
  const handleClose = React.useCallback(() => {
    if (getEffectiveLocalBackend()) {
      clearCachedAgentServerInfo();
      void queryClient.invalidateQueries({
        queryKey: QUERY_KEYS.WEB_CLIENT_CONFIG,
      });
    }
  }, [queryClient]);

  return (
    <main
      data-testid="agent-server-onboarding-screen"
      className="min-h-screen bg-base"
    >
      <React.Suspense fallback={null}>
        <ManageBackendsModal onClose={handleClose} recoveryMode />
      </React.Suspense>
    </main>
  );
}

/**
 * The configured server is not answering right now. That is nearly always a
 * restart or a short network drop, so wait for it calmly: `useConfig` keeps
 * asking and the app opens by itself. Changing backends stays one click away.
 */
function ReconnectingScreen() {
  const { t } = useTranslation("openhands");
  const [managing, setManaging] = React.useState(false);
  const closeManaging = React.useCallback(() => {
    clearCachedAgentServerInfo();
    setManaging(false);
  }, []);

  return (
    <main
      data-testid="agent-server-reconnecting-screen"
      className="flex min-h-screen items-center justify-center bg-base px-6"
    >
      <div
        role="status"
        className="flex max-w-sm flex-col items-center gap-3 text-center"
      >
        <LoadingSpinner size="large" />
        <h1 className="mt-3 text-lg font-semibold text-[var(--oh-foreground)]">
          {t(I18nKey.BACKEND$RECONNECTING_TITLE)}
        </h1>
        <p className="text-sm text-[var(--oh-muted)]">
          {t(I18nKey.BACKEND$RECONNECTING_BODY)}
        </p>
        <button
          type="button"
          data-testid="reconnecting-manage-backends"
          onClick={() => setManaging(true)}
          className="mt-2 text-sm text-[var(--oh-muted)] underline underline-offset-4 hover:text-[var(--oh-foreground)]"
        >
          {t(I18nKey.BACKEND$MANAGE_TITLE)}
        </button>
      </div>
      {managing ? (
        <React.Suspense fallback={null}>
          <ManageBackendsModal onClose={closeManaging} />
        </React.Suspense>
      ) : null}
    </main>
  );
}

function FirstRunOnboardingScreen({ onClose }: { onClose: () => void }) {
  const location = useLocation();
  const navigate = useNavigate();
  const routerNavigation = useRouterNavigation();
  const conversationId =
    location.pathname.match(/^\/conversations\/([^/]+)/)?.[1] ?? null;
  const navigationValue = React.useMemo(
    () => ({
      currentPath: location.pathname,
      search: location.search,
      conversationId,
      isNavigating: Boolean(routerNavigation.location),
      navigate: (to: string, options?: { replace?: boolean }) =>
        navigate(to, options),
    }),
    [
      conversationId,
      location.pathname,
      location.search,
      navigate,
      routerNavigation.location,
    ],
  );

  const lockedCloudHost = getLockedCloudHost();
  const isLockedToCloud = lockedCloudHost !== null;

  // In locked-to-Cloud mode, show the Add Backend modal directly with Cloud
  // login, instead of the full onboarding flow with progress bars. This
  // matches the UX expectation for canvas.openhands.dev where Cloud is the
  // only backend option.
  if (isLockedToCloud) {
    return (
      <main
        data-testid="first-run-onboarding-screen"
        className="min-h-screen bg-base"
      >
        <React.Suspense fallback={<AgentServerBootstrapLoading />}>
          <BackendFormModal
            mode="add"
            onClose={onClose}
            source="manage_backends_modal"
            hideCloseButton
          />
        </React.Suspense>
      </main>
    );
  }

  return (
    <main
      data-testid="first-run-onboarding-screen"
      className="min-h-screen bg-base"
    >
      <NavigationProvider value={navigationValue}>
        <React.Suspense fallback={<AgentServerBootstrapLoading />}>
          <OnboardingModal onClose={onClose} />
        </React.Suspense>
      </NavigationProvider>
    </main>
  );
}

export const links: LinksFunction = () => [
  {
    rel: "icon",
    type: "image/svg+xml",
    href: buildAgentCanvasPath("/favicon.svg"),
  },
  {
    rel: "icon",
    type: "image/png",
    sizes: "32x32",
    href: buildAgentCanvasPath("/favicon-32x32.png"),
  },
  {
    rel: "icon",
    type: "image/png",
    sizes: "16x16",
    href: buildAgentCanvasPath("/favicon-16x16.png"),
  },
  {
    rel: "apple-touch-icon",
    sizes: "180x180",
    href: buildAgentCanvasPath("/apple-touch-icon.png"),
  },
  {
    rel: "mask-icon",
    href: buildAgentCanvasPath("/safari-pinned-tab.svg"),
    color: "#0b81b7",
  },
  {
    rel: "manifest",
    href: buildAgentCanvasPath("/site.webmanifest"),
  },
];

export const meta: MetaFunction = () => [
  { title: "Neo — Your digital developer" },
  {
    name: "description",
    content:
      "Neo is a digital developer for enterprise teams: it learns your codebase, builds features, fixes bugs, writes tests, modernizes legacy apps and runs routine engineering work — governed, audited and approved by you.",
  },
  { name: "theme-color", content: "#0b81b7" },
  { name: "msapplication-TileColor", content: "#0b81b7" },
  {
    name: "msapplication-config",
    content: buildAgentCanvasPath("/browserconfig.xml"),
  },
];

export default function App() {
  // The marketing page ("/") is fully standalone — no backend/auth/
  // onboarding state required to render it. All the gating below exists to
  // get a user into a *working console*, which the welcome page never needs;
  // gating it would mean a backend hiccup blocks the marketing page too.
  // Hooks below still run unconditionally (rules of hooks) but their
  // `enabled` flags account for this so they don't fire pointless queries.
  const location = useLocation();
  const navigate = useNavigate();
  const isWelcomePage = location.pathname === "/";
  // Public marketing pages share the welcome page's standalone treatment.
  const isMarketingPage = isWelcomePage || location.pathname === MEET_BOTS_PATH;

  // The landing page is web-only. Inside the desktop app "/" means "open the
  // console" (the shell itself opens /conversations; this covers in-app links
  // back to the root and deep links).
  React.useEffect(() => {
    if (isWelcomePage && isDesktopApp()) {
      navigate("/conversations", { replace: true });
    }
  }, [isWelcomePage, navigate]);
  // /reset-password is reached from an emailed link before any session the
  // rest of the app expects exists -- same standalone treatment as /login.
  const isStandaloneAuthPage =
    location.pathname === "/login" ||
    location.pathname === "/logout" ||
    location.pathname === "/reset-password";
  const { status: supabaseSessionStatus } = useSupabaseSession();

  // Flag-based gate: in public mode (VITE_AUTH_REQUIRED=true) with no
  // session key yet, show the auth screen immediately — no network
  // round-trip needed.
  //
  // `isAuthRequiredAndMissing()` only checks for a *baked-in* session
  // key (env var / window global). In public mode the baked key is
  // intentionally absent — the user enters it through the auth screen,
  // which persists it to the backend registry (localStorage). After a
  // reload the baked key is still null, but the registry has the key.
  // So: skip the instant gate when a registered backend already carries
  // an API key — let the normal /server_info probe validate it instead.
  const bakedKeyMissing = isAuthRequiredAndMissing();
  const hasRegisteredKey = Boolean(getEffectiveLocalBackend()?.apiKey);
  const authMissing = bakedKeyMissing && !hasRegisteredKey;
  const { active } = useActiveBackendContext();
  // In locked-to-Cloud mode the only valid backend is a Cloud backend whose
  // host matches the configured locked Cloud host. A missing backend, a stale
  // Local backend (e.g. one persisted from a previous non-locked session), or
  // a Cloud backend pointing at a *different* host must all trigger first-run
  // onboarding instead of the Manage Backends recovery modal — the onboarding
  // flow owns the Cloud login that replaces the stale backend.
  const lockedCloudHost = getLockedCloudHost();
  const lockedCloudAuthMode = getLockedCloudAuthMode();
  const isLockedToCloud = lockedCloudHost !== null;
  // True only when the active backend IS the configured locked Cloud host
  // (normalized comparison so trailing slash / case / protocol differences
  // don't cause false negatives). This is the single signal the locked-mode
  // gates key off of: a reachable stale Local backend or a Cloud backend on
  // another host must never be treated as the locked backend.
  const isActiveLockedCloudBackend =
    isLockedToCloud &&
    active.backend.kind === "cloud" &&
    isSameCloudHost(active.backend.host, lockedCloudHost);
  const { isCompleted: onboardingCompleted, markCompleted } =
    useOnboardingCompletion();
  // Always mounted (unlike root-layout, which first-run onboarding gates
  // out): seed a default Gemini profile from VITE_GEMINI_API_KEY so a real
  // LLM is active before/regardless of the onboarding wizard's own choices.
  useSeedGeminiDefaultProfile();
  // Model routing (Auto mode) reads profiles/preferences from a store
  // snapshot so the WebSocket fallback path and KT calls can route too.
  useModelRoutingSync();
  // Studio projects, chat metadata and recent repos follow the user across
  // browsers, localhost and production (Supabase user_app_state).
  useCloudStateSync();

  // In locked-to-Cloud mode the `openhands-onboarded` localStorage flag is
  // not trustworthy: it may have been set during a previous non-locked
  // session on the same origin, and origin-scoped localStorage cannot tell
  // the two deployments apart. So when the active backend is not the locked
  // Cloud host we ignore the completion flag and force first-run onboarding
  // (which owns the Cloud login). A stale completion flag must never strand
  // the user on the Manage Backends recovery modal ("Add Backend") in locked
  // mode.
  //
  // Once the active backend IS the locked Cloud host, a Cloud login that
  // just succeeded (markCompleted fired via the onboarding modal's onClose)
  // must hide first-run onboarding immediately. Treating
  // `onboardingCompleted` as authoritative once the locked Cloud backend is
  // active suppresses reopen flicker. (The flag is only honored when the
  // active backend really is the locked Cloud host, so the stale-flag bypass
  // concerns above don't apply here.)
  const shouldCheckMainAppAuth = shouldUseMainAppCookieAuth();
  const showFirstRunOnboarding = isLockedToCloud
    ? !shouldCheckMainAppAuth &&
      (!isActiveLockedCloudBackend ||
        (lockedCloudAuthMode !== "cookie" && !onboardingCompleted))
    : !onboardingCompleted;
  // Only the locked-to-Cloud case needs a full-page takeover (it owns the
  // Cloud login, and there may not be any usable local backend to render the
  // app shell against yet). In the normal local-backend case, don't blank out
  // the whole app for onboarding — the sidebar/shell renders as usual and
  // OnboardingHost (mounted inside HomeScreen, under the same shell) shows
  // the same modal on top of it, keeping the sidebar visible the whole time.
  const showFirstRunOnboardingBlocking =
    showFirstRunOnboarding && isLockedToCloud;
  const mainAppAuth = useQuery({
    queryKey: QUERY_KEYS.MAIN_APP_COOKIE_AUTH,
    queryFn: authenticateWithMainAppCookie,
    enabled: shouldCheckMainAppAuth && !showFirstRunOnboardingBlocking,
    retry: false,
    staleTime: 1000 * 60 * 5,
    meta: { disableToast: true },
  });
  const waitingForMainAppAuth =
    shouldCheckMainAppAuth &&
    !showFirstRunOnboardingBlocking &&
    mainAppAuth.isPending &&
    !mainAppAuth.isError;
  const redirectingToMainAppLogin =
    shouldCheckMainAppAuth && mainAppAuth.data === false;
  const mainAppAuthAllowsBackendQueries =
    !shouldCheckMainAppAuth || mainAppAuth.data === true || mainAppAuth.isError;

  React.useEffect(() => {
    if (redirectingToMainAppLogin) redirectToMainAppLogin();
  }, [redirectingToMainAppLogin]);

  // Everything except the marketing page and the standalone auth pages
  // (/login, /reset-password) requires a real (non-anonymous) Supabase
  // session once Supabase is configured -- an
  // anonymous-only session (the silent per-browser bootstrap) does not
  // count as signed in. Skipped entirely when Supabase isn't configured so
  // local dev/tests without those env vars are unaffected.
  const requiresSupabaseSession =
    isSupabaseConfigured && !isMarketingPage && !isStandaloneAuthPage;
  const supabaseSessionMissing =
    requiresSupabaseSession &&
    (supabaseSessionStatus === "none" || supabaseSessionStatus === "anonymous");

  React.useEffect(() => {
    if (!supabaseSessionMissing) return;
    // Someone following a link (an invitation, a shared conversation) before
    // signing in comes back to it afterwards instead of the home screen.
    rememberPostLoginPath(location.pathname, location.search);
    navigate(signedOutDestination(location.pathname), { replace: true });
  }, [supabaseSessionMissing, navigate, location.pathname, location.search]);

  // On the hosted site the server only answers signed-in people, so nothing
  // is asked before the sign-in is known.
  const waitingForSession =
    requiresSupabaseSession && supabaseSessionStatus !== "real";
  // The sign-in pages open without a session, but the hosted server has
  // nothing to tell someone who is not signed in: asking only earns a 401.
  const hostedAndSignedOut =
    usesUserSessions() && supabaseSessionStatus !== "real";

  // Skip the /server_info probe entirely when we already know auth is
  // required and missing — it would just 401 and waste time. Also keep the
  // root bootstrap quiet while the locked-Cloud first-run modal owns backend
  // collection; its onboarding steps issue their own backend-specific queries.
  const config = useConfig({
    enabled:
      !isMarketingPage &&
      !waitingForSession &&
      !hostedAndSignedOut &&
      !authMissing &&
      !showFirstRunOnboardingBlocking &&
      mainAppAuthAllowsBackendQueries,
  });
  // The browser thinks it is signed in but the server refuses the sign-in
  // (ended elsewhere, or the account is gone). Signing out fixes it; asking
  // for a server key, which nobody has here, would not.
  // Only a page that needs the sign-in may end it: elsewhere a late refusal
  // would wipe a half-typed sign-in form or end a password reset.
  const signInRefused =
    usesUserSessions() &&
    requiresSupabaseSession &&
    supabaseSessionStatus === "real" &&
    isSdkHttpStatusError(config.error, 401);
  React.useEffect(() => {
    if (signInRefused) navigate("/logout", { replace: true });
  }, [signInRefused, navigate]);
  const activeCloudHealth = useBackendsHealth(
    !isMarketingPage &&
      active.backend.kind === "cloud" &&
      mainAppAuthAllowsBackendQueries
      ? [active.backend]
      : [],
  )[active.backend.id];
  const activeCloudLoggedOut =
    active.backend.kind === "cloud" &&
    activeCloudHealth?.isConnected === false &&
    isCloudBackendLoggedOutHealthError(activeCloudHealth.lastError);
  // A cloud backend the health probe has given up on (disabled after repeated
  // CORS/network failures) is unreachable from this origin — most commonly a
  // self-hosted OHE that doesn't allow this frontend's origin. Route to the
  // same recovery screen as a logged-out backend so the user sees the real
  // connectivity error, not a misleading "LLM not configured" home page.
  const activeCloudUnreachable =
    active.backend.kind === "cloud" &&
    activeCloudHealth?.disabled === true &&
    isCloudBackendApiKeyOrNetworkHealthError(activeCloudHealth.lastError);

  if (isMarketingPage || isStandaloneAuthPage) {
    return <Outlet />;
  }

  if (
    requiresSupabaseSession &&
    (supabaseSessionStatus === "loading" || supabaseSessionMissing)
  ) {
    return <AgentServerBootstrapLoading />;
  }

  if (showFirstRunOnboardingBlocking) {
    return (
      <>
        <FirstRunOnboardingScreen onClose={markCompleted} />
        <DefaultTelemetryConsent />
      </>
    );
  }

  if (waitingForMainAppAuth || redirectingToMainAppLogin || signInRefused) {
    return <AgentServerBootstrapLoading />;
  }

  // No key at all after onboarding was skipped/completed → auth screen.
  // Stale key → /server_info 401 → auth screen (public mode only).
  if (authMissing || isAgentServerAuthError(config.error)) {
    return (
      <React.Suspense fallback={<AgentServerBootstrapLoading />}>
        <ApiKeyEntryScreen />
      </React.Suspense>
    );
  }

  if (config.isPending && isAgentServerUnreachableError(config.failureReason)) {
    return <ReconnectingScreen />;
  }

  if (config.isPending || config.isLoading) {
    return <AgentServerBootstrapLoading />;
  }

  if (
    activeCloudLoggedOut ||
    activeCloudUnreachable ||
    isAgentServerUnavailableError(config.error)
  ) {
    return <MissingAgentServerScreen />;
  }

  return (
    <>
      <Outlet />
      <DefaultTelemetryConsent />
    </>
  );
}
