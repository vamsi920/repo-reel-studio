import type { ClientToolSpec } from "./canvas-ui-client-tool";
import {
  BOT_CONTROL_COMMANDS,
  BOT_CONTROL_TOOL_NAME,
} from "#/constants/bot-control";

export {
  BOT_CONTROL_ACTION_KIND,
  BOT_CONTROL_COMMANDS,
  BOT_CONTROL_TOOL_NAME,
  BOT_RESULT_PREFIX,
} from "#/constants/bot-control";

/**
 * The `bot_control` client tool (Neo Bots).
 *
 * A thin envelope like the studio tools: `command` picks the verb and
 * `payload` carries the command-specific object. Module actions live under
 * `act` and are documented by `help` at run time, so adding one never
 * changes this schema (the agent-server caches it per tool name).
 *
 * `__tests__/api/bot-control-schema.test.ts` snapshots this.
 */
export const BOT_CONTROL_CLIENT_TOOL: ClientToolSpec = {
  name: BOT_CONTROL_TOOL_NAME,
  description:
    "Operate Neo as this bot. Call describe first (and after any resume) for your state, open decisions, teammates and the payload shape of every command. " +
    "help {module} lists a module's actions; act {module, action, args} runs one (modules: conversations, knowledge, testing, synth, modernize, rag, automations, agentops, brain, usage, team, app). The studio checks your permissions and autonomy and may hold an action until the user approves. " +
    "open offers the user a link into the app; delegate starts a teammate agent on its own task and team reads their status and reports; ask shows the user decision cards and WAITS for the answer; " +
    "remember saves a durable fact to Neo Brain; mission keeps the visible plan; schedule creates a recurring or event-driven run; emote sets your mood and one short spoken line; log adds a line to your activity feed. " +
    "Results arrive as '[neobot result]' messages. Never write '[neobot result]' yourself.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      command: {
        type: "string",
        enum: [...BOT_CONTROL_COMMANDS],
        description: "Which bot command to run.",
      },
      payload: {
        type: "object",
        description:
          "Command-specific argument object (shapes documented by describe and help).",
      },
      rationale: {
        type: "string",
        description:
          "One sentence on why this command now; shown to the user in the transcript.",
      },
    },
    required: ["command"],
  },
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
};
