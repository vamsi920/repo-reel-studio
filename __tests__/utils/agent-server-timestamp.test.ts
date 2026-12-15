import { afterEach, describe, expect, it } from "vitest";
import {
  formatAgentServerClock,
  parseAgentServerTimestamp,
} from "#/utils/agent-server-timestamp";
import { isLoopbackHost } from "#/utils/is-loopback-host";
import {
  __resetActiveStoreForTests,
  setActiveSelection,
  setRegisteredBackends,
} from "#/api/backend-registry/active-store";

const HOSTED = "https://neo-agent-server.fly.dev";
const LOCAL = "http://localhost:8000";

describe("agent-server timestamps", () => {
  afterEach(() => {
    __resetActiveStoreForTests();
  });

  it.each([
    ["http://localhost:8000", true],
    ["http://127.0.0.1:18000", true],
    ["http://[::1]:8000", true],
    ["http://app.localhost:3000", true],
    ["localhost", true],
    [HOSTED, false],
    ["", false],
  ])("isLoopbackHost(%s) is %s", (host, expected) => {
    expect(isLoopbackHost(host)).toBe(expected);
  });

  it("reads a naive timestamp from a remote agent-server as UTC", () => {
    const date = parseAgentServerTimestamp("2026-12-14T21:16:31.123456", {
      backendHost: HOSTED,
    });
    expect(date.toISOString()).toBe("2026-12-14T21:16:31.123Z");
  });

  it("reads a naive timestamp from a loopback agent-server as browser-local", () => {
    const date = parseAgentServerTimestamp("2026-12-14T16:16:31", {
      backendHost: LOCAL,
    });
    expect(date.getTime()).toBe(new Date(2026, 11, 14, 16, 16, 31).getTime());
  });

  it("parses a zoned timestamp as-is whatever the backend", () => {
    const date = parseAgentServerTimestamp("2026-12-14T21:16:31+05:30", {
      backendHost: LOCAL,
    });
    expect(date.toISOString()).toBe("2026-12-14T15:46:31.000Z");
  });

  it("formats store entries and remote events on the same clock (the active backend decides)", () => {
    setRegisteredBackends([
      { id: "hosted", name: "Hosted", host: HOSTED, apiKey: "", kind: "local" },
    ]);
    setActiveSelection({ backendId: "hosted" });
    const storeEntry = "2026-12-14T21:16:27.000Z";
    const toolEvent = "2026-12-14T21:16:31.000000";
    const expected = (iso: string) =>
      new Date(iso).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      });
    expect(formatAgentServerClock(storeEntry)).toBe(expected(storeEntry));
    expect(formatAgentServerClock(toolEvent)).toBe(
      expected("2026-12-14T21:16:31.000Z"),
    );
  });

  it("falls back to the raw clock digits for an unparseable value", () => {
    expect(
      formatAgentServerClock("2026-12-14Tgarbage:99", {
        backendHost: HOSTED,
      }),
    ).toBe("garbage:");
  });
});
