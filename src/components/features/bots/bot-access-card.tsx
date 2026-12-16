import React from "react";
import { useTranslation } from "react-i18next";
import { KeyRound, Package, Plug } from "lucide-react";
import { I18nKey } from "#/i18n/declaration";
import {
  EnvironmentService,
  EnvironmentServiceError,
} from "#/api/environment-service/environment-service.api";
import { ConnectionForm } from "#/components/features/environment/connections/connection-form";
import { ConnectorLogo } from "#/components/features/environment/shared/connector-logo";
import { ProbeResultPanel } from "#/components/features/environment/shared/probe-result-panel";
import { InstallServerModal } from "#/components/features/mcp-page/install-server-modal";
import { McpLogoBadge } from "#/components/features/mcp-logo-badge";
import { useConnections } from "#/hooks/query/use-connections";
import { useSettings } from "#/hooks/query/use-settings";
import type { BotDecision } from "#/lib/bots/model";
import { getConnectorManifest } from "#/lib/environment/registry";
import {
  splitConnectorValues,
  type ConnectorFormValues,
} from "#/lib/environment/validation";
import {
  catalogEntry,
  completePlugin,
  completeSecret,
  completeSignIn,
  completeTool,
  customToolEntry,
  signedInSince,
  submitConnector,
  type ConnectorAttempt,
} from "#/services/bot-access";
import { parseMcpConfig } from "#/utils/mcp-config";
import { flattenMcpConfig } from "#/utils/mcp-installed-servers";

/**
 * Something a bot needs and only the user can give, completed on the spot.
 *
 * Whatever is typed here goes to the encrypted stores and nowhere else: not
 * into the chat, the bots store or the receipt the bot reads.
 *
 * @spec NB-020 — Access through chat
 */

interface PartProps {
  decision: BotDecision;
  onDecline: () => void;
}

const errorText = (error: unknown, fallback: string): string =>
  error instanceof Error && error.message ? error.message : fallback;

function Failure({ message }: { message: string | null }) {
  return message ? (
    <p
      role="alert"
      data-testid="bot-access-error"
      className="whitespace-pre-wrap break-words text-xs text-red-500"
    >
      {message}
    </p>
  ) : null;
}

function NotNow({
  onDecline,
  disabled,
}: {
  onDecline: () => void;
  disabled: boolean;
}) {
  const { t } = useTranslation("openhands");
  return (
    <button
      type="button"
      data-testid="bot-access-decline"
      disabled={disabled}
      onClick={onDecline}
      className="ame-btn-secondary ame-btn-sm"
    >
      {t(I18nKey.BOTS$DENY)}
    </button>
  );
}

function SecretPart({ decision, onDecline }: PartProps) {
  const { t } = useTranslation("openhands");
  const [value, setValue] = React.useState("");
  const [remember, setRemember] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const name =
    decision.access?.type === "secret" ? decision.access.name : undefined;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await completeSecret(decision.botId, decision, value.trim(), remember);
    } catch (failure) {
      setError(errorText(failure, t(I18nKey.BOTS$ACCESS_FAILED)));
      setBusy(false);
    }
  };

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <input
        data-testid="bot-access-secret"
        type="password"
        autoComplete="off"
        aria-label={name}
        placeholder={t(I18nKey.BOTS$ACCESS_PASTE)}
        value={value}
        disabled={busy}
        onChange={(event) => setValue(event.target.value)}
        className="w-full rounded-lg border border-[var(--border-color)] bg-base-secondary px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--nb-primary)]"
      />
      <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
        <input
          type="checkbox"
          data-testid="bot-access-remember"
          checked={remember}
          disabled={busy}
          onChange={(event) => setRemember(event.target.checked)}
        />
        {t(I18nKey.BOTS$ACCESS_REMEMBER)}
      </label>
      <Failure message={error} />
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          data-testid="bot-access-save"
          disabled={busy || !value.trim()}
          className="ame-btn-primary ame-btn-sm"
        >
          {busy ? t(I18nKey.SETTINGS$SAVING) : t(I18nKey.BOTS$ACCESS_SAVE)}
        </button>
        <NotNow onDecline={onDecline} disabled={busy} />
      </div>
    </form>
  );
}

