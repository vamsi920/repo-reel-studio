import { create } from "zustand";
import { ExecutionStatus } from "#/types/agent-server/core/base/common";
import { openDecisions, type BotRecord } from "./bots-store";

/**
 * What each bot's conversation is doing right now, as the runtime reports it.
 * In memory only: yesterday's "working" must not survive a reload.
 */
export interface BotLive {
  status: string;
  costUsd: number | null;
}

interface BotsLiveState {
  byBot: Record<string, BotLive>;
  setLive: (botId: string, live: BotLive) => void;
}

export const useBotsLiveStore = create<BotsLiveState>()((set, get) => ({
  byBot: {},
  setLive: (botId, live) => {
    const current = get().byBot[botId];
    if (current?.status === live.status && current.costUsd === live.costUsd)
      return;
    set((state) => ({ byBot: { ...state.byBot, [botId]: live } }));
  },
}));

export type BotPresence =
  | "needs_you"
  | "working"
  | "failed"
  | "ready"
  | "checking"
  | "new";

/** The one word the sidebar and the gallery show for a bot. */
export function presenceOf(
  bot: Pick<BotRecord, "decisions" | "conversationId" | "teammates">,
  live: BotLive | undefined,
): BotPresence {
  if (openDecisions(bot).length > 0) return "needs_you";
  if (
    live?.status === ExecutionStatus.ERROR ||
    live?.status === ExecutionStatus.STUCK
  )
    return "failed";
  if (
    live?.status === ExecutionStatus.RUNNING ||
    bot.teammates.some((mate) => mate.status === "working")
  )
    return "working";
  if (!bot.conversationId) return "new";
  // Not heard from the server yet: a bot whose last run failed must not show
  // as ready until the answer arrives.
  return live ? "ready" : "checking";
}
