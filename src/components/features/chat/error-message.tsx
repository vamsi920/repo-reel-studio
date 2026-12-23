import React from "react";
import { useTranslation } from "react-i18next";
import type { ErrorClassification } from "@openhands/typescript-client";
import ArrowDown from "#/icons/angle-down-solid.svg?react";
import ArrowUp from "#/icons/angle-up-solid.svg?react";
import { getAgentErrorHeaderKey } from "#/utils/agent-error-classification";
import { I18nKey } from "#/i18n/declaration";
import { cn } from "#/utils/utils";
import { MarkdownRenderer } from "../markdown/markdown-renderer";

interface ErrorMessageProps {
  classification?: ErrorClassification | null;
  defaultMessage: string;
  /** The agent corrects this by itself: say so, without alarm. */
  isRetried?: boolean;
}

export function ErrorMessage({
  classification,
  defaultMessage,
  isRetried = false,
}: ErrorMessageProps) {
  const { t } = useTranslation("openhands");
  const [showDetails, setShowDetails] = React.useState(false);

  const errorKey = isRetried
    ? I18nKey.CHAT_INTERFACE$STEP_RETRIED
    : getAgentErrorHeaderKey(classification);
  const arrowClassName = cn(
    "h-4 w-4 ml-2 inline",
    isRetried ? "fill-current" : "fill-danger",
  );

  return (
    <div className="flex flex-col gap-2 my-2 py-2 text-sm w-full">
      <div
        className={
          isRetried ? "text-[var(--oh-muted)]" : "font-bold text-danger"
        }
      >
        {t(errorKey)}
        <button
          type="button"
          onClick={() => setShowDetails((prev) => !prev)}
          className="cursor-pointer text-left"
        >
          {showDetails ? (
            <ArrowUp className={arrowClassName} />
          ) : (
            <ArrowDown className={arrowClassName} />
          )}
        </button>
      </div>

      {showDetails && <MarkdownRenderer>{defaultMessage}</MarkdownRenderer>}
    </div>
  );
}
