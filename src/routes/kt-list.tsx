import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { BookOpen, Loader2, Plus, RefreshCw, X } from "lucide-react";
import { useCreateConversation } from "#/hooks/mutation/use-create-conversation";
import { useActiveBackend } from "#/contexts/active-backend-context";
import { useKnowledgeStore } from "#/stores/knowledge-store";
import type { RepositorySnapshot } from "#/lib/knowledge/knowledge-engine";
import { waitForWorkspaceReady } from "#/lib/knowledge/conversation-provisioning";
import { generateKnowledge } from "#/lib/knowledge/generate-knowledge";
import {
  knowledgePersistenceRepository,
  type PersistedRepositorySummary,
} from "#/lib/data-platform/repositories/knowledge-repository";
import { useNavigation } from "#/context/navigation-context";
import { displayErrorToast } from "#/utils/custom-toast-handlers";
import { I18nKey } from "#/i18n/declaration";
import { OpenRepositoryDialog } from "#/components/features/home/open-repository-dialog";
import {
  labelKeyForStatus,
  ProvisioningCard,
} from "#/components/features/kt-video/provisioning-card";
import { wasGenerating } from "#/lib/knowledge/in-flight-generation";
import type { Branch, GitRepository } from "#/types/git";
import type { Provider } from "#/types/settings";
import {
  useConnectedRepositories,
  resolveCommitSha,
  type ConnectedRepositories,
  type RepoCandidate,
} from "#/lib/knowledge/connected-repositories";

/** Local-workspace repos (added via "Add Repository" → a folder) have no
 * `selected_repository` on their conversation, so useConnectedRepositories()
 * never finds them — without this, a locally-added repo would vanish from
 * /kt the moment its provisioning/generating card clears (on success OR
 * error), even though its knowledge-store entry is still there. */
/** Repos with real, previously-generated Knowledge in Supabase but no open
 * conversation right now — without this, they'd vanish from /kt entirely on
 * reload, exactly the empty-page problem this is fixing at the list level. */
interface PersistedRepositories {
  summaries: PersistedRepositorySummary[];
  /** True once the Supabase lookup has settled (with a list or with an
   * error). The list starts empty on the very first render either way, so
   * KtList must not read `summaries.length === 0` as "nothing generated"
   * until this is true — doing so flashes the empty state for the whole
   * round trip on every visit. */
  loaded: boolean;
  /** True when the lookup itself failed (auth/session error, RLS denial,
   * rejected promise) rather than genuinely finding zero generations —
   * distinct from `summaries.length === 0`, which is also true in that case
   * but doesn't say why. Lets KtList show "we can't load your data right
   * now" instead of the misleading "nothing generated yet" empty state when
   * real generations may exist and just couldn't be read. */
  error: boolean;
  /** Re-runs the Supabase lookup on demand. Unlike the connected-repositories
   * query, this effect fires once on mount and never retries on its own — a
   * real failure (a dropped connection, a transient RLS hiccup) otherwise
   * leaves the user stuck on the error state below until they reload the
   * whole page. */
  retry: () => void;
}

