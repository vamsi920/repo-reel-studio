import {
  DeepWikiKnowledgeEngine,
  type RepositorySnapshot,
  KnowledgeRepository,
} from "./knowledge-engine";
import { useKnowledgeStore } from "#/stores/knowledge-store";
import { displayErrorToast } from "#/utils/custom-toast-handlers";
import {
  ensureCodeEvidence,
  upgradeCodeEvidenceInBackground,
} from "./pre-analysis";
import { reviewKnowledgeQuality } from "./quality-review";
import { repairInvalidDiagrams } from "./mermaid-repair";
import { resolvePersistenceIds } from "#/lib/data-platform/repositories/repository-identity";
import { knowledgePersistenceRepository } from "#/lib/data-platform/repositories/knowledge-repository";
import {
  computeWorkspaceId,
  submitMemoryCandidate,
} from "#/lib/workspace-memory";
import {
  exportKtToWorkspace,
  KT_INDEX_FILE,
  KT_PAGES_DIR,
} from "./kt-workspace-export";
import { resolveAppRoute } from "#/lib/model-routing/app-side";
import {
  clearGenerationMark,
  markGenerationStarted,
} from "./in-flight-generation";

/** Fire-and-forget, mirrors src/api/workspace-memory/workspace-memory-supabase-sync.ts's
 * queueSupabaseMemorySync pattern — never blocks or fails generation. Both
 * steps are chained under one `.catch()` (not just the first, as an earlier
 * version of this function had) so an unreachable/unconfigured Supabase, an
 * RLS denial, or any other rejection from either `resolvePersistenceIds` or
 * `saveFullKnowledge` is swallowed here instead of surfacing as an unhandled
 * promise rejection — this pipeline has already succeeded and shown the user
 * real generated Knowledge; losing the background Supabase mirror is a
 * silent, best-effort loss, not a user-facing one. */
function queueKnowledgePersistence(
  snapshot: RepositorySnapshot,
  backendId: string | null,
  knowledge: KnowledgeRepository,
) {
  if (!backendId) return;
  void resolvePersistenceIds({
    owner: snapshot.owner,
    repo: snapshot.repo,
    branch: snapshot.branch,
    localPath: snapshot.localPath,
    backendId,
  })
    .then((ids) => {
      if (!ids) return undefined;
      return knowledgePersistenceRepository.saveFullKnowledge(
        ids.repositoryUuid,
        ids.workspaceId,
        snapshot.branch,
        knowledge,
      );
    })
    .catch(() => {});
}

/** Fire-and-forget: writes the KT docs into the workspace as files under
 * `.neodevex/kt/` so agents can read them, then pins a workspace-memory
 * convention pointing every agent at them. Best-effort like the Supabase
 * mirror above -- a failed export never fails generation. */
function queueKtWorkspaceExport(
  snapshot: RepositorySnapshot,
  conversationUrl: string | null,
  sessionApiKey: string | null,
  backendId: string | null,
  knowledge: KnowledgeRepository,
) {
  if (!conversationUrl || !snapshot.localPath) return;
  void exportKtToWorkspace(
    { conversationUrl, sessionApiKey, workingDir: snapshot.localPath },
    knowledge,
    snapshot,
  )
    .then((result) => {
      if (!result.ok) return;
      const workspaceId = computeWorkspaceId(backendId, snapshot.localPath);
      if (!workspaceId) return;
      submitMemoryCandidate({
        workspaceId,
        kind: "convention",
        subject: "kt-docs:location",
        statement: `KT docs for this repository live in ${KT_INDEX_FILE} (architecture map) and ${KT_PAGES_DIR}/ (one page per area). Read them before planning changes; if a doc and the code disagree, trust the code.`,
        tags: ["kt-docs", "knowledge"],
        pinned: true,
        provenance: {
          source: "knowledge-reference",
          sourceId: snapshot.repositoryId,
          conversationId: null,
          repositoryId: snapshot.repositoryId,
          commitSha: knowledge.commitSha || snapshot.commitSha,
          filePath: KT_INDEX_FILE,
          observedAt: knowledge.generatedAt || new Date().toISOString(),
        },
      });
    })
    .catch(() => {});
}

