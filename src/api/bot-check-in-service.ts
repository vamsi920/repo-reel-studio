import { SettingsClient } from "@openhands/typescript-client/clients";
import { getAgentServerClientOptions } from "#/api/agent-server-client-options";

/**
 * Neo Bots check-ins, sent by scripts/bot-check-ins.mjs on every bridge tick.
 * Both blocks live in the agent-server's frontend-owned `misc_settings`.
 */
export interface BotCheckInPolicy {
  conversation_id: string;
  every_minutes: number;
  budget_usd: number | null;
}

export type BotCheckInOutcome =
  | "sent"
  | "over_budget"
  | "paused_no_reply"
  | "no_chat";

export interface BotCheckInNote {
  at: string;
  outcome: BotCheckInOutcome;
}

interface BotMiscSettings {
  bot_check_ins?: Record<string, BotCheckInPolicy | null>;
  bot_check_in_notes?: Record<string, BotCheckInNote | null>;
}

function client() {
  return new SettingsClient(getAgentServerClientOptions());
}

class BotCheckInService {
  /** Null removes a bot's check-ins (and the note about them). */
  static async save(
    changes: Record<string, BotCheckInPolicy | null>,
  ): Promise<void> {
    const removed = Object.keys(changes).filter((id) => changes[id] === null);
    const diff: BotMiscSettings = {
      bot_check_ins: changes,
      ...(removed.length
        ? {
            bot_check_in_notes: Object.fromEntries(
              removed.map((id) => [id, null]),
            ),
          }
        : {}),
    };
    await client().updateSettings({
      misc_settings_diff: diff as Record<string, unknown>,
    });
  }

  static async notes(): Promise<Record<string, BotCheckInNote>> {
    const settings = (await client().getSettings()) as {
      misc_settings?: BotMiscSettings;
    };
    return Object.fromEntries(
      Object.entries(settings.misc_settings?.bot_check_in_notes ?? {}).filter(
        (entry): entry is [string, BotCheckInNote] => entry[1] !== null,
      ),
    );
  }
}

export default BotCheckInService;
