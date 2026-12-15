import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MCPConfig } from "@openhands/typescript-client";
import { launchWithRea, REA_MCP_SERVER } from "#/lib/modernization/rea-mcp";

// The shared settings every new conversation copies its MCP servers from.
const server = vi.hoisted(() => ({ mcp: {} as Record<string, unknown> }));

vi.mock("#/api/settings-service/settings-service.api", () => ({
  default: {
    // The real service fills the top-level field with the empty default; the
    // stored servers are only in agent_settings.
    getSettings: async () => ({
      mcp_config: {},
      agent_settings: { mcp_config: { ...server.mcp } },
    }),
    patchMcpConfig: async (patch: Record<string, unknown>) => {
      for (const [name, entry] of Object.entries(patch)) {
        if (entry === null) delete server.mcp[name];
        else server.mcp[name] = entry;
      }
    },
  },
}));
vi.mock("#/api/agent-server-adapter", () => ({
  fetchBackendRuntimeServicesInfo: async () => null,
  getDeploymentMode: () => null,
}));

const OTHER = { transport: "http", url: "https://mcp.example.com" };

describe("launchWithRea", () => {
  beforeEach(() => {
    server.mcp = { other: OTHER };
  });

  it("gives REA to the Neo ME conversation and to no later one", async () => {
    let seenAtLaunch: MCPConfig | undefined;

    const id = await launchWithRea(async () => {
      seenAtLaunch = { ...server.mcp } as MCPConfig;
      return "conversation-1";
    });

    expect(id).toBe("conversation-1");
    expect(seenAtLaunch).toEqual({ other: OTHER, rea: REA_MCP_SERVER });
    expect(server.mcp).toEqual({ other: OTHER });
  });

  it("takes REA out again when the launch fails", async () => {
    await expect(
      launchWithRea(() => Promise.reject(new Error("launch failed"))),
    ).rejects.toThrow("launch failed");

    expect(server.mcp).toEqual({ other: OTHER });
  });
});
