import { describe, expect, it } from "vitest";
import { userMessageText } from "#/lib/neo-brain/observe";
import { withDeliveryContract } from "#/lib/automation/delivery-contract";
import { CLONE_INSTRUCTION_PREFIX } from "#/lib/git/clone-instruction";

const userEvent = (text: string) => ({
  source: "user",
  llm_message: { role: "user", content: [{ type: "text", text }] },
});

describe("userMessageText", () => {
  it("leaves out the delivery rules Neo adds to an automation's prompt", () => {
    const text = userMessageText(
      userEvent(withDeliveryContract("Run the nightly report.")),
    );

    expect(text).toBe("Run the nightly report.");
  });

  it("leaves out the repository setup command", () => {
    const setup = `${CLONE_INSTRUCTION_PREFIX}if [ -d .git ]; then git fetch origin || true; else git clone x .; fi`;

    expect(userMessageText(userEvent(`Fix the bug\n${setup}`))).toBe(
      "Fix the bug",
    );
  });
});
