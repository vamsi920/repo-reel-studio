import { describe, expect, it } from "vitest";
import { SYNTH_RESULT_PREFIX } from "#/constants/synth-control";
import { TEST_RESULT_PREFIX } from "#/constants/test-control";
import type { OpenHandsEvent } from "#/types/agent-server/core";
import { isStudioPlumbingEvent } from "#/utils/studio-plumbing-event";

const message = (source: string, text: string) =>
  ({
    id: "m",
    timestamp: "2026-01-01T00:00:00Z",
    source,
    llm_message: { role: "user", content: [{ type: "text", text }] },
  }) as unknown as OpenHandsEvent;

describe("isStudioPlumbingEvent", () => {
  it.each([
    [
      "the runtime's reminder to the model",
      "environment",
      "Your last response did not include a function call or a message. Please use a tool to proceed with the task.",
      true,
    ],
    ["a Synth receipt", "user", `${SYNTH_RESULT_PREFIX}{"status":"ok"}`, true],
    ["a Test receipt", "user", `${TEST_RESULT_PREFIX}{"status":"ok"}`, true],
    ["a hook's feedback", "environment", "Stop hook: run the tests", false],
    ["what the user wrote", "user", "explain [synth result] to me", false],
  ])("%s", (_label, source, text, hidden) => {
    expect(isStudioPlumbingEvent(message(source, text))).toBe(hidden);
  });
});