function ConnectorPart({ decision, onDecline }: PartProps) {
  const { t } = useTranslation("openhands");
  const { data: connections } = useConnections();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [attempt, setAttempt] = React.useState<ConnectorAttempt | null>(null);
  const manifest =
    decision.access?.type === "connector"
      ? getConnectorManifest(decision.access.id)
      : undefined;

  // Back from the provider's page: the connection itself says it worked.
  const signedIn =
    Boolean(manifest?.oauth) && signedInSince(connections, decision);
  const finishing = React.useRef(false);
  React.useEffect(() => {
    if (!signedIn || finishing.current) return;
    finishing.current = true;
    void completeSignIn(decision.botId, decision).catch(() => {
      finishing.current = false;
    });
  }, [signedIn, decision]);

  if (!manifest) return null;

  const signIn = async (values: ConnectorFormValues = {}) => {
    setBusy(true);
    setError(null);
    try {
      const { authorizeUrl } = await EnvironmentService.startOAuth({
        capability: manifest.capability,
        providerId: manifest.id,
        config: splitConnectorValues(manifest, values).config,
        returnTo: `/bots/${decision.botId}`,
      });
      window.location.href = authorizeUrl;
    } catch (failure) {
      setError(
        failure instanceof EnvironmentServiceError
          ? failure.message
          : t(I18nKey.BOTS$ACCESS_FAILED),
      );
      setBusy(false);
    }
  };

  const submit = async (values: ConnectorFormValues) => {
    setBusy(true);
    setError(null);
    try {
      const result = await submitConnector(decision.botId, decision, values);
      setAttempt(result);
      if (!result.ok)
        setError(result.advice ?? t(I18nKey.BOTS$ACCESS_NOT_ACCEPTED));
    } catch (failure) {
      setError(errorText(failure, t(I18nKey.BOTS$ACCESS_FAILED)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      {manifest.oauth && manifest.fields.length === 0 ? (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            data-testid="bot-access-sign-in"
            disabled={busy || signedIn}
            onClick={() => void signIn()}
            className="ame-btn-primary ame-btn-sm"
          >
            {busy || signedIn
              ? t(I18nKey.ENVIRONMENT$CONNECTING)
              : t(I18nKey.BOTS$ACCESS_SIGN_IN, { name: t(manifest.nameKey) })}
          </button>
          <NotNow onDecline={onDecline} disabled={busy} />
        </div>
      ) : (
        <ConnectionForm
          manifest={manifest}
          existingConnection={
            connections?.find((c) => c.providerId === manifest.id) ?? null
          }
          submitting={busy}
          submitLabel={t(I18nKey.ENVIRONMENT$CONNECT)}
          onSubmit={(values) =>
            void (manifest.oauth ? signIn(values) : submit(values))
          }
          onCancel={onDecline}
        />
      )}
      <Failure message={error} />
      {attempt?.probe && !attempt.ok && !attempt.advice ? (
        <ProbeResultPanel result={attempt.probe} />
      ) : null}
    </div>
  );
}

function ToolPart({ decision, onDecline }: PartProps) {
  const { t } = useTranslation("openhands");
  const { data: settings } = useSettings();
  const { access } = decision;
  const custom = access?.type === "custom_tool" ? access : null;
  const entry = React.useMemo(() => {
    if (access?.type === "tool") return catalogEntry(access.id);
    return access?.type === "custom_tool" ? customToolEntry(access) : undefined;
  }, [access]);
  if (!entry) return null;
  return (
    <div className="flex flex-col gap-2">
      {custom ? (
        <p
          data-testid="bot-access-unlisted"
          className="rounded-lg border border-[var(--color-warning,#d97706)] p-2 text-xs text-[var(--text-primary)]"
        >
          {custom.url
            ? t(I18nKey.BOTS$ACCESS_UNLISTED_URL, {
                host: custom.url,
              })
            : t(I18nKey.BOTS$ACCESS_UNLISTED_COMMAND)}
        </p>
      ) : null}
      <InstallServerModal
        inline
        // What an unlisted tool runs is the very thing being approved.
        showTransport={Boolean(custom?.command)}
        entry={entry}
        existingServers={flattenMcpConfig(
          settings?.mcp_config ??
            parseMcpConfig(settings?.agent_settings?.mcp_config),
        )}
        onClose={onDecline}
        onInstalled={(server, savedAs, tools) =>
          completeTool(decision.botId, decision, server, savedAs, tools)
        }
      />
    </div>
  );
}

function PluginPart({ decision, onDecline }: PartProps) {
  const { t } = useTranslation("openhands");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  if (decision.access?.type !== "plugin") return null;
  const add = async () => {
    setBusy(true);
    setError(null);
    try {
      await completePlugin(decision.botId, decision);
    } catch (failure) {
      setError(errorText(failure, t(I18nKey.BOTS$ACCESS_FAILED)));
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <p className="break-all font-mono text-xs text-[var(--text-tertiary)]">
        {[decision.access.source, decision.access.path]
          .filter(Boolean)
          .join(" / ")}
      </p>
      <Failure message={error} />
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          data-testid="bot-access-add-plugin"
          disabled={busy}
          onClick={() => void add()}
          className="ame-btn-primary ame-btn-sm"
        >
          {busy
            ? t(I18nKey.SETTINGS$SAVING)
            : t(I18nKey.BOTS$ACCESS_ADD_PLUGIN)}
        </button>
        <NotNow onDecline={onDecline} disabled={busy} />
      </div>
    </div>
  );
}

function AccessLogo({ decision }: { decision: BotDecision }) {
  const { access } = decision;
  if (access?.type === "connector") {
    const manifest = getConnectorManifest(access.id);
    if (manifest) return <ConnectorLogo logo={manifest.logo} size={28} />;
  }
  if (access?.type === "tool")
    return <McpLogoBadge entry={catalogEntry(access.id)} size="md" />;
  let Icon = Plug;
  if (access?.type === "secret") Icon = KeyRound;
  if (access?.type === "plugin") Icon = Package;
  return <Icon size={22} aria-hidden className="text-[var(--nb-primary)]" />;
}

const PARTS = {
  secret: SecretPart,
  connector: ConnectorPart,
  tool: ToolPart,
  custom_tool: ToolPart,
  plugin: PluginPart,
} as const;

export function BotAccessCard({ decision, onDecline }: PartProps) {
  const { t } = useTranslation("openhands");
  if (!decision.access) return null;
  const Part = PARTS[decision.access.type];
  return (
    <div
      data-testid={`bot-access-${decision.id}`}
      data-access={decision.access.type}
      className="flex flex-col gap-3 rounded-xl border border-[var(--nb-primary)] bg-[color-mix(in_srgb,var(--nb-primary)_8%,transparent)] p-3"
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 shrink-0">
          <AccessLogo decision={decision} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="break-words text-sm font-medium text-[var(--text-primary)]">
            {decision.title}
          </span>
          <p className="whitespace-pre-wrap break-words text-xs text-[var(--text-secondary)]">
            {decision.detail}
          </p>
        </div>
      </div>
      {decision.howTo || decision.helpUrl ? (
        <div className="flex flex-col gap-1 text-xs text-[var(--text-secondary)]">
          {decision.howTo ? (
            <p className="whitespace-pre-wrap break-words">{decision.howTo}</p>
          ) : null}
          {decision.helpUrl ? (
            <a
              href={decision.helpUrl}
              target="_blank"
              rel="noreferrer"
              className="break-all underline"
            >
              {decision.helpUrl}
            </a>
          ) : null}
        </div>
      ) : null}
      <Part decision={decision} onDecline={onDecline} />
      {decision.access.type === "plugin" ? null : (
        <p className="text-[11px] text-[var(--text-tertiary)]">
          {t(I18nKey.BOTS$ACCESS_PRIVATE)}
        </p>
      )}
    </div>
  );
}
