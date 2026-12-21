import { beforeEach, describe, expect, it, vi } from "vitest";
import { getConnectorManifest } from "#/lib/environment/registry";
import { RUNTIME_PROBE_BODY_MARKER } from "#/lib/environment/runtime-connection";
import { checkConnectionFromRuntime } from "#/services/runtime-connection-check";

const runtime = vi.hoisted(() => ({
  executeCommand: vi.fn(),
  uploadTextFile: vi.fn(),
}));

vi.mock("@openhands/typescript-client/clients", async (original) => ({
  ...(await original<object>()),
  BashClient: class {
    executeCommand = runtime.executeCommand;
  },
  FileClient: class {
    uploadTextFile = runtime.uploadTextFile;
  },
}));

describe("checkConnectionFromRuntime", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sends a key that belongs in the body as a file and deletes it afterwards", async () => {
    runtime.executeCommand.mockResolvedValue({
      stdout: `RC=0 CODE=401\n${RUNTIME_PROBE_BODY_MARKER}\n{}`,
    });

    const result = await checkConnectionFromRuntime({
      manifest: getConnectorManifest("posthog")!,
      config: { instanceHost: "posthog.corp" },
      credentials: { projectApiKey: "phc_wrong" },
    });

    const [body, file] = runtime.uploadTextFile.mock.calls.find(([content]) =>
      String(content).includes("phc_wrong"),
    )!;
    const commands = runtime.executeCommand.mock.calls.map(
      ([{ command }]) => command as string,
    );
    expect(JSON.parse(body)).toMatchObject({ token: "phc_wrong" });
    expect(commands[0]).toContain(`@'${file}'`);
    expect(commands.at(-1)).toContain(`rm -f`);
    expect(commands.at(-1)).toContain(file);
    expect(commands.join("\n")).not.toContain("phc_wrong");
    expect(result).toMatchObject({
      status: "failed",
      attempt: { failure: "unauthorized" },
    });
  });
});
