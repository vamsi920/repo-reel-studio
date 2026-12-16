import React from "react";
import { useTranslation } from "react-i18next";
import { useActiveBackend } from "#/contexts/active-backend-context";
import { cn } from "#/utils/utils";
import { I18nKey } from "#/i18n/declaration";

/**
 * A local agent-server cannot answer for a conversation while it is inside a
 * tool call (it holds the state lock), so a wait this long means a step runs.
 */
const LONG_WAIT_MS = 5_000;

const SKELETON_PATTERN = [
  { width: "w-[25%]", height: "h-4", align: "justify-end" },
  { width: "w-[60%]", height: "h-4", align: "justify-start" },
  { width: "w-[45%]", height: "h-4", align: "justify-start" },
  { width: "w-[65%]", height: "h-20", align: "justify-start" },
  { width: "w-[35%]", height: "h-4", align: "justify-end" },
  { width: "w-[50%]", height: "h-4", align: "justify-start" },
  { width: "w-[30%]", height: "h-4", align: "justify-end" },
  { width: "w-[75%]", height: "h-4", align: "justify-start" },
  { width: "w-[55%]", height: "h-4", align: "justify-start" },
];

function SkeletonBlock({ width, height }: { width: string; height: string }) {
  return (
    <div
      className={cn("rounded-md bg-foreground/5 animate-pulse", width, height)}
    />
  );
}

export function ChatMessagesSkeleton() {
  const { t } = useTranslation("openhands");
  const { backend } = useActiveBackend();
  const [isLongWait, setIsLongWait] = React.useState(false);

  React.useEffect(() => {
    const timer = window.setTimeout(() => setIsLongWait(true), LONG_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div
      className="flex flex-col gap-6 p-4 w-full h-full overflow-hidden"
      data-testid="chat-messages-skeleton"
      aria-label={t(I18nKey.CHAT_INTERFACE$LOADING_CONVERSATION)}
    >
      {isLongWait && backend.kind === "local" && (
        <p role="status" className="text-sm text-[var(--oh-muted)]">
          {t(I18nKey.CHAT_INTERFACE$HISTORY_WAITING_FOR_STEP)}
        </p>
      )}
      {SKELETON_PATTERN.map((item, i) => (
        <div key={i} className={cn("flex w-full", item.align)}>
          <SkeletonBlock width={item.width} height={item.height} />
        </div>
      ))}
    </div>
  );
}
