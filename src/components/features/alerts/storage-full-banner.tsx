import React from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle } from "lucide-react";
import { I18nKey } from "#/i18n/declaration";
import {
  isBrowserStorageFull,
  retryFailedWrites,
  subscribeBrowserStorageFull,
} from "#/utils/safe-local-storage";
import { SCRIPT_STORAGE_KEY } from "#/lib/kt-video/tutorial-cache";

/**
 * Says so when the browser refused to save Neo's state (storage full or
 * blocked). Until then the latest studio progress, pins and settings live in
 * this tab only and are lost on a reload. "Free up space" removes the saved
 * Video KT scripts, the one large cache that can be made again, and saves
 * the kept state; "Try again" saves it after the user made room elsewhere.
 */
export function StorageFullBanner() {
  const { t } = useTranslation("openhands");
  const full = React.useSyncExternalStore(
    subscribeBrowserStorageFull,
    isBrowserStorageFull,
    () => false,
  );
  const [stillFull, setStillFull] = React.useState(false);
  if (!full) return null;

  const retry = () => setStillFull(!retryFailedWrites());
  const freeUp = () => {
    try {
      window.localStorage.removeItem(SCRIPT_STORAGE_KEY);
    } catch {
      // A blocked storage cannot be freed; the retry below says so.
    }
    retry();
  };

  return (
    <div
      role="alert"
      data-testid="storage-full-banner"
      className="mx-3 flex flex-wrap items-center gap-3 rounded-lg border border-[var(--error-500)] bg-[var(--error-bg-subtle)] px-3 py-2 text-sm text-[var(--text-primary)]"
    >
      <AlertTriangle size={16} className="shrink-0 text-[var(--error-500)]" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{t(I18nKey.STORAGE_FULL$TITLE)}</p>
        <p className="text-[var(--text-secondary)]">
          {t(
            stillFull
              ? I18nKey.STORAGE_FULL$STILL_FULL
              : I18nKey.STORAGE_FULL$BODY,
          )}
        </p>
      </div>
      <button
        type="button"
        data-testid="storage-full-free-up"
        onClick={freeUp}
        className="ame-btn-primary ame-btn-sm"
      >
        {t(I18nKey.STORAGE_FULL$FREE_UP)}
      </button>
      <button
        type="button"
        data-testid="storage-full-retry"
        onClick={retry}
        className="ame-btn-ghost ame-btn-sm"
      >
        {t(I18nKey.STORAGE_FULL$RETRY)}
      </button>
    </div>
  );
}
