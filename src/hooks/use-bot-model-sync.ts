import React from "react";
import { getStoredConversationMetadata } from "#/api/conversation-metadata-store";
import { useChatInputLlmProfileState } from "#/hooks/use-chat-input-llm-profile-state";
import { AUTO_MODEL } from "#/lib/bots/model";
import { setConversationRoutingMode } from "#/lib/model-routing/runtime";
import { useBotsStore, type BotRecord } from "#/stores/bots-store";

/**
 * One model setting per bot, two places to change it: the picker in its chat
 * box and the setup card in its deck. The chat is the running truth; a pick
 * there is remembered for the bot's next chat.
 *
 * @spec NB-014 — Models
 */
export function useBotModelSync(bot: BotRecord, conversationId: string): void {
  const updateBot = useBotsStore((s) => s.updateBot);
  const { isAuto, currentProfileName, isSwitching } =
    useChatInputLlmProfileState();
  const running = isAuto ? AUTO_MODEL : currentProfileName;
  const seen = React.useRef<string | null | undefined>(undefined);

  // A chat from before bots had a model setting starts following it.
  React.useEffect(() => {
    if (getStoredConversationMetadata(conversationId)?.routing_mode) return;
    setConversationRoutingMode(
      conversationId,
      bot.model === AUTO_MODEL ? "auto" : "manual",
    );
  }, [conversationId]);

  React.useEffect(() => {
    if (isSwitching || !running) return;
    const before = seen.current;
    seen.current = running;
    // The first value is where the chat already was, not a choice.
    if (before === undefined || before === running) return;
    updateBot(bot.id, { model: running });
  }, [running, isSwitching, bot.id, updateBot]);
}
