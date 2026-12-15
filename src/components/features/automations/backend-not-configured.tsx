import React from "react";
import { useTranslation } from "react-i18next";
import { I18nKey } from "#/i18n/declaration";
import ExclamationCircleIcon from "#/icons/exclamation-circle.svg?react";
import { BrandButton } from "#/components/features/settings/brand-button";
import {
  getActiveBackend,
  subscribeActiveBackend,
} from "#/api/backend-registry/active-store";
import { isLoopbackHost } from "#/utils/is-loopback-host";

function readActiveHost(): string {
  return getActiveBackend().backend.host;
}

function displayHost(host: string): string {
  try {
    return new URL(host).host || host;
  } catch {
    return host;
  }
}

interface BackendUnavailableProps {
  onRetry: () => void;
}

export function BackendUnavailable({ onRetry }: BackendUnavailableProps) {
  const { t } = useTranslation("openhands");
  const host = React.useSyncExternalStore(
    subscribeActiveBackend,
    readActiveHost,
    readActiveHost,
  );
  // "npm run dev" only helps someone running the stack on this machine; a
  // hosted user can only wait for the remote service to come back.
  const hint = isLoopbackHost(host)
    ? t(I18nKey.AUTOMATIONS$BACKEND_UNAVAILABLE_HINT)
    : t(I18nKey.AUTOMATIONS$BACKEND_UNAVAILABLE_HINT_REMOTE, {
        host: displayHost(host),
      });

  return (
    <div className="flex flex-col items-center justify-center py-20 px-4">
      <ExclamationCircleIcon className="size-12 text-[var(--oh-warning)]" />
      <h2 className="mt-4 text-lg font-medium text-content">
        {t(I18nKey.AUTOMATIONS$BACKEND_UNAVAILABLE_TITLE)}
      </h2>
      <p className="mt-2 text-sm text-muted text-center max-w-md">
        {t(I18nKey.AUTOMATIONS$BACKEND_UNAVAILABLE_MESSAGE)}
      </p>
      <p className="mt-2 text-xs text-muted text-center max-w-md">{hint}</p>
      <BrandButton
        type="button"
        variant="secondary"
        className="mt-6"
        onClick={onRetry}
      >
        {t(I18nKey.AUTOMATIONS$BACKEND_UNAVAILABLE_RETRY)}
      </BrandButton>
    </div>
  );
}

// Keep old export name for backward compatibility
export { BackendUnavailable as BackendNotConfigured };
