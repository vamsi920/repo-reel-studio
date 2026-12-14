import { describe, expect, it } from "vitest";
import { BOT_CONTROL_CLIENT_TOOL } from "#/api/bot-control-client-tool";
import {
  BOT_CONTROL_ACTION_KIND,
  BOT_CONTROL_COMMANDS,
} from "#/constants/bot-control";
import { COMMAND_SHAPES } from "#/services/bot-control";

/**
 * The agent-server caches a client tool's schema per tool NAME for its
 * process lifetime and rejects re-registration with a different one. Editing
 * this schema (or growing the command enum) breaks conversation creation on
 * every running agent-server until it restarts. New abilities are module
 * actions under `act`, documented by `help`.
 */
describe("bot_control schema freeze", () => {
  it("keeps the parameter set and the command enum stable", () => {
    const parameters = BOT_CONTROL_CLIENT_TOOL.parameters as {
      properties: Record<string, { enum?: string[] }>;
      required: string[];
      additionalProperties: boolean;
    };

    expect(BOT_CONTROL_CLIENT_TOOL.name).toBe("bot_control");
    expect(BOT_CONTROL_ACTION_KIND).toBe("ClientAction_bot_control");
    expect(Object.keys(parameters.properties).sort()).toEqual([
      "command",
      "payload",
      "rationale",
    ]);
    expect(parameters.required).toEqual(["command"]);
    expect(parameters.additionalProperties).toBe(false);
    expect(parameters.properties.command.enum).toEqual([
      ...BOT_CONTROL_COMMANDS,
    ]);
    expect([...BOT_CONTROL_COMMANDS]).toEqual([
      "describe",
      "help",
      "act",
      "open",
      "delegate",
      "team",
      "ask",
      "remember",
      "mission",
      "schedule",
      "emote",
      "log",
    ]);
  });

  it("documents every command's payload shape", () => {
    expect(Object.keys(COMMAND_SHAPES).sort()).toEqual(
      [...BOT_CONTROL_COMMANDS].sort(),
    );
    expect(Object.values(COMMAND_SHAPES).every((shape) => shape.trim())).toBe(
      true,
    );
  });
});
