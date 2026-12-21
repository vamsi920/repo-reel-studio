import { describe, expect, it } from "vitest";

import { isMemorableCommand } from "./observe-events";

describe("isMemorableCommand", () => {
  it("remembers a project's own test command", () => {
    expect(isMemorableCommand('pytest tests/test_tokens.py -k "token"')).toBe(
      true,
    );
  });

  it.each([
    "pytest --api-token abc123def456 tests/",
    "npm test -- --password hunter2x",
    "pytest --db-url postgres://admin:hunter2x@db.acme.com/app",
    "npm run e2e -- ghp_abcdefghijklmnopqrstuvwxyz012345",
  ])("never remembers a command carrying a credential: %s", (command) => {
    expect(isMemorableCommand(command)).toBe(false);
  });
});
