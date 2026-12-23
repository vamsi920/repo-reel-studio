import React from "react";
import { useActiveBackend } from "#/contexts/active-backend-context";
import { useNavigation } from "#/context/navigation-context";
import { botLockName, runBots, syncCheckIns } from "#/services/bot-background";
import { useBotsStore } from "#/stores/bots-store";
import { useBotsLiveStore } from "#/stores/bots-live-store";
import { ExecutionStatus } from "#/types/agent-server/core/base/common";

const BUSY_MS = 5_000;
const QUIET_MS = 15_000;
const SYNC_DELAY_MS = 1_500;

/** The conversation the current page already listens to, if any. */
function openConversation(path: string): string | null {
  const chat = path.match(/\/conversations\/([^/?#]+)/);
  if (chat) return chat[1];
  const bot = path.match(/\/bots\/([^/?#]+)/);
  return bot
    ? (useBotsStore.getState().bots[bot[1]]?.conversationId ?? null)
    : null;
}

function anyoneBusy(): boolean {
  const { byBot } = useBotsLiveStore.getState();
  return Object.values(useBotsStore.getState().bots).some(
    (bot) =>
      byBot[bot.id]?.status === ExecutionStatus.RUNNING ||
      bot.teammates.some(
        (m) => m.status === "starting" || m.status === "working",
      ),
  );
}

/** Mounted once, in the app shell. */
export function useBotBackground(): void {
  const { backend } = useActiveBackend();
  const { currentPath } = useNavigation();
  const pathRef = React.useRef(currentPath);
  pathRef.current = currentPath;
  const isLocal = backend.kind === "local";
  const hasBots = useBotsStore((s) =>
    Object.values(s.bots).some((bot) => bot.conversationId),
  );

  React.useEffect(() => {
    if (!isLocal || !hasBots) return undefined;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const loop = async () => {
      await runBots(openConversation(pathRef.current));
      if (stopped) return;
      timer = setTimeout(() => void loop(), anyoneBusy() ? BUSY_MS : QUIET_MS);
    };
    timer = setTimeout(() => void loop(), SYNC_DELAY_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
    // Leaving a bot's page hands it over: look at once, not a whole idle
    // interval later, while the bot waits for an answer.
  }, [isLocal, hasBots, backend.id, currentPath]);

  // Settings follow the bots: changed here, deleted here, or a new chat.
  React.useEffect(() => {
    if (!isLocal) return undefined;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        // Not recorded as sent on failure, so the next change retries it.
        void syncCheckIns(backend.id).catch(() => undefined);
      }, SYNC_DELAY_MS);
    };
    schedule();
    const unsubscribe = useBotsStore.subscribe(schedule);
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [isLocal, backend.id]);
}

/**
 * Held by a bot's own page, so no background runner answers alongside it.
 * Returns whether this tab has it: a second tab on the same bot shows the
 * page, but must not send the bot the same reports again.
 */
export function useHoldBotLock(botId: string): boolean {
  const [heldFor, setHeldFor] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!navigator.locks) {
      setHeldFor(botId);
      return undefined;
    }
    const controller = new AbortController();
    // Made before the request: the lock can be granted after this page is
    // already gone, when aborting no longer helps, and it must still let go.
    let release = () => {};
    const left = new Promise<void>((resolve) => {
      release = resolve;
    });
    void navigator.locks
      .request(botLockName(botId), { signal: controller.signal }, () => {
        if (!controller.signal.aborted) setHeldFor(botId);
        return left;
      })
      .catch(() => undefined);
    return () => {
      controller.abort();
      release();
    };
  }, [botId]);
  return heldFor === botId;
}
