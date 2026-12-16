import { useTranslation } from "react-i18next";
import { FaCircleExclamation, FaClock } from "react-icons/fa6";
import { ObservationResultStatus } from "#/components/conversation-events/chat/event-content-helpers/get-observation-result";
import { I18nKey } from "#/i18n/declaration";

interface SuccessIndicatorProps {
  status: ObservationResultStatus;
}

export function SuccessIndicator({ status }: SuccessIndicatorProps) {
  const { t } = useTranslation("openhands");
  return (
    <span className="flex-shrink-0">
      {status === "timeout" && (
        <FaClock
          data-testid="status-icon"
          className="h-4 w-4 ml-2 inline fill-yellow-500"
        />
      )}
      {status === "error" && (
        <FaCircleExclamation
          data-testid="status-icon"
          role="img"
          aria-label={t(I18nKey.COMMON$ERROR)}
          className="h-4 w-4 ml-2 inline fill-[var(--oh-status-error)]"
        />
      )}
    </span>
  );
}
