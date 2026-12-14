import { describe, expect, it } from "vitest";
import { parseRunOutcome } from "#/lib/automation/delivery-contract";

describe("break-fix: parseRunOutcome", () => {
  it("reads a RESULT line the model wrote in markdown bold", () => {
    // Arrange
    const message = "Opened the fix.\n\n**RESULT:** https://github.com/acme/api/pull/42";

    // Act
    const outcome = parseRunOutcome(message);

    // Assert
    expect(outcome).toEqual({
      kind: "delivered",
      url: "https://github.com/acme/api/pull/42",
    });
  });

  it("does not count a documentation link as a delivery", () => {
    // Arrange
    const message =
      "RESULT: could not push, token lacks scope; see https://docs.github.com/en/authentication";

    // Act
    const outcome = parseRunOutcome(message);

    // Assert
    expect(outcome.kind).not.toBe("delivered");
  });
});
