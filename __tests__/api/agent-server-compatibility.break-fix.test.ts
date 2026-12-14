import { describe, expect, it } from "vitest";
import {
  assertAgentServerVersionIsSupported,
  compareAgentServerVersions,
  type AgentServerInfo,
} from "#/api/agent-server-compatibility";

describe("agent-server version floor (break-fix)", () => {
  it("orders numeric prerelease identifiers numerically (rc.10 > rc.9)", () => {
    // Arrange / Act
    const result = compareAgentServerVersions("2.0.0-rc.10", "2.0.0-rc.9");

    // Assert (SemVer 2.0.0 §11.4.1)
    expect(result).toBe(1);
  });

  it("accepts a PEP 440 release-candidate version from the Python agent-server", () => {
    // Arrange: the agent-server is a Python package and reports PEP 440
    // versions, e.g. a release candidate published to PyPI.
    const serverInfo = { version: "1.43.0rc1" } as AgentServerInfo;

    // Act / Assert: 1.43.0rc1 is well above the 1.28.0 floor.
    expect(() => assertAgentServerVersionIsSupported(serverInfo)).not.toThrow();
  });
});
