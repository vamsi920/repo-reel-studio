import { useTranslation } from "react-i18next";
import { I18nKey } from "#/i18n/declaration";
import { AgentErrorEvent } from "#/types/agent-server/core";
import { isAgentErrorEvent } from "#/types/agent-server/type-guards";
import { ErrorMessage } from "../../../features/chat/error-message";

/**
 * How the SDK words the error it writes for a tool call the user stopped (see
 * `_emit_orphaned_action_errors`). The event carries no flag for it, so the
 * text is matched; keep in sync with the SDK.
 */
const INTERRUPTED_TOOL_CALL_PREFIX = "Tool call interrupted before completion.";

/**
 * How the SDK words a tool call the model wrote wrongly (a missing field, a
 * tool that does not exist). It goes back to the model, which writes it again:
 * nothing failed for the user, so no red error.
 */
const REWRITTEN_TOOL_CALL = /^(Error validating tool '|Tool '[^']*' not found)/;

interface ErrorEventMessageProps {
  event: AgentErrorEvent;
}

export function ErrorEventMessage({ event }: ErrorEventMessageProps) {
  const { t } = useTranslation("openhands");
  if (!isAgentErrorEvent(event)) {
    return null;
  }

  // The user pressed Pause: that worked, so it must not read as a failure.
  if (event.error.startsWith(INTERRUPTED_TOOL_CALL_PREFIX)) {
    return (
      <p
        data-testid="interrupted-tool-call"
        className="my-2 text-sm text-[var(--oh-muted)]"
      >
        {t(I18nKey.COMMON$STOPPED)}
      </p>
    );
  }

  return (
    <ErrorMessage
      classification={event.classification}
      defaultMessage={event.error}
      isRetried={REWRITTEN_TOOL_CALL.test(event.error)}
    />
  );
}
