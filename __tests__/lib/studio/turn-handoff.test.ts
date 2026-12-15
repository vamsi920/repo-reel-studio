import { describe, expect, it } from "vitest";
import {
  agentClosingText,
  handedBackSince,
  handsTurnToUser,
} from "#/lib/studio/turn-handoff";
import type { OpenHandsEvent } from "#/types/agent-server/core";

describe("handsTurnToUser", () => {
  it.each([
    "The plan is set; nothing was migrated. Tell me when to continue with the spec.",
    "Plan recorded. **Let me know when you want me to start.**",
    "I'm waiting for your choice on the right.",
    "I'll stop here.",
    "I'll start the migration once you approve.",
    "Everything is ready. When you're ready, say go.",
    'Reply with "continue" and I will run the suites.',
    "The next step is your call.",
    "Say go to start. The plan has nine steps.",
    "Which database should we keep?",
    "Should I keep Flask? (yes/no)\n\n**Which one?**",
    "The plan is set. Let me know if you have any questions.",
  ])("waits for the user: %s", (text) => {
    expect(handsTurnToUser(text)).toBe(true);
  });

  it.each([
    "Now I'll start the characterization tests.",
    "Now I'll start writing the characterization tests",
    "The spec is recorded. Let me now read the routes.",
    "Next, I will generate the data and load it.",
    "Let me know if you have any questions. Now I'll write the tests.",
    "Now I'll write the tests. Let me know if you have any questions.",
    "I'll wait for the receipt.",
    "No need to wait for you, so I'll continue with the spec.",
    "The tests tell me when orders expire.",
    "Is Flask used? Yes. Now I'll record the stack.",
    "",
    null,
  ])("does not wait for the user: %s", (text) => {
    expect(handsTurnToUser(text)).toBe(false);
  });
});

describe("reading the agent's turn from events", () => {
  const message = (id: string, text: string, source = "agent") =>
    ({
      id,
      timestamp: "t",
      source,
      llm_message: {
        role: source === "agent" ? "assistant" : "user",
        content: [{ type: "text", text }],
      },
    }) as unknown as OpenHandsEvent;
  const act = (id: string, action: Record<string, unknown>) =>
    ({
      id,
      timestamp: "t",
      source: "agent",
      tool_name: "tool",
      tool_call_id: id,
      action,
    }) as unknown as OpenHandsEvent;
  const work = (id: string) =>
    act(id, { kind: "ClientAction_test_control", command: "set_plan" });

  it("reads the closing message or finish text, and forgets it once the agent acts again", () => {
    expect(
      agentClosingText([message("1", "Say go."), message("2", "ok", "user")]),
    ).toBe("Say go.");
    expect(
      agentClosingText([
        act("1", { kind: "FinishAction", message: "Tell me when." }),
      ]),
    ).toBe("Tell me when.");
    expect(agentClosingText([message("1", "Say go."), work("2")])).toBeNull();
  });

  it("only counts a handoff written after the agent acted on the answer", () => {
    const answered = [message("1", "Pick a database, then say go.")];
    expect(handedBackSince(answered, "1")).toBe(false);
    expect(
      handedBackSince(
        [...answered, work("2"), message("3", "Tell me when to continue.")],
        "1",
      ),
    ).toBe(true);
  });
});
