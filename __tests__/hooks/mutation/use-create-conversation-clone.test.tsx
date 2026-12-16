import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import AgentProfilesService from "#/api/agent-profiles-service/agent-profiles-service.api";
import SettingsService from "#/api/settings-service/settings-service.api";
import WorkspacesService from "#/api/workspaces-service/workspaces-service.api";
import { useCreateConversation } from "#/hooks/mutation/use-create-conversation";
import {
  CLONE_INSTRUCTION_PREFIX,
  stripCloneInstruction,
} from "#/lib/git/clone-instruction";
import type { Settings } from "#/types/settings";

vi.mock("#/hooks/use-tracking", () => ({
  useTracking: () => ({ trackConversationCreated: vi.fn() }),
}));
vi.mock("#/contexts/active-backend-context", () => ({
  useActiveBackend: () => ({
    backend: { id: "local-1", kind: "local" },
    orgId: null,
  }),
}));
vi.mock("#/api/agent-server-home", () => ({
  resolveAbsoluteAgentServerPath: async (path: string) => `/home/u/${path}`,
}));
vi.mock("#/api/git-service/mint-local-github-clone-credential", () => ({
  GITHUB_CLONE_SECRET_NAME: "GITHUB_TOKEN",
  mintLocalGithubCloneCredential: async () => "github.com",
}));

const REPO = "acme/app";

/** The instruction the agent receives for a conversation on this branch. */
async function cloneInstructionFor(branch?: string): Promise<string> {
  const create = vi
    .spyOn(AgentServerConversationService, "createConversation")
    .mockResolvedValue({
      id: "task-id",
      app_conversation_id: null,
      agent_server_url: "http://agent-server.local",
    } as never);
  const { result } = renderHook(() => useCreateConversation(), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={new QueryClient()}>
        {children}
      </QueryClientProvider>
    ),
  });
  await result.current.mutateAsync({
    query: "hi",
    repository: { name: REPO, gitProvider: "github", branch },
  });
  return create.mock.lastCall?.[0]?.conversationInstructions ?? "";
}

/** The command on the instruction's first line, as the agent would run it. */
const commandOf = (instruction: string) =>
  instruction.slice(CLONE_INSTRUCTION_PREFIX.length).split("\n")[0];

describe("the clone command sent with a GitHub repository", () => {
  let root: string;
  let checkout: string;
  let env: NodeJS.ProcessEnv;

  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  const run = (command: string) =>
    execFileSync("bash", ["-c", command], {
      cwd: checkout,
      env,
      encoding: "utf8",
      stdio: "pipe",
    });

  beforeEach(() => {
    vi.spyOn(SettingsService, "getSettings").mockResolvedValue({
      llm_api_key_set: true,
    } as unknown as Settings);
    vi.spyOn(AgentProfilesService, "listProfiles").mockResolvedValue({
      profiles: [],
      active_agent_profile_id: null,
    } as never);
    vi.spyOn(WorkspacesService, "listWorkspaces").mockResolvedValue({
      workspaces: [],
      workspaceParents: [],
    } as never);
    vi.spyOn(WorkspacesService, "addWorkspaces").mockResolvedValue({
      workspaces: [],
      workspaceParents: [],
    } as never);

    root = mkdtempSync(join(tmpdir(), "clone-command-"));
    checkout = join(root, "checkout");
    const origin = join(root, "remotes", `${REPO}.git`);
    mkdirSync(checkout);
    mkdirSync(origin, { recursive: true });
    // github.com resolves to the local remotes folder, so the real command
    // runs end to end without a network.
    env = {
      PATH: process.env.PATH,
      HOME: root,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@example.com",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@example.com",
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: `url.file://${join(root, "remotes")}/.insteadOf`,
      GIT_CONFIG_VALUE_0: "https://github.com/",
    };
    git(origin, "init", "-q", "-b", "main");
    git(origin, "commit", "-q", "--allow-empty", "-m", "first");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  const addBranch = (branch: string) =>
    git(
      join(root, "remotes", `${REPO}.git`),
      "update-ref",
      `refs/heads/${branch}`,
      "main",
    );

  it("checks out a normal branch, on the first clone and on a later update", async () => {
    addBranch("feature/login-2");
    const command = commandOf(await cloneInstructionFor("feature/login-2"));

    run(command);
    expect(git(checkout, "rev-parse", "--abbrev-ref", "HEAD")).toBe(
      "feature/login-2",
    );

    git(checkout, "checkout", "-q", "-b", "elsewhere");
    run(command);
    expect(git(checkout, "rev-parse", "--abbrev-ref", "HEAD")).toBe(
      "feature/login-2",
    );
  });

  it.each(["main", "feature/login-2", undefined])(
    "fetches the code into a folder the agent server already ran `git init` in (branch %s)",
    async (branch) => {
      // The agent server turns every working folder into a git repository
      // with its own empty commit before the agent's first turn.
      addBranch("feature/login-2");
      git(checkout, "init", "-q", "-b", "master");
      git(checkout, "commit", "-q", "--allow-empty", "-m", "baseline");
      const command = commandOf(await cloneInstructionFor(branch));

      run(command);

      expect(git(checkout, "log", "--format=%s")).toBe("first");
      expect(
        git(checkout, "rev-parse", "--abbrev-ref", "HEAD@{upstream}"),
      ).toBe(`origin/${branch ?? "main"}`);
    },
  );

  it("gets the code on the next chat when the first attempt could not reach the repository", async () => {
    git(checkout, "init", "-q", "-b", "main");
    git(checkout, "commit", "-q", "--allow-empty", "-m", "baseline");
    const command = commandOf(await cloneInstructionFor("main"));
    renameSync(join(root, "remotes"), join(root, "offline"));
    run(command);
    renameSync(join(root, "offline"), join(root, "remotes"));

    run(command);

    expect(git(checkout, "log", "--format=%s")).toBe("first");
  });

  it.each([
    "x$(touch${IFS}pwned)",
    "x`touch${IFS}pwned`",
    "x;touch${IFS}pwned",
    "x&&touch${IFS}pwned",
    "x|touch${IFS}pwned",
    "x';touch${IFS}pwned;'",
    'x";touch${IFS}pwned;"',
  ])("treats the hostile branch name %s as a name only", async (branch) => {
    addBranch(branch);
    const command = commandOf(await cloneInstructionFor(branch));

    run(command);
    run(command);

    expect(existsSync(join(checkout, "pwned"))).toBe(false);
    expect(git(checkout, "rev-parse", "--abbrev-ref", "HEAD")).toBe(branch);
  });

  it("never passes a branch name starting with a dash as an option", async () => {
    addBranch("--orphan=pwned");
    const command = commandOf(await cloneInstructionFor("--orphan=pwned"));

    run(command);

    expect(git(checkout, "rev-parse", "HEAD")).toBe(
      git(checkout, "rev-parse", "refs/remotes/origin/--orphan=pwned"),
    );
  });

  it("asks the agent not to bring the setup up, and hides all of it from the transcript", async () => {
    const instruction = await cloneInstructionFor("x';touch${IFS}pwned;'");

    expect(instruction).toMatch(/do not mention .* unless it fails/i);
    expect(stripCloneInstruction(`hi\n\n${instruction}`)).toBe("hi");
    expect(stripCloneInstruction(`${instruction}\n\nFocus on tests`)).toBe(
      "\n\nFocus on tests",
    );
  });
});
