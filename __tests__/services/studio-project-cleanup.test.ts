// @spec BF-412 — a deleted Neo ME project stops its agent and removes its own checkout
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetActiveStoreForTests,
  setActiveSelection,
  setRegisteredBackends,
} from "#/api/backend-registry/active-store";
import type { Backend } from "#/api/backend-registry/types";
import {
  releaseDeletedNeoMeProject,
  stopDeletedProjectAgent,
} from "#/services/studio-project-cleanup";

const { executeCommandMock, pauseConversationMock } = vi.hoisted(() => ({
  executeCommandMock: vi.fn(),
  pauseConversationMock: vi.fn(),
}));

vi.mock("@openhands/typescript-client/clients", () => ({
  BashClient: vi.fn(function BashClientMock() {
    return { executeCommand: executeCommandMock };
  }),
}));

vi.mock("#/api/agent-server-client-options", () => ({
  getAgentServerClientOptions: vi.fn(() => ({ host: "http://local" })),
}));

vi.mock("#/hooks/mutation/conversation-mutation-utils", () => ({
  pauseConversation: pauseConversationMock,
}));

const localBackend: Backend = {
  id: "local-1",
  name: "Local",
  host: "http://local",
  apiKey: "k",
  kind: "local",
};

const repoProject = {
  conversationId: "conv-1",
  source: {
    kind: "repository" as const,
    name: "acme/app",
    workspaceKey: "me_1a2b",
  },
};

describe("releaseDeletedNeoMeProject", () => {
  beforeEach(() => {
    __resetActiveStoreForTests();
    setRegisteredBackends([localBackend]);
    setActiveSelection({ backendId: localBackend.id, orgId: null });
    vi.stubEnv("VITE_WORKING_DIR", "/srv/ws");
    executeCommandMock.mockResolvedValue({ exit_code: 0 });
    pauseConversationMock.mockResolvedValue({ success: true });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("stops the agent and removes only the project's own folder", async () => {
    await releaseDeletedNeoMeProject(repoProject);

    expect(pauseConversationMock).toHaveBeenCalledWith("conv-1");
    expect(executeCommandMock).toHaveBeenCalledTimes(1);
    expect(executeCommandMock.mock.calls[0][0]).toBe(
      "rm -rf -- '/srv/ws/projects/me_1a2b'",
    );
  });

  it("leaves shared, picked or unsafely named folders alone", async () => {
    await releaseDeletedNeoMeProject({
      conversationId: null,
      source: { kind: "repository", name: "acme/app" },
    });
    await releaseDeletedNeoMeProject({
      conversationId: null,
      source: { kind: "folder", name: "/Users/me/app" },
    });
    await releaseDeletedNeoMeProject({
      conversationId: null,
      source: { ...repoProject.source, workspaceKey: "../.." },
    });
    vi.stubEnv("VITE_WORKING_DIR", "workspace/project");
    await releaseDeletedNeoMeProject(repoProject);

    expect(executeCommandMock).not.toHaveBeenCalled();
  });

  it("only stops the agent on a Cloud backend, whose disk is not ours to clean", async () => {
    setRegisteredBackends([{ ...localBackend, id: "cloud-1", kind: "cloud" }]);
    setActiveSelection({ backendId: "cloud-1", orgId: null });

    await releaseDeletedNeoMeProject(repoProject);

    expect(pauseConversationMock).toHaveBeenCalledWith("conv-1");
    expect(executeCommandMock).not.toHaveBeenCalled();
  });

  it("never fails the delete when the runtime is unreachable", async () => {
    pauseConversationMock.mockRejectedValue(new Error("gone"));
    executeCommandMock.mockRejectedValue(new Error("offline"));

    await expect(releaseDeletedNeoMeProject(repoProject)).resolves.toBe(
      undefined,
    );
  });

  it("stops a deleted Synth or Test project's agent without touching files", async () => {
    await stopDeletedProjectAgent("conv-9");
    await stopDeletedProjectAgent(null);

    expect(pauseConversationMock).toHaveBeenCalledTimes(1);
    expect(pauseConversationMock).toHaveBeenCalledWith("conv-9");
    expect(executeCommandMock).not.toHaveBeenCalled();
  });
});
