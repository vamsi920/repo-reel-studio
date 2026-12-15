import type { MCPConfig, MCPConfigPatch } from "@openhands/typescript-client";
import type { Settings } from "#/types/settings";
import { parseMcpConfig } from "#/utils/mcp-config";
import SettingsService from "#/api/settings-service/settings-service.api";
import {
  fetchBackendRuntimeServicesInfo,
  getDeploymentMode,
} from "#/api/agent-server-adapter";
import {
  hasNeoReaServer,
  hasReaMcpServer,
  REA_MCP_SERVER_NAME,
  reaServerForMode,
} from "./rea-server";

export * from "./rea-server";

/**
 * The MCP servers saved on the agent-server. `SettingsService.getSettings()`
 * leaves the top-level `mcp_config` at its empty default, so reading that one
 * made REA look absent: it was never taken out after a Neo ME launch.
 */
export function storedMcpConfig(
  settings: Pick<Settings, "agent_settings"> | null | undefined,
): MCPConfig {
  return parseMcpConfig(settings?.agent_settings?.mcp_config);
}

/**
 * Add (or upgrade) the REA MCP server in the agent-server's settings so the
 * next Neo ME conversation can call its tools. Idempotent; never throws
 * (a failure only means the agent falls back to the REA CLI via `npx`).
 *
 * @returns "present" | "added" | "failed"
 */
export async function ensureReaMcpServer(): Promise<
  "present" | "added" | "failed"
> {
  try {
    const mode = getDeploymentMode(await fetchBackendRuntimeServicesInfo());
    const server = reaServerForMode(mode);
    const settings = await SettingsService.getSettings();
    const current = storedMcpConfig(settings);
    if (hasReaMcpServer(current, server)) return "present";
    // Name-keyed RFC 7386 merge patches: a stale entry is removed first,
    // because a merge cannot drop keys (an old `env` would survive a plain
    // re-add) and the settings GET redacts env, so it cannot be diffed.
    if (current[REA_MCP_SERVER_NAME]) {
      await SettingsService.patchMcpConfig({
        [REA_MCP_SERVER_NAME]: null,
      } as unknown as MCPConfigPatch);
    }
    await SettingsService.patchMcpConfig({
      [REA_MCP_SERVER_NAME]: server,
    });
    return "added";
  } catch {
    return "failed";
  }
}

/**
 * Take Neo's REA entry out of the shared settings again. `mcp_config` is
 * global: every conversation created while it lists REA starts its own REA
 * process and resends REA's ~200 tool schemas on each model call, plain chats
 * and automation runs included. A started conversation keeps the servers it
 * was created with. An entry the user changed is left alone; never throws.
 */
export async function withdrawReaMcpServer(): Promise<void> {
  try {
    const settings = await SettingsService.getSettings();
    const current = storedMcpConfig(settings);
    if (!hasNeoReaServer(current)) return;
    await SettingsService.patchMcpConfig({
      [REA_MCP_SERVER_NAME]: null,
    } as unknown as MCPConfigPatch);
  } catch {
    // The entry stays until the next conversation start removes it.
  }
}

/** Run `launch` with REA registered, and only for as long as it takes. */
export async function launchWithRea<T>(
  launch: (rea: "present" | "added" | "failed") => Promise<T>,
): Promise<T> {
  const rea = await ensureReaMcpServer();
  try {
    return await launch(rea);
  } finally {
    await withdrawReaMcpServer();
  }
}
