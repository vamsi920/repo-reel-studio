import React from "react";
import { useTranslation } from "react-i18next";
import { CAPABILITIES } from "#/lib/environment/types/capability";
import type { Capability } from "#/lib/environment/types/capability";
import { I18nKey } from "#/i18n/declaration";
import { useEnvironmentProfile } from "#/hooks/query/use-environment-profile";
import { useEnvironmentReadiness } from "#/hooks/query/use-environment-readiness";
import { useConnections } from "#/hooks/query/use-connections";
import { isSupabaseConfigured } from "#/lib/data-platform/client";
import { useLlmProfiles } from "#/hooks/query/use-llm-profiles";
import { useSettings } from "#/hooks/query/use-settings";
import {
  DEFAULT_PROVIDER_BY_CAPABILITY,
  llmProviderOf,
} from "#/lib/environment/registry";
import { RunChecksButton } from "#/components/features/environment/shared/run-checks-button";
import type { ReadinessItem } from "#/lib/environment/types/requirements";
import { ReadinessRing } from "#/components/features/environment/overview/readiness-ring";
import { CapabilityTile } from "#/components/features/environment/overview/capability-tile";
import { BlockingIssuesPanel } from "#/components/features/environment/overview/blocking-issues-panel";
import { DeploymentModeCard } from "#/components/features/environment/overview/deployment-mode-card";
import { useOnboardingCopilotStore } from "#/stores/onboarding-copilot-store";
import { useRequirementLabel } from "#/components/features/environment/shared/requirement-label";
import {
  findConnectionForNode,
  useFixSeedConnectionContext,
} from "#/components/features/environment/shared/copilot-fix-seed";

function EnvironmentOverviewScreen() {
  const { t } = useTranslation("openhands");
  const { data: profile } = useEnvironmentProfile();
  const { data: connections } = useConnections();
  const readiness = useEnvironmentReadiness(profile ?? null);
  const { data: llmProfiles } = useLlmProfiles();
  const { data: settings } = useSettings();
  const modelInUse =
    llmProfiles?.profiles.find((p) => p.name === llmProfiles.active_profile)
      ?.model ?? settings?.llm_model;
  const openCopilot = useOnboardingCopilotStore((state) => state.openWithSeed);
  const labelFor = useRequirementLabel();
  const connectionContextFor = useFixSeedConnectionContext();

  const providerByCapability = React.useMemo(() => {
    const map = new Map<Capability, string>();
    // A saved profile choice wins; otherwise fall back to whatever this
    // capability has always used, so a fresh install shows its real state
    // rather than a grid of blanks.
    for (const capability of CAPABILITIES) {
      const chosen = profile?.providers[capability]?.providerId;
      // An org can have more than one connection for the same capability
      // (e.g. a second GitHub Enterprise instance) -- match the "default"
      // instance the same way `environment-connections.tsx` and
      // `useEnvironmentReadiness` do. Matching on capability alone let
      // arbitrary array order (the connections query has no secondary
      // ordering) pick a non-default instance's provider/logo for a tile
      // whose status pip still reflected the default instance.
      const connected = connections?.find(
        (connection) =>
          connection.capability === capability &&
          connection.instanceKey === "default",
      )?.providerId;
      const fallback = DEFAULT_PROVIDER_BY_CAPABILITY[capability];
      // The model that actually runs outranks what setup once recorded.
      const inUse = capability === "llm" ? llmProviderOf(modelInUse) : null;
      const resolved = inUse ?? chosen ?? connected ?? fallback;
      if (resolved) map.set(capability, resolved);
    }
    return map;
  }, [profile, connections, modelInUse]);

  const handleFix = React.useCallback(
    (item: ReadinessItem) => {
      const connection = findConnectionForNode(item.node, connections);
      openCopilot(
        `${t(I18nKey.ENVIRONMENT$COPILOT_SEED_FIX)}: ${t(item.featureNameKey)} — ${labelFor(item.node)}${connectionContextFor(connection)}`,
      );
    },
    [openCopilot, t, labelFor, connections, connectionContextFor],
  );

  if (!isSupabaseConfigured) {
    return (
      <div
        data-testid="environment-overview-unconfigured"
        className="ame-alert ame-alert-info"
      >
        {t(I18nKey.ENVIRONMENT$SUPABASE_REQUIRED)}
      </div>
    );
  }

  return (
    <div
      data-testid="environment-overview"
      className="flex flex-col gap-5 pb-6"
    >
      <section className="instrument-panel ame-card flex flex-col gap-6 p-5 lg:flex-row lg:items-center lg:justify-between">
        <ReadinessRing
          score={readiness.score}
          blockingCount={readiness.blocking.length}
          uncheckedRequiredCount={
            readiness.unknown.filter((item) => item.severity === "blocking")
              .length
          }
        />
        <div className="flex flex-col gap-3">
          <DeploymentModeCard profile={profile ?? null} />
          <RunChecksButton />
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-3">
        <BlockingIssuesPanel
          testId="environment-blocking"
          titleKey={I18nKey.ENVIRONMENT$BLOCKING_TITLE}
          emptyKey={I18nKey.ENVIRONMENT$BLOCKING_EMPTY}
          items={readiness.blocking}
          tone="blocking"
          onFixWithAgent={handleFix}
        />
        <BlockingIssuesPanel
          testId="environment-degrading"
          titleKey={I18nKey.ENVIRONMENT$DEGRADING_TITLE}
          emptyKey={I18nKey.ENVIRONMENT$DEGRADING_EMPTY}
          items={readiness.degrading}
          tone="degrading"
          onFixWithAgent={handleFix}
        />
        <BlockingIssuesPanel
          testId="environment-unknown"
          titleKey={I18nKey.ENVIRONMENT$UNKNOWN_TITLE}
          emptyKey={I18nKey.ENVIRONMENT$UNKNOWN_EMPTY}
          items={readiness.unknown}
          tone="unknown"
        />
      </div>

      <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-0.5">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            {t(I18nKey.ENVIRONMENT$CAPABILITIES_TITLE)}
          </h2>
          <p className="text-sm text-[var(--text-secondary)]">
            {t(I18nKey.ENVIRONMENT$CAPABILITIES_SUBTITLE)}
          </p>
        </div>
        <div
          data-testid="capability-grid"
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
        >
          {CAPABILITIES.map((capability, index) => (
            <CapabilityTile
              key={capability}
              capability={capability}
              index={index}
              status={readiness.byCapability[capability] ?? "unknown"}
              providerId={providerByCapability.get(capability)}
            />
          ))}
        </div>
      </section>
    </div>
  );
}

export default EnvironmentOverviewScreen;