export type GenerateKnowledgeStore = Pick<
  ReturnType<typeof useKnowledgeStore.getState>,
  "startGenerating" | "setProgress" | "setReady" | "setError"
>;

export interface GenerateKnowledgeOptions {
  /** Bypass any cached DeepWiki result for this exact commit and regenerate
   * from scratch. Without this, re-running against an already-generated
   * commit is a no-op — DeepWiki's own cache short-circuit returns
   * instantly. */
  force?: boolean;
}

/** Shared tail of every "run generation for a resolved repo snapshot" flow —
 * used by first-time generation (kt-list.tsx) and by manual re-generation
 * (kt-repository.tsx's refresh-cadence control). */
export async function generateKnowledge(
  snapshot: RepositorySnapshot,
  conversationUrl: string | null,
  sessionApiKey: string | null,
  store: GenerateKnowledgeStore,
  navigate: (path: string) => void,
  options: GenerateKnowledgeOptions = {},
  backendId: string | null = null,
) {
  // Two independent flows (a RepoCard's "Generate", a second "Add
  // Repository" pass for the same owner/repo/branch, the refresh-cadence
  // "Regenerate" button) can all target the same repositoryId. `attempt` is
  // this call's own token — every store write below carries it so a newer
  // attempt's result can never be clobbered by an older attempt settling
  // later (see the guard in knowledge-store.ts).
  const attempt = store.startGenerating(
    snapshot,
    conversationUrl,
    sessionApiKey,
  );
  if (backendId) markGenerationStarted(backendId, snapshot.repositoryId);
  try {
    // Best-effort: real code-structure evidence from the same analyzer
    // CodeGraph uses, so structure determination isn't guessing from file
    // paths alone. Never blocks generation — a failed/timed-out analyzer
    // pass just means no evidence block gets added to the prompt.
    const evidence = await ensureCodeEvidence(
      snapshot,
      conversationUrl,
      sessionApiKey,
    );
    // Model routing: KT generation is a frontier-tier task; the router picks
    // the strongest DeepWiki-servable model whose provider is healthy.
    const ktRoute = resolveAppRoute("kt_generate").route;
    const engine = new DeepWikiKnowledgeEngine({
      provider: ktRoute.provider,
      model: ktRoute.model,
      onProgress: (status) =>
        store.setProgress(snapshot.repositoryId, status, attempt),
    });
    const rawKnowledge = await engine.generate(snapshot, {
      force: options.force,
      codeEvidence: evidence?.summary.rendered,
      codeEvidenceSubsystems: evidence?.subsystems,
    });
    // Best-effort: validate every real generated Mermaid diagram and
    // single-shot-repair any that fail to parse. Never blocks or fails
    // generation — a repair-pass network error just leaves diagrams as
    // DeepWiki generated them.
    const knowledge = await repairInvalidDiagrams(rawKnowledge, snapshot).catch(
      () => rawKnowledge,
    );
    const qualityFlags = reviewKnowledgeQuality(knowledge, evidence?.handle);
    store.setReady(snapshot.repositoryId, knowledge, qualityFlags, attempt);
    navigate(`/kt/${encodeURIComponent(snapshot.repositoryId)}`);
    queueKnowledgePersistence(snapshot, backendId, knowledge);
    queueKtWorkspaceExport(
      snapshot,
      conversationUrl,
      sessionApiKey,
      backendId,
      knowledge,
    );
    if (evidence) {
      // Re-run analysis with real subsystem hints now that Knowledge exists,
      // so a later CodeGraph visit finds better-named subsystems without the
      // user manually re-analyzing. Fire-and-forget by design.
      upgradeCodeEvidenceInBackground(
        snapshot,
        conversationUrl,
        sessionApiKey,
        knowledge,
      );
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    store.setError(snapshot.repositoryId, message, attempt);
    displayErrorToast(message);
  } finally {
    if (backendId) clearGenerationMark(backendId, snapshot.repositoryId);
  }
}
