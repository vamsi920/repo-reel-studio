import { useTranslation } from "react-i18next";
import { RefreshCw } from "lucide-react";
import { I18nKey } from "#/i18n/declaration";
import { useRunEnvironmentChecks } from "#/hooks/mutation/use-run-environment-checks";
import { displayErrorToast } from "#/utils/custom-toast-handlers";

/** Runs every environment check the platform can do by itself. */
export function RunChecksButton() {
  const { t } = useTranslation("openhands");
  const { mutate: runChecks, isPending } = useRunEnvironmentChecks();

  return (
    <button
      type="button"
      data-testid="run-environment-checks"
      disabled={isPending}
      aria-busy={isPending}
      onClick={() =>
        runChecks(undefined, {
          onError: () => displayErrorToast(t(I18nKey.ENVIRONMENT$ERROR_PROBE)),
        })
      }
      className="ame-btn-secondary ame-btn-sm inline-flex items-center justify-center gap-1.5"
    >
      <RefreshCw size={12} aria-hidden />
      {t(
        isPending
          ? I18nKey.ENVIRONMENT$RUNNING_CHECKS
          : I18nKey.ENVIRONMENT$RUN_ALL_CHECKS,
      )}
    </button>
  );
}
