import React from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import { RefreshCw, Search } from "lucide-react";
import { I18nKey } from "#/i18n/declaration";
import { CAPABILITIES } from "#/lib/environment/types/capability";
import type {
  Capability,
  ConnectorManifest,
} from "#/lib/environment/types/capability";
import {
  CONNECTOR_MANIFESTS,
  filterByResidency,
  filterForAirGap,
  secretFieldNames,
  getConnectorManifest,
} from "#/lib/environment/registry";
import { CAPABILITY_LABEL_KEY } from "#/lib/environment/display";
import { useConnections } from "#/hooks/query/use-connections";
import { ENVIRONMENT_QUERY_KEYS } from "#/hooks/query/query-keys";
import { useEnvironmentProfile } from "#/hooks/query/use-environment-profile";
import { invalidateConnectionCaches } from "#/lib/environment/invalidate-connection-caches";
import { consumeOAuthReceiptOnce } from "#/lib/environment/oauth-receipt-guard";
import {
  oauthConfigFor,
  reconnectKind,
} from "#/lib/environment/connection-health";
import { isSupabaseConfigured } from "#/lib/data-platform/client";
import {
  EnvironmentService,
  EnvironmentServiceError,
} from "#/api/environment-service/environment-service.api";
import type { ConnectionRecord } from "#/lib/data-platform/repositories/connections-repository";
import {
  displayErrorToast,
  displaySuccessToast,
} from "#/utils/custom-toast-handlers";
import { ConnectorCard } from "#/components/features/environment/connections/connector-card";
import { ConnectionActivity } from "#/components/features/environment/connections/connection-activity";
import { ConnectionForm } from "#/components/features/environment/connections/connection-form";
import { ProbeResultPanel } from "#/components/features/environment/shared/probe-result-panel";
import type { ProbeResult } from "#/lib/environment/types/probe";
import type { ConnectorFormValues } from "#/lib/environment/validation";

