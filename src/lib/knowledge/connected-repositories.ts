import { useMemo } from "react";
import { usePaginatedConversations } from "#/hooks/query/use-paginated-conversations";
import AgentServerGitService from "#/api/git-service/agent-server-git-service.api";
import { getGitPath } from "#/utils/get-git-path";
import { readCheckoutHeadSha } from "#/lib/knowledge/checkout-head";

export interface RepoCandidate {
  repositoryId: string;
  owner: string;
  repo: string;
  branch: string;
  conversationUrl: string | null;
  sessionApiKey: string | null;
  workingDir: string | null;
  /** True for a repo sourced from Supabase with no live store entry and no
   * open conversation — RepoCard treats this the same as "ready" (real
   * knowledge exists, just not loaded into memory yet; opening it triggers
   * kt-repository.tsx's cold rehydration). */
  knownGenerated?: boolean;
}

export interface ConnectedRepositories {
  repositories: RepoCandidate[];
  /** True until the conversation history query has produced an answer.
   * Callers must not read an empty `repositories` as "this repo has no live
   * conversation" while this is true — the list starts empty on the very
   * first render whether or not one exists. */
  isLoading: boolean;
  /** True when the conversation history query itself failed (e.g. the
   * backend is unreachable). An empty `repositories` here means "we don't
   * know", not "there really are none" — callers must not read it as the
   * latter, the same way they must not while `isLoading` is true. */
  isError: boolean;
  /** Re-runs the conversation history query on demand. The query already
   * polls every 10s on its own, but a caller surfacing `isError` to the user
   * (e.g. kt-list.tsx's retry button) needs a way to retry immediately
   * instead of making them wait out the rest of that interval. */
  refetch: () => void;
}

/** One entry per distinct repository with a live conversation right now,
 * sourced from real conversation history — shared by kt-list.tsx (to list
 * repos) and kt-repository.tsx (to upgrade a cold/Supabase-only Docs entry
 * to a real live one with a usable session, whenever one is available). */
export function useConnectedRepositories(): ConnectedRepositories {
  const { data, isLoading, isError, refetch } = usePaginatedConversations(100);
  const repositories = useMemo(() => {
    const conversations = data?.pages.flatMap((page) => page.items) ?? [];
    const byRepo = new Map<string, RepoCandidate>();
    for (const conversation of conversations) {
      const repoSlug = conversation.selected_repository;
      if (!repoSlug) continue;
      const [owner, repo] = repoSlug.split("/");
      if (!owner || !repo) continue;
      const branch = conversation.selected_branch ?? "main";
      const repositoryId = `${repoSlug}@${branch}`;
      if (byRepo.has(repositoryId)) continue;
      byRepo.set(repositoryId, {
        repositoryId,
        owner,
        repo,
        branch,
        conversationUrl: conversation.conversation_url,
        sessionApiKey: conversation.session_api_key,
        workingDir: conversation.workspace?.working_dir?.trim() || null,
      });
    }
    return Array.from(byRepo.values());
  }, [data]);
  return {
    repositories,
    isLoading,
    isError,
    refetch: () => {
      void refetch();
    },
  };
}

const COMMIT_POLL_INTERVAL_MS = 2000;
// A real `git clone` for a GitHub-connected repo isn't a provisioning-layer
// step -- it's delegated to the agent's first conversational turn (a
// prepended "run: git clone ..." instruction), which only starts running
// after the agent loop spins up and the LLM decides to invoke its terminal
// tool. `waitForWorkspaceReady` resolves as soon as a working_dir PATH
// exists (often near-instantly for the local backend), well before that
// clone has had any time to run -- confirmed by direct reproduction: a real
// repo with real commits returned `{commits: [], has_more: false}` seconds
// after being added, and had real commits moments later once the clone
// actually finished. Poll instead of a single one-shot check.
const COMMIT_POLL_TIMEOUT_MS = 90_000;
const COMMIT_LOOKUP_CANCELLED = "commit lookup cancelled";

export interface ResolveCommitShaOptions {
  /** Checked between polls; once true the wait stops and this rejects. */
  isCancelled?: () => boolean;
}

export async function resolveCommitSha(
  owner: string,
  repo: string,
  workingDir: string,
  conversationUrl: string | null,
  sessionApiKey: string | null,
  options: ResolveCommitShaOptions = {},
): Promise<string> {
  const gitPath = getGitPath(`${owner}/${repo}`, workingDir);
  const deadline = Date.now() + COMMIT_POLL_TIMEOUT_MS;
  const isCancelled = options.isCancelled ?? (() => false);

  for (;;) {
    if (isCancelled()) throw new Error(COMMIT_LOOKUP_CANCELLED);
    const commitsPage = await AgentServerGitService.getGitCommits(
      conversationUrl,
      sessionApiKey,
      gitPath,
    );
    const listedSha = commitsPage?.commits[0]?.sha;
    if (listedSha) return listedSha;
    // `/api/git/commits` lists only commits made since the conversation
    // started, so a finished clone with no new work is still an empty page.
    // The clone's own HEAD is the answer there.
    const headSha = await readCheckoutHeadSha(
      conversationUrl,
      sessionApiKey,
      gitPath,
      { requireClone: true },
    );
    if (headSha) return headSha;

    if (isCancelled()) throw new Error(COMMIT_LOOKUP_CANCELLED);
    if (Date.now() >= deadline) {
      throw new Error(
        "Couldn't resolve a commit for this repository after waiting for the clone to finish — it may not have any commits yet, or the clone may have failed. Check the conversation for details.",
      );
    }
    await new Promise((resolve) =>
      setTimeout(resolve, COMMIT_POLL_INTERVAL_MS),
    );
  }
}
