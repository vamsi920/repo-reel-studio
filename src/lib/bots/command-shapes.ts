import type { BotControlCommand } from "#/constants/bot-control";
import { BOT_MOODS } from "./model";

/**
 * Payload shape of every `bot_control` command. Part of the bot's brief (so a
 * command can be used without a lookup first) and of the `describe` receipt;
 * never encoded in the tool schema, which is frozen.
 */
export const COMMAND_SHAPES: Record<BotControlCommand, string> = {
  describe: "{}",
  help: "{ module: string }",
  act: '{ module: string ("access" and "self" always work), action: string, args?: object } — see help for each module\'s actions',
  open: "{ path: string (an in-app path such as /testing/<id>), label?: string, go?: boolean (navigate now; only when the user asked to be taken there) }",
  delegate:
    '{ role: string, task: string (self-contained brief), title?: string, isolation?: "worktree" | "shared", model?: "fast" | "balanced" | "strongest" (only when this job clearly needs another model than your team default) }',
  team: '{ to?: teammate id, message?: string } — only bots you delegated to; no payload lists them with status and latest report. People on the user\'s team: act on module "team"',
  ask: "{ title: string, detail?: string, options: [{ id: string, label: string, detail?: string }] (2 to 6, your recommendation first) }",
  remember:
    '{ statement: string, kind?: "fact" | "decision" | "convention" | "policy" | "gate", subject?: string }',
  mission:
    '{ title?: string, steps?: [{ id?: string, title: string }], update?: [{ id: string, status: "pending" | "active" | "done" | "skipped" }], status?: "active" | "blocked" | "done" | "failed", summary?: string, new?: boolean, metric?: { name: string, unit?: string, target?: number }, reading?: { value: number, source: string (the command or receipt it came from) } }',
  schedule:
    '{ name: string, prompt: string, cron?: "m h dom mon dow", github?: { event: "issue_opened" | "issue_comment" | "pr_opened" | "push" | "ci_failed", repository: "owner/repo", match?: string } }',
  emote: `{ mood: ${BOT_MOODS.map((m) => `"${m}"`).join(" | ")}, say?: string (one short line) }`,
  log: "{ text: string }",
};
