import { useTranslation } from "react-i18next";
import { I18nKey } from "#/i18n/declaration";
import { useQuietRun } from "#/hooks/use-quiet-run";

/**
 * Says what a studio's run is waiting on once it has gone quiet for minutes
 * while still working (BF-413), instead of an endless "thinking" motion.
 * Shared by Neo ME, Synth and Neo Test.
 */
export function QuietRunNotice({
  running,
  testId,
}: {
  running: boolean;
  testId: string;
}) {
  const { t } = useTranslation("openhands");
  const quiet = useQuietRun(running);
  if (!quiet) return null;
  return (
    <p
      role="status"
      data-testid={testId}
      data-waiting-on={quiet.waitingOn}
      className="text-sm text-[var(--text-secondary)]"
    >
      {quiet.waitingOn === "command"
        ? t(I18nKey.STUDIO_PROJECT$QUIET_COMMAND_NOTICE, {
            minutes: quiet.minutes,
          })
        : t(I18nKey.STUDIO_PROJECT$QUIET_MODEL_NOTICE, {
            minutes: quiet.minutes,
          })}
    </p>
  );
}