function EnvironmentConnectionsScreen() {
  const { t } = useTranslation("openhands");
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    data: connections,
    isPending: connectionsPending,
    isOrgError,
  } = useConnections();
  const { data: profile } = useEnvironmentProfile();

  const retryOrgResolution = React.useCallback(() => {
    void queryClient.invalidateQueries({
      queryKey: ENVIRONMENT_QUERY_KEYS.orgId(),
    });
  }, [queryClient]);

  const [search, setSearch] = React.useState("");
  const [activeManifest, setActiveManifest] =
    React.useState<ConnectorManifest | null>(null);
  const [busyProvider, setBusyProvider] = React.useState<string | null>(null);
  const [lastProbe, setLastProbe] = React.useState<ProbeResult | null>(null);
  const formPanelRef = React.useRef<HTMLElement | null>(null);

  // The form panel always renders at a fixed spot near the top of the page,
  // not next to the card that was clicked. On a long catalog scroll (most
  // categories, most of the time) that leaves it off-screen, so "Connect"
  // looks like it did nothing unless the panel is brought into view itself.
  React.useEffect(() => {
    if (!activeManifest) return;
    formPanelRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
    formPanelRef.current?.focus();
  }, [activeManifest]);

  // The OAuth callback bounces back here with a result in the query string,
  // matching how connections-settings.tsx already handles ?connected=/?error=.
  React.useEffect(() => {
    const connected = searchParams.get("connected");
    const error = searchParams.get("error");
    if (!connected && !error) return;

    const next = new URLSearchParams(searchParams);
    next.delete("connected");
    next.delete("error");
    setSearchParams(next, { replace: true });

    // StrictMode double-invokes this effect before the param strip above
    // takes effect, which would otherwise toast and invalidate twice.
    const guardKey = `environment-connections:${connected ?? error}`;
    if (!consumeOAuthReceiptOnce(guardKey)) return;

    if (connected) {
      displaySuccessToast(t(I18nKey.ENVIRONMENT$STATUS_OK));
      void invalidateConnectionCaches(queryClient);
    }
    if (error) displayErrorToast(error);
  }, [searchParams, setSearchParams, queryClient, t]);

  const visibleManifests = React.useMemo(() => {
    let manifests = CONNECTOR_MANIFESTS;
    // Residency and air-gap are exclusions, not warnings: a provider that
    // cannot legally or physically serve this deployment should not be
    // offered at all.
    manifests = filterByResidency(manifests, profile?.policy.dataResidency);
    if (profile?.mode === "air-gapped") manifests = filterForAirGap(manifests);
    if (!search.trim()) return manifests;
    const needle = search.trim().toLowerCase();
    return manifests.filter(
      (manifest) =>
        manifest.id.includes(needle) ||
        t(manifest.nameKey).toLowerCase().includes(needle) ||
        t(manifest.descriptionKey).toLowerCase().includes(needle),
    );
  }, [profile, search, t]);

  const connectionFor = React.useCallback(
    (manifest: ConnectorManifest) =>
      connections?.find(
        (connection) =>
          connection.providerId === manifest.id &&
          connection.instanceKey === "default",
      ),
    [connections],
  );

  const handleConnect = React.useCallback(
    async (manifest: ConnectorManifest) => {
      // OAuth providers with nothing to fill in go straight to the redirect;
      // everything else needs the form first.
      if (manifest.oauth && manifest.fields.length === 0) {
        setBusyProvider(manifest.id);
        try {
          const { authorizeUrl } = await EnvironmentService.startOAuth({
            capability: manifest.capability,
            providerId: manifest.id,
            returnTo: "/environment/connections",
          });
          window.location.href = authorizeUrl;
        } catch (error) {
          displayErrorToast(
            error instanceof EnvironmentServiceError
              ? error.message
              : t(I18nKey.ENVIRONMENT$ERROR_SAVE),
          );
          setBusyProvider(null);
        }
        return;
      }
      setActiveManifest(manifest);
      setLastProbe(null);
    },
    [t],
  );

  const handleReconnect = React.useCallback(
    async (connection: ConnectionRecord) => {
      const manifest = getConnectorManifest(connection.providerId);
      if (!manifest) return;
      if (reconnectKind(manifest) === "form") {
        // Token-based connectors: the old secret is dead, so ask for a new
        // one through the same form used to connect.
        setActiveManifest(manifest);
        setLastProbe(null);
        return;
      }
      setBusyProvider(manifest.id);
      try {
        const { authorizeUrl } = await EnvironmentService.startOAuth({
          capability: manifest.capability,
          providerId: manifest.id,
          instanceKey: connection.instanceKey,
          config: oauthConfigFor(connection),
          returnTo: "/environment/connections",
        });
        window.location.href = authorizeUrl;
      } catch (error) {
        displayErrorToast(
          error instanceof EnvironmentServiceError
            ? error.message
            : t(I18nKey.ENVIRONMENT$ERROR_SAVE),
        );
        setBusyProvider(null);
      }
    },
    [t],
  );

  const handleSubmit = React.useCallback(
    async (manifest: ConnectorManifest, values: ConnectorFormValues) => {
      setBusyProvider(manifest.id);
      try {
        const secretNames = new Set(secretFieldNames(manifest));
        const credentials: ConnectorFormValues = {};
        const config: Record<string, string> = {};
        for (const [name, value] of Object.entries(values)) {
          if (!value) continue;
          if (secretNames.has(name)) credentials[name] = value;
          else config[name] = value;
        }

        if (manifest.oauth) {
          // Host-override OAuth providers collect their host first, then
          // redirect -- the authorize URL cannot be built without it.
          const { authorizeUrl } = await EnvironmentService.startOAuth({
            capability: manifest.capability,
            providerId: manifest.id,
            config,
            returnTo: "/environment/connections",
          });
          window.location.href = authorizeUrl;
          return;
        }

        const receipt = await EnvironmentService.setCredentials({
          capability: manifest.capability,
          providerId: manifest.id,
          config,
          credentials,
        });
        setLastProbe(receipt.probe ?? null);
        // The Edge Function always saves the record and always runs the
        // verification probe, but a saved record is not the same thing as a
        // working one: `receipt.probe.ok` is false whenever the credential
        // itself was rejected (bad key, unreachable host, ...). Closing the
        // form and announcing "Connection verified" regardless of that told
        // the user their bad credential worked, with the actual failure
        // detail visible only in the probe panel they had no reason left to
        // look at. Only declare success, and only clear the form, once the
        // probe agrees.
        if (receipt.probe?.ok) {
          setActiveManifest(null);
          displaySuccessToast(t(I18nKey.ENVIRONMENT$RECEIPT_TITLE));
        } else {
          displayErrorToast(t(I18nKey.ENVIRONMENT$ERROR_PROBE));
        }
        await invalidateConnectionCaches(queryClient);
      } catch (error) {
        displayErrorToast(
          error instanceof EnvironmentServiceError
            ? error.message
            : t(I18nKey.ENVIRONMENT$ERROR_SAVE),
        );
      } finally {
        setBusyProvider(null);
      }
    },
    [queryClient, t],
  );

  const handleTest = React.useCallback(
    async (connection: ConnectionRecord) => {
      setBusyProvider(connection.providerId);
      try {
        const result = await EnvironmentService.probeConnection(connection.id);
        setLastProbe(result);
        await invalidateConnectionCaches(queryClient);
      } catch (error) {
        displayErrorToast(
          error instanceof EnvironmentServiceError
            ? error.message
            : t(I18nKey.ENVIRONMENT$ERROR_PROBE),
        );
      } finally {
        setBusyProvider(null);
      }
    },
    [queryClient, t],
  );

  const handleDisconnect = React.useCallback(
    async (connection: ConnectionRecord) => {
      setBusyProvider(connection.providerId);
      try {
        await EnvironmentService.disconnect(connection.id);
        await invalidateConnectionCaches(queryClient);
      } catch (error) {
        displayErrorToast(
          error instanceof EnvironmentServiceError
            ? error.message
            : t(I18nKey.ENVIRONMENT$ERROR_SAVE),
        );
      } finally {
        setBusyProvider(null);
      }
    },
    [queryClient, t],
  );

  if (!isSupabaseConfigured) {
    return (
      <div
        data-testid="environment-connections-unconfigured"
        className="ame-alert ame-alert-info"
      >
        {t(I18nKey.ENVIRONMENT$SUPABASE_REQUIRED)}
      </div>
    );
  }

  return (
    <div
      data-testid="environment-connections"
      className="flex flex-col gap-5 pb-6"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-[var(--text-secondary)]">
          {t(I18nKey.ENVIRONMENT$CONNECTIONS_SUBTITLE)}
        </p>
        <label className="relative flex items-center">
          <Search
            size={14}
            aria-hidden
            className="pointer-events-none absolute left-3 text-[var(--text-tertiary)]"
          />
          <input
            type="search"
            data-testid="connector-search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t(I18nKey.ENVIRONMENT$SEARCH_PROVIDERS)}
            aria-label={t(I18nKey.ENVIRONMENT$SEARCH_PROVIDERS)}
            className="ame-input w-full min-w-[220px] pl-8!"
          />
        </label>
      </div>

      {isOrgError ? (
        // The org lookup itself failed (e.g. the INC-8 auth-timing glitch),
        // not "you have nothing connected yet" -- without this, every card
        // below rendered a plain, never-connected-looking "Connect" state
        // with no indication the real cause was a lookup failure. Mirrors
        // kt-list.tsx's KT$LOAD_ERROR banner for the equivalent case.
        <div
          data-testid="environment-connections-org-error"
          role="alert"
          className="rounded-lg border border-dashed border-[var(--error-500)] p-4 text-center text-sm text-[var(--error-500)]"
        >
          <RefreshCw className="mx-auto mb-2 size-5" aria-hidden />
          <p>{t(I18nKey.ENVIRONMENT$CONNECTIONS_LOAD_ERROR)}</p>
          <button
            type="button"
            onClick={retryOrgResolution}
            data-testid="environment-connections-org-retry"
            className="mt-3 rounded-md border border-[var(--error-500)] px-3 py-1.5 text-sm font-medium text-[var(--error-500)] hover:bg-[var(--error-bg-subtle)]"
          >
            {t(I18nKey.ENVIRONMENT$RETRY)}
          </button>
        </div>
      ) : null}

      {lastProbe ? <ProbeResultPanel result={lastProbe} /> : null}

      {activeManifest ? (
        <section
          ref={formPanelRef}
          tabIndex={-1}
          data-testid="connection-form-panel"
          className="instrument-panel ame-card flex flex-col gap-4 p-5 outline-none"
        >
          <div className="flex flex-col gap-0.5">
            <span className="ame-eyebrow">
              {t(CAPABILITY_LABEL_KEY[activeManifest.capability])}
            </span>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              {t(activeManifest.nameKey)}
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              {t(I18nKey.ENVIRONMENT$CREDENTIAL_NOTE)}
            </p>
          </div>
          <ConnectionForm
            manifest={activeManifest}
            submitting={busyProvider === activeManifest.id}
            submitLabel={t(I18nKey.ENVIRONMENT$CREDENTIAL_SUBMIT)}
            onSubmit={(values) => handleSubmit(activeManifest, values)}
            onCancel={() => setActiveManifest(null)}
          />
        </section>
      ) : null}

      {CAPABILITIES.map((capability: Capability) => {
        const manifests = visibleManifests.filter(
          (manifest) => manifest.capability === capability,
        );
        if (manifests.length === 0) return null;
        return (
          <section
            key={capability}
            data-testid={`connector-group-${capability}`}
            className="flex flex-col gap-3"
          >
            <h2 className="ame-eyebrow">
              {t(CAPABILITY_LABEL_KEY[capability])}
            </h2>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {manifests.map((manifest, index) => (
                <ConnectorCard
                  key={manifest.id}
                  manifest={manifest}
                  index={index}
                  connection={connectionFor(manifest)}
                  busy={busyProvider === manifest.id}
                  pending={connectionsPending}
                  onConnect={handleConnect}
                  onDisconnect={handleDisconnect}
                  onTest={handleTest}
                  onReconnect={handleReconnect}
                />
              ))}
            </div>
          </section>
        );
      })}

      <ConnectionActivity />

      {visibleManifests.length === 0 ? (
        <p
          data-testid="connector-no-results"
          className="text-sm text-[var(--text-secondary)]"
        >
          {t(I18nKey.ENVIRONMENT$NO_PROVIDERS)}
        </p>
      ) : null}
    </div>
  );
}

export default EnvironmentConnectionsScreen;