function usePersistedRepositories(): PersistedRepositories {
  const [state, setState] = useState<Omit<PersistedRepositories, "retry">>({
    summaries: [],
    loaded: false,
    error: false,
  });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setState((prev) => (prev.loaded ? { ...prev, loaded: false } : prev));
    (async () => {
      try {
        const { summaries, error } =
          await knowledgePersistenceRepository.listGeneratedRepositories();
        if (!cancelled) setState({ summaries, loaded: true, error });
      } catch {
        // Best-effort: an unconfigured/unreachable Supabase must not reject
        // out of this effect (an unhandled rejection) — the list still
        // renders every connected and in-memory repository, just flagged as
        // an error so a fully-empty result doesn't read as "nothing here".
        if (!cancelled) {
          setState((prev) => ({ ...prev, loaded: true, error: true }));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, retry };
}

interface AllRepositories {
  repositories: RepoCandidate[];
  /** True while either source (conversation history or the Supabase
   * generated-repositories lookup) has not answered yet. */
  isLoading: boolean;
  /** True when either source failed outright -- the Supabase
   * generated-repositories lookup (see `PersistedRepositories.error`) OR the
   * conversation-history query `useConnectedRepositories` reads from. Without
   * folding the connected half in here too, a real conversation-history fetch
   * failure (backend unreachable, auth error) resolved to the same empty
   * `connected` array as "no live conversations", which combined with no
   * persisted Supabase generations either read as the plain "nothing
   * generated yet" empty state below -- exactly the misleading-empty-state
   * bug already fixed for the persisted half alone (see the regression test
   * for INC-2), just on the other data source. */
  error: boolean;
  /** Re-runs both sources this list is built from — wired to the error
   * state's retry button. */
  retry: () => void;
}

function useAllRepositories({
  repositories: connected,
  isLoading: connectedLoading,
  isError: connectedError,
  refetch: refetchConnected,
}: ConnectedRepositories): AllRepositories {
  const byRepositoryId = useKnowledgeStore((s) => s.byRepositoryId);
  const {
    summaries: persisted,
    loaded: persistedLoaded,
    error: persistedError,
    retry: retryPersisted,
  } = usePersistedRepositories();
  const repositories = useMemo(() => {
    // Repos already generated in Supabase, regardless of whether they also
    // have a live conversation right now -- without this, a repo that's
    // BOTH connected (found via useConnectedRepositories) AND previously
    // generated would only ever match the connected branch below, which
    // has no way to know it was already generated after a reload wipes the
    // in-memory store; it would show "Generate Knowledge" (misleadingly
    // re-triggering a real generation attempt) instead of "View Knowledge".
    const persistedIds = new Set(
      persisted.map(
        (summary) =>
          `${summary.owner}/${summary.repo}@${summary.branch ?? "main"}`,
      ),
    );

    const connectedIds = new Set(connected.map((c) => c.repositoryId));
    const extra: RepoCandidate[] = [];
    for (const [id, state] of Object.entries(byRepositoryId)) {
      if (connectedIds.has(id) || state.snapshot.owner !== "local") continue;
      extra.push({
        repositoryId: id,
        owner: state.snapshot.owner,
        repo: state.snapshot.repo,
        branch: state.snapshot.branch,
        conversationUrl: state.conversationUrl,
        sessionApiKey: state.sessionApiKey,
        workingDir: state.snapshot.localPath,
      });
    }
    const known = new Set([
      ...connectedIds,
      ...extra.map((c) => c.repositoryId),
    ]);
    for (const summary of persisted) {
      const branch = summary.branch ?? "main";
      const repositoryId = `${summary.owner}/${summary.repo}@${branch}`;
      if (known.has(repositoryId)) continue;
      known.add(repositoryId);
      extra.push({
        repositoryId,
        owner: summary.owner,
        repo: summary.repo,
        branch,
        conversationUrl: null,
        sessionApiKey: null,
        workingDir: null,
        knownGenerated: true,
      });
    }
    return [...connected, ...extra].map((candidate) => ({
      ...candidate,
      knownGenerated:
        candidate.knownGenerated || persistedIds.has(candidate.repositoryId),
    }));
  }, [connected, byRepositoryId, persisted]);
  const retry = useCallback(() => {
    retryPersisted();
    refetchConnected();
  }, [retryPersisted, refetchConnected]);
  return {
    repositories,
    isLoading: connectedLoading || !persistedLoaded,
    error: persistedError || connectedError,
    retry,
  };
}

async function resolveSnapshot(
  candidate: RepoCandidate,
): Promise<RepositorySnapshot> {
  if (!candidate.workingDir) {
    throw new Error(
      "This repository's workspace hasn't finished provisioning yet — open its conversation and try again once it's ready.",
    );
  }
  const commitSha = await resolveCommitSha(
    candidate.owner,
    candidate.repo,
    candidate.workingDir,
    candidate.conversationUrl,
    candidate.sessionApiKey,
  );
  return {
    repositoryId: candidate.repositoryId,
    owner: candidate.owner,
    repo: candidate.repo,
    branch: candidate.branch,
    commitSha,
    localPath: candidate.workingDir,
  };
}

function RepoCard({ candidate }: { candidate: RepoCandidate }) {
  const { t } = useTranslation("openhands");
  const { navigate } = useNavigation();
  const { backend } = useActiveBackend();
  const state = useKnowledgeStore(
    (s) => s.byRepositoryId[candidate.repositoryId],
  );
  const startGenerating = useKnowledgeStore((s) => s.startGenerating);
  const setProgress = useKnowledgeStore((s) => s.setProgress);
  const setReady = useKnowledgeStore((s) => s.setReady);
  const setError = useKnowledgeStore((s) => s.setError);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // `setError` in the knowledge store only ever updates an entry that
  // already exists, so a failure before `startGenerating` runs (no working
  // dir yet, or the commit never resolves) would leave no visible trace at
  // all once the toast faded. Keep it on the card too.
  const [submitError, setSubmitError] = useState<string | null>(null);

  const isGenerating = state?.status === "generating" || isSubmitting;
  // The store deliberately keeps a prior `knowledge` payload intact when a
  // regeneration fails (see `startGenerating` in knowledge-store.ts) so a
  // failed refresh doesn't hide real, still-valid content -- kt-repository.tsx
  // and kt-page.tsx both key their "has real content" branch off
  // `state.knowledge` for exactly that reason. This card checked only
  // `status === "ready"`, so a repo whose last regeneration attempt failed
  // (`status: "error"`, `knowledge` still populated) rendered "Generate"
  // instead of "View Knowledge", hiding a working Docs/Graph/Video entry
  // behind a button that looks like nothing has been generated yet.
  const isReady =
    Boolean(state?.knowledge) || (!state && candidate.knownGenerated);
  const errorMessage =
    (state?.status === "error" ? state.error : null) ?? submitError;

  const handleGenerate = async ({ resumed = false } = {}) => {
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const snapshot = await resolveSnapshot(candidate);
      await generateKnowledge(
        snapshot,
        candidate.conversationUrl,
        candidate.sessionApiKey,
        { startGenerating, setProgress, setReady, setError },
        // Nobody asked for the page to change when it was only picked up.
        (path) => !resumed && navigate?.(path),
        {},
        backend.id,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setError(candidate.repositoryId, message);
      setSubmitError(message);
      displayErrorToast(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  // A reload loses the job this page was waiting for: join it again.
  const shouldResume =
    !state &&
    !isReady &&
    !isSubmitting &&
    !submitError &&
    Boolean(candidate.workingDir) &&
    wasGenerating(backend.id, candidate.repositoryId);
  useEffect(() => {
    if (shouldResume) void handleGenerate({ resumed: true });
  }, [shouldResume]);

  return (
    <div
      data-testid="kt-repo-card"
      className="instrument-panel ame-card flex flex-col gap-3 p-4"
    >
      <div className="flex items-center gap-2">
        <BookOpen className="size-4 text-[var(--oh-muted)]" aria-hidden />
        <span className="text-sm font-medium text-[var(--oh-foreground)]">
          {candidate.owner}/{candidate.repo}
        </span>
        <span className="text-xs text-[var(--oh-muted)]">
          {candidate.branch}
        </span>
      </div>

      {isReady ? (
        <button
          type="button"
          onClick={() =>
            navigate?.(`/kt/${encodeURIComponent(candidate.repositoryId)}`)
          }
          className="ame-btn-secondary ame-btn-sm self-start"
        >
          {t(I18nKey.KT$VIEW_KNOWLEDGE)}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void handleGenerate()}
          disabled={isGenerating}
          data-testid="kt-generate-button"
          className="ame-btn-primary ame-btn-sm self-start disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isGenerating ? (
            <span
              className="flex items-center gap-1.5"
              role="status"
              aria-live="polite"
            >
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
              {state?.progress?.status
                ? `${t(labelKeyForStatus(state.progress.status))}${
                    state.progress.pages_total
                      ? ` ${t(I18nKey.KT$PROVISIONING_PAGE_COUNT, {
                          done: state.progress.pages_done ?? 0,
                          total: state.progress.pages_total,
                        })}`
                      : ""
                  }…`
                : t(I18nKey.KT$STARTING)}
            </span>
          ) : (
            t(I18nKey.KT$GENERATE)
          )}
        </button>
      )}
      {errorMessage && (
        <p
          data-testid="kt-generate-error"
          role="alert"
          className="text-xs text-[var(--error-500)]"
        >
          {errorMessage}
        </p>
      )}
    </div>
  );
}

/** Renders every in-flight "Add Repository" flow — visible immediately on
 * selection, before a conversation/workspace/commit even exists yet, and
 * stays visible through DeepWiki generation. This is the persistent
 * "trigger" the user watches; it's driven entirely by the knowledge store,
 * so it survives navigating away from /kt and back.
 *
 * `knownRepositoryIds` excludes any repositoryId that already has its own
 * `RepoCard` below (every entry in `KtList`'s `repositories` list) — without
 * it, a repo generating via a `RepoCard`'s own "Generate" button (an
 * already-connected repo with no Knowledge yet) rendered a second,
 * duplicate progress card here the moment its conversation appeared in
 * `useConnectedRepositories()`, and the same happened for the Add Repository
 * flow itself once its freshly-created conversation was picked up by that
 * same polled list — two cards showing (and, on failure, duplicating) the
 * exact same progress/error for one repository. */
function ProvisioningCards({
  knownRepositoryIds,
}: {
  knownRepositoryIds: Set<string>;
}) {
  const provisioning = useKnowledgeStore((s) => s.provisioningByRepositoryId);
  const generating = useKnowledgeStore((s) => s.byRepositoryId);
  const clearProvisioning = useKnowledgeStore((s) => s.clearProvisioning);

  // A provisioning entry can name the same repositoryId as an already-known
  // repository (e.g. re-running "Add Repository" for a repo/branch that's
  // already connected or previously generated, which already has its own
  // `RepoCard` below) -- without this filter, the two rendered side by side
  // for the same repository, exactly the duplicate-card problem the
  // `generatingIds` filter below already guards against for the
  // provisioning-is-done/generating-or-error phase.
  const provisioningIds = Object.keys(provisioning).filter(
    (id) => !knownRepositoryIds.has(id),
  );
  const generatingIds = Object.keys(generating).filter(
    (id) =>
      (generating[id].status === "generating" ||
        generating[id].status === "error") &&
      !(id in provisioning) &&
      !knownRepositoryIds.has(id),
  );

  if (provisioningIds.length === 0 && generatingIds.length === 0) return null;

  return (
    <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
      {provisioningIds.map((id) => {
        const p = provisioning[id];
        return (
          <ProvisioningCard
            key={id}
            owner={p.owner}
            repo={p.repo}
            branch={p.branch}
            provisioningStage={p.stage}
            deepWikiStatus={null}
            error={p.error}
            onDismiss={() => clearProvisioning(id)}
          />
        );
      })}
      {generatingIds.map((id) => {
        const g = generating[id];
        return (
          <ProvisioningCard
            key={id}
            owner={g.snapshot.owner}
            repo={g.snapshot.repo}
            branch={g.snapshot.branch}
            provisioningStage={null}
            deepWikiStatus={g.progress?.status ?? "pending"}
            lastNonTerminalStatus={g.lastNonTerminalStatus}
            pagesDone={g.progress?.pages_done}
            pagesTotal={g.progress?.pages_total}
            error={g.error}
          />
        );
      })}
    </div>
  );
}

function AddRepositoryTrigger() {
  const { t } = useTranslation("openhands");
  const { navigate } = useNavigation();
  const { backend } = useActiveBackend();
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const { mutateAsync: createConversation } = useCreateConversation();

  const startProvisioning = useKnowledgeStore((s) => s.startProvisioning);
  const setProvisioningStage = useKnowledgeStore((s) => s.setProvisioningStage);
  const setProvisioningError = useKnowledgeStore((s) => s.setProvisioningError);
  const clearProvisioning = useKnowledgeStore((s) => s.clearProvisioning);
  const startGenerating = useKnowledgeStore((s) => s.startGenerating);
  const setProgress = useKnowledgeStore((s) => s.setProgress);
  const setReady = useKnowledgeStore((s) => s.setReady);
  const setError = useKnowledgeStore((s) => s.setError);

  const runFlow = async (
    repositoryId: string,
    owner: string,
    repo: string,
    branch: string,
    createVariables: Parameters<typeof createConversation>[0],
  ) => {
    startProvisioning(repositoryId, { owner, repo, branch });
    try {
      const created = await createConversation(createVariables);
      setProvisioningStage(repositoryId, "provisioning_workspace");
      const conversation = await waitForWorkspaceReady(
        created.conversation_id,
        created.task_id,
      );
      setProvisioningStage(repositoryId, "resolving_commit");
      const workingDir = conversation.workspace!.working_dir!.trim();
      const commitSha = await resolveCommitSha(
        owner,
        repo,
        workingDir,
        conversation.conversation_url,
        conversation.session_api_key,
      );
      clearProvisioning(repositoryId);
      await generateKnowledge(
        {
          repositoryId,
          owner,
          repo,
          branch,
          commitSha,
          localPath: workingDir,
        },
        conversation.conversation_url,
        conversation.session_api_key,
        { startGenerating, setProgress, setReady, setError },
        (path) => navigate?.(path),
        {},
        backend.id,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setProvisioningError(repositoryId, message);
      displayErrorToast(message);
    }
  };

  const handleRepositoryConfirm = (selection: {
    repository: GitRepository;
    branch: Branch;
    provider: Provider | null;
  }) => {
    setIsDialogOpen(false);
    const [owner, repo] = selection.repository.full_name.split("/");
    const branch = selection.branch.name;
    const repositoryId = `${selection.repository.full_name}@${branch}`;
    void runFlow(
      repositoryId,
      owner ?? "unknown",
      repo ?? selection.repository.full_name,
      branch,
      {
        repository: {
          name: selection.repository.full_name,
          gitProvider: selection.provider ?? selection.repository.git_provider,
          branch,
        },
        entryPoint: "kt_add_repository",
      },
    );
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setIsDialogOpen(true)}
        data-testid="kt-add-repository-button"
        className="ame-btn-primary ame-btn-sm flex items-center gap-1.5"
      >
        <Plus className="size-3.5" aria-hidden />
        {t(I18nKey.KT$ADD_REPOSITORY)}
      </button>

      <OpenRepositoryDialog
        isOpen={isDialogOpen}
        onClose={() => setIsDialogOpen(false)}
        onConfirm={handleRepositoryConfirm}
      />
    </>
  );
}

function KtList() {
  const { t } = useTranslation("openhands");
  const { repositories, isLoading, error, retry } = useAllRepositories(
    useConnectedRepositories(),
  );
  const [search, setSearch] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const knownRepositoryIds = useMemo(
    () => new Set(repositories.map((candidate) => candidate.repositoryId)),
    [repositories],
  );

  // Focuses the search box on "/" so a repo list with many entries doesn't
  // require a mouse click just to start filtering -- skipped whenever the
  // keypress already targets an editable element (another text field, or a
  // held modifier that changes the key's meaning) so normal typing/shortcuts
  // elsewhere on the page are never intercepted.
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey)
        return;
      const target = event.target as HTMLElement | null;
      if (
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.isContentEditable
      )
        return;
      event.preventDefault();
      searchInputRef.current?.focus();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return repositories;
    return repositories.filter((candidate) =>
      `${candidate.owner}/${candidate.repo}`.toLowerCase().includes(query),
    );
  }, [repositories, search]);

  return (
    <main className="min-h-full" data-testid="kt-list">
      <div className="mx-auto max-w-4xl p-6">
        <div className="mb-6 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookOpen
              className="size-5 text-[var(--oh-foreground)]"
              aria-hidden
            />
            <h1 className="text-xl font-semibold text-[var(--oh-foreground)]">
              {t(I18nKey.KT$TITLE)}
            </h1>
          </div>
          <AddRepositoryTrigger />
        </div>
        <p className="mb-6 text-sm text-[var(--oh-muted)]">
          {t(I18nKey.KT$SUBTITLE)}
        </p>

        <ProvisioningCards knownRepositoryIds={knownRepositoryIds} />

        {repositories.length === 0 && isLoading ? (
          // Neither source has answered yet: a neutral placeholder, never
          // the "no repositories" copy — that would flash on every visit
          // for as long as the Supabase round trip takes.
          <div
            data-testid="kt-list-loading"
            role="status"
            className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-[var(--oh-border)] p-8 text-sm text-[var(--oh-muted)]"
          >
            <Loader2 className="size-4 animate-spin" aria-hidden />
            {t(I18nKey.KT$LOADING)}
          </div>
        ) : repositories.length === 0 && error ? (
          // The Supabase lookup itself failed (auth/session error, RLS
          // denial) rather than genuinely finding zero generations — never
          // render the "nothing generated yet" copy here, since real
          // generations may exist and just couldn't be read.
          <div
            data-testid="kt-list-error"
            role="alert"
            className="rounded-lg border border-dashed border-[var(--error-500)] p-8 text-center text-sm text-[var(--error-500)]"
          >
            <RefreshCw className="mx-auto mb-2 size-5" aria-hidden />
            <p>{t(I18nKey.KT$LOAD_ERROR)}</p>
            <button
              type="button"
              onClick={retry}
              data-testid="kt-list-retry"
              className="mt-3 rounded-md border border-[var(--error-500)] px-3 py-1.5 text-sm font-medium text-[var(--error-500)] hover:bg-[var(--error-bg-subtle)]"
            >
              {t(I18nKey.KT$RETRY)}
            </button>
          </div>
        ) : repositories.length === 0 ? (
          <div
            role="status"
            className="rounded-lg border border-dashed border-[var(--oh-border)] p-8 text-center text-sm text-[var(--oh-muted)]"
          >
            <RefreshCw className="mx-auto mb-2 size-5" aria-hidden />
            {t(I18nKey.KT$EMPTY)}
          </div>
        ) : (
          <>
            <div className="relative mb-4">
              <input
                ref={searchInputRef}
                type="text"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t(I18nKey.KT$SEARCH_PLACEHOLDER)}
                aria-label={t(I18nKey.KT$SEARCH_PLACEHOLDER)}
                data-testid="kt-search-input"
                className="w-full rounded-md border border-[var(--oh-border)] bg-transparent px-3 py-2 pr-9 text-sm text-[var(--oh-foreground)] placeholder:text-[var(--oh-muted)]"
              />
              {search ? (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label={t(I18nKey.COMMAND_MENU$CLEAR_SEARCH_LABEL)}
                  data-testid="kt-search-clear"
                  className="absolute inset-y-0 right-0 flex items-center px-2.5 text-[var(--oh-muted)] hover:text-[var(--oh-foreground)]"
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              ) : (
                <kbd
                  aria-label={t(I18nKey.KT$SEARCH_SHORTCUT_HINT)}
                  data-testid="kt-search-shortcut-hint"
                  className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2.5 text-xs text-[var(--oh-muted)]"
                >
                  /
                </kbd>
              )}
            </div>
            {filtered.length === 0 ? (
              <div
                data-testid="kt-search-no-results"
                role="status"
                className="rounded-lg border border-dashed border-[var(--oh-border)] p-8 text-center text-sm text-[var(--oh-muted)]"
              >
                {t(I18nKey.KT$SEARCH_NO_RESULTS, { query: search.trim() })}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {filtered.map((candidate) => (
                  <RepoCard
                    key={candidate.repositoryId}
                    candidate={candidate}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}

export default KtList;
