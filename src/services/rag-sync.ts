/**
 * Neo RAG ingest: turns a source into documents and chunks in the browser,
 * then hands them to the `rag` Edge Function to embed and store.
 *
 * Every kind is re-syncable from its saved config except `upload` (the
 * files live on the user's machine), and every sync is incremental: the
 * service skips a document whose content hash did not change, and a full
 * re-sync prunes documents that disappeared from the source.
 */
import {
  RagService,
  RagServiceError,
  SYNC_HEARTBEAT_KEY,
  type IngestDocumentPayload,
  type RagSource,
  type RagSourceKind,
} from "#/api/rag/rag-service.api";
import { readRecords } from "#/api/workspace-memory/workspace-memory-store.api";
import { chunkDocument, chunkMarkdown, type Chunk } from "#/lib/rag/chunk";
import { redactSecrets, versionHash } from "#/lib/rag/text";
import { isPrivateUrl } from "#/lib/rag/url";
import { loadPersistedKnowledge } from "#/lib/knowledge/persisted-knowledge";
import { readDocument } from "#/lib/synth/documents/read";
import { useKnowledgeStore } from "#/stores/knowledge-store";
import type { KnowledgeRepository } from "#/lib/knowledge/knowledge-engine";

/**
 * Part of every document hash: bump it when chunking or redaction changes so
 * the next re-sync re-indexes documents whose source text did not change.
 */
export const INGEST_PIPELINE_VERSION = 4;

/** The service accepts 250 chunks per request; leave room for small documents. */
const CHUNKS_PER_REQUEST = 200;
/** One document may not span requests (re-ingest replaces its chunks). */
export const MAX_CHUNKS_PER_DOCUMENT = 200;

export type SourceInput =
  | { kind: "upload"; files: File[] }
  | { kind: "text"; title: string; text: string }
  | { kind: "url"; url: string }
  | { kind: "github"; repository: string; ref?: string }
  | { kind: "kt"; repositoryId: string }
  | { kind: "memory"; workspaceId: string; label: string };

export interface SyncProgress {
  phase: "reading" | "embedding" | "finishing";
  done: number;
  total: number;
}

export interface SyncResult {
  documents: number;
  chunks: number;
  skipped: number;
  removed: number;
  redacted: number;
  truncated: string[];
  unreadable: string[];
  /** Documents saved without embeddings: only keywords can find them. */
  keywordOnly: number;
}

interface BuiltSource {
  documents: IngestDocumentPayload[];
  /** Complete listings prune documents that are no longer there. */
  complete: boolean;
  redacted: number;
  truncated: string[];
  unreadable: string[];
}

/** What to save as the source's config so it can be re-synced later. */
export function sourceConfigFor(input: SourceInput): {
  name: string;
  config: Record<string, unknown>;
} {
  switch (input.kind) {
    case "upload":
      return {
        name:
          input.files
            .map((f) => redactSecrets(f.name).text)
            .join(", ")
            .slice(0, 300) || "Files",
        config: {},
      };
    case "text":
      return {
        name: redactSecrets(input.title).text,
        // The saved copy is what a re-sync reads, and every team member can
        // read it: it must not keep a secret the passages had removed.
        config: {
          title: redactSecrets(input.title).text,
          text: redactSecrets(input.text).text,
        },
      };
    case "url":
      // Reading the page again needs the address as it was given.
      return {
        name: redactSecrets(input.url).text,
        config: { url: input.url },
      };
    case "github":
      return {
        name: `${input.repository}${input.ref ? `@${input.ref}` : ""}`,
        config: { repository: input.repository, ref: input.ref ?? null },
      };
    case "kt":
      return {
        name: input.repositoryId,
        config: { repositoryId: input.repositoryId },
      };
    case "memory":
      return { name: input.label, config: { workspaceId: input.workspaceId } };
    default:
      throw new Error("unknown source kind");
  }
}

/** Rebuilds the input from a saved source; null for uploads (files are local). */
export function inputFromSource(source: RagSource): SourceInput | null {
  const c = source.config as Record<string, string | null | undefined>;
  switch (source.kind) {
    case "text":
      return {
        kind: "text",
        title: String(c.title ?? source.name),
        text: String(c.text ?? ""),
      };
    case "url":
      return { kind: "url", url: String(c.url ?? source.name) };
    case "github":
      return {
        kind: "github",
        repository: String(c.repository ?? ""),
        ref: c.ref ?? undefined,
      };
    case "kt":
      return {
        kind: "kt",
        repositoryId: String(c.repositoryId ?? source.name),
      };
    case "memory":
      return {
        kind: "memory",
        workspaceId: String(c.workspaceId ?? ""),
        label: source.name,
      };
    default:
      return null;
  }
}

/**
 * Builds the document the service stores. `chunks` must come from text that
 * went through `redactSecrets` as a whole (`redacted` counts what it removed);
 * the names around the text are cleaned here, because they are embedded and
 * shown with every passage.
 */
function toPayload(
  externalId: string,
  title: string,
  chunks: Chunk[],
  extra: {
    uri?: string | null;
    mime?: string | null;
    hashOf: string;
    redacted: number;
    meta?: Record<string, unknown>;
  },
  stats: { redactions: number[]; truncated: string[] },
): IngestDocumentPayload {
  const cleanTitle = redactSecrets(title);
  const cleanId = redactSecrets(externalId).text;
  // A title often repeats the text, so its secrets are not counted twice.
  stats.redactions.push(Math.max(extra.redacted, cleanTitle.redacted));
  let kept = chunks;
  if (kept.length > MAX_CHUNKS_PER_DOCUMENT) {
    stats.truncated.push(cleanTitle.text);
    kept = kept.slice(0, MAX_CHUNKS_PER_DOCUMENT);
  }
  return {
    // Two names that differ only in their secret must stay two documents.
    external_id:
      cleanId === externalId
        ? externalId
        : `${cleanId}#${versionHash(externalId)}`,
    title: cleanTitle.text,
    uri: extra.uri ? redactSecrets(extra.uri).text : null,
    mime: extra.mime ?? null,
    version_hash: versionHash(`${INGEST_PIPELINE_VERSION}:${extra.hashOf}`),
    meta: extra.meta ?? {},
    chunks: kept.map((chunk) => ({
      content: chunk.content,
      // Code passages carry the file path here.
      heading_path: redactSecrets(chunk.headingPath).text,
      tokens: chunk.tokens,
    })),
  };
}

async function knowledgeFor(
  repositoryId: string,
): Promise<KnowledgeRepository | null> {
  const inStore =
    useKnowledgeStore.getState().byRepositoryId[repositoryId]?.knowledge;
  if (inStore) return inStore;
  const match = repositoryId.match(/^([^/]+)\/([^@]+)@(.+)$/);
  if (!match) return null;
  const result = await loadPersistedKnowledge(match[1], match[2], match[3]);
  return result.status === "found" ? result.knowledge : null;
}

function finish(
  documents: IngestDocumentPayload[],
  complete: boolean,
  stats: { redactions: number[]; truncated: string[] },
  unreadable: string[],
): BuiltSource {
  return {
    documents,
    complete,
    redacted: stats.redactions.reduce((a, b) => a + b, 0),
    truncated: stats.truncated,
    unreadable,
  };
}

export async function buildSource(input: SourceInput): Promise<BuiltSource> {
  const stats = { redactions: [] as number[], truncated: [] as string[] };
  const unreadable: string[] = [];
  const documents: IngestDocumentPayload[] = [];

  switch (input.kind) {
    case "upload": {
      for (const file of input.files) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const read = readDocument(file.name, bytes);
        if (read.unreadable || !read.text.trim()) {
          unreadable.push(file.name);
          continue;
        }
        const clean = redactSecrets(read.text);
        // Converted office/PDF text is markdown-like; code keeps its extension.
        const chunks = chunkDocument(
          read.format === "text" ? file.name : `${file.name}.md`,
          clean.text,
        );
        documents.push(
          toPayload(
            `file:${file.name}`,
            file.name,
            chunks,
            {
              mime: file.type || read.format,
              hashOf: clean.text,
              redacted: clean.redacted,
            },
            stats,
          ),
        );
      }
      return finish(documents, false, stats, unreadable);
    }
    case "text": {
      const clean = redactSecrets(input.text);
      const chunks = chunkMarkdown(clean.text);
      documents.push(
        toPayload(
          "text",
          input.title,
          chunks,
          {
            mime: "text/markdown",
            // Same hash for the pasted text and for its saved, redacted copy.
            hashOf: clean.text,
            redacted: clean.redacted,
          },
          stats,
        ),
      );
      return finish(documents, true, stats, unreadable);
    }
    case "url": {
      const page = await RagService.fetchUrl(input.url);
      const clean = redactSecrets(page.text);
      const chunks = chunkMarkdown(clean.text);
      documents.push(
        toPayload(
          page.url,
          page.title || page.url,
          chunks,
          {
            uri: page.url,
            mime: page.mime,
            hashOf: clean.text,
            redacted: clean.redacted,
          },
          stats,
        ),
      );
      return finish(documents, true, stats, unreadable);
    }
    case "github": {
      const repo = await RagService.githubFiles(input.repository, input.ref);
      const ref = input.ref || "HEAD";
      for (const file of repo.files) {
        const clean = redactSecrets(file.content);
        const chunks = chunkDocument(file.path, clean.text);
        documents.push(
          toPayload(
            file.path,
            file.path,
            chunks,
            {
              uri: `https://github.com/${repo.repository}/blob/${ref}/${file.path}`,
              hashOf: file.sha,
              redacted: clean.redacted,
            },
            stats,
          ),
        );
      }
      return finish(documents, true, stats, unreadable);
    }
    case "kt": {
      const knowledge = await knowledgeFor(input.repositoryId);
      if (!knowledge) throw new Error("kt_not_found");
      for (const page of knowledge.pages) {
        const files = (page.relevantFiles ?? []).map((f) => f.path);
        const clean = redactSecrets(
          [
            page.description,
            page.contentMarkdown,
            files.length ? `Files: ${files.join(", ")}` : "",
          ]
            .filter(Boolean)
            .join("\n\n"),
        );
        documents.push(
          toPayload(
            page.id,
            page.title,
            chunkMarkdown(clean.text),
            {
              uri: `/kt/${encodeURIComponent(input.repositoryId)}/${encodeURIComponent(page.id)}`,
              mime: "text/markdown",
              hashOf: `${knowledge.commitSha}:${clean.text}`,
              redacted: clean.redacted,
              meta: { commit: knowledge.commitSha },
            },
            stats,
          ),
        );
      }
      return finish(documents, true, stats, unreadable);
    }
    case "memory": {
      const records = readRecords(input.workspaceId).filter(
        (r) => r.status === "active",
      );
      for (const record of records) {
        const { text, redacted } = redactSecrets(
          `${record.statement}\n\nKind: ${record.kind}. Subject: ${record.subject}.${record.tags.length ? ` Tags: ${record.tags.join(", ")}.` : ""}`,
        );
        documents.push(
          toPayload(
            record.id,
            `${record.kind}: ${record.subject}`,
            [
              {
                content: text,
                headingPath: record.kind,
                tokens: Math.ceil(text.length / 4),
              },
            ],
            {
              mime: "text/plain",
              hashOf: text,
              redacted,
              meta: { kind: record.kind, pinned: record.pinned },
            },
            stats,
          ),
        );
      }
      return finish(documents, true, stats, unreadable);
    }
    default:
      throw new Error("unknown source kind");
  }
}

/** Groups documents into requests of at most CHUNKS_PER_REQUEST chunks. */
export function batchDocuments(
  documents: IngestDocumentPayload[],
): IngestDocumentPayload[][] {
  const batches: IngestDocumentPayload[][] = [];
  let current: IngestDocumentPayload[] = [];
  let size = 0;
  for (const doc of documents) {
    if (current.length && size + doc.chunks.length > CHUNKS_PER_REQUEST) {
      batches.push(current);
      current = [];
      size = 0;
    }
    current.push(doc);
    size += doc.chunks.length;
  }
  if (current.length) batches.push(current);
  return batches;
}

/** How often the syncing tab refreshes its heartbeat. */
export const SYNC_HEARTBEAT_MS = 20_000;
/**
 * A heartbeat older than this means the tab doing the sync is gone. Chrome
 * runs a background tab's timers about once a minute, so leave room.
 */
export const SYNC_STALE_MS = 180_000;

/**
 * Whether a source that is not finished is still being worked on.
 * The browser that started a sync does all the work, so a row left
 * "syncing" (or "pending", before its first sync started) by a page that was
 * closed or reloaded would otherwise say "Indexing" forever.
 * - `live`: a tab reported in recently (this one or another one).
 * - `interrupted`: nobody is working on it; it needs to be started again.
 * - `null`: the source is not waiting on a sync.
 */
export function syncLiveness(
  source: RagSource,
  now: number = Date.now(),
): "live" | "interrupted" | null {
  if (source.status !== "syncing" && source.status !== "pending") return null;
  const raw =
    source.status === "syncing"
      ? (source.config?.[SYNC_HEARTBEAT_KEY] as string | undefined)
      : source.created_at;
  const at = raw ? Date.parse(raw) : Number.NaN;
  if (Number.isNaN(at)) return "interrupted";
  // A heartbeat far in the future comes from a device whose clock is wrong;
  // it must not lock "Re-sync" for hours.
  return Math.abs(now - at) < SYNC_STALE_MS ? "live" : "interrupted";
}

/** The saved config without this module's own bookkeeping. */
function userConfig(source: RagSource): Record<string, unknown> {
  const { [SYNC_HEARTBEAT_KEY]: _beat, ...rest } = source.config ?? {};
  return rest;
}

export async function syncSource(
  source: RagSource,
  input: SourceInput,
  onProgress?: (progress: SyncProgress) => void,
): Promise<SyncResult> {
  const config = userConfig(source);
  await RagService.markSourceSyncing(source.id, config);
  const heartbeat = setInterval(() => {
    RagService.heartbeatSource(source.id, config).catch(() => undefined);
  }, SYNC_HEARTBEAT_MS);
  try {
    onProgress?.({ phase: "reading", done: 0, total: 1 });
    const built = await buildSource(input);
    // A document that is empty now is not sent, so it must not be kept
    // either: its old passages would go on answering questions.
    const filled = built.documents.filter((d) => d.chunks.length > 0);
    const batches = batchDocuments(filled);
    let skipped = 0;
    let keywordOnly = 0;
    for (let i = 0; i < batches.length; i += 1) {
      onProgress?.({ phase: "embedding", done: i, total: batches.length });

      const result = await RagService.ingest(source.id, batches[i]);
      skipped += result.skipped;
      keywordOnly += result.keyword_only ?? 0;
    }
    onProgress?.({
      phase: "finishing",
      done: batches.length,
      total: batches.length,
    });
    const keep = built.complete ? filled.map((d) => d.external_id) : null;
    const finished = await RagService.finishSync(source.id, keep);
    return {
      documents: finished.documents,
      chunks: finished.chunks,
      skipped,
      removed: finished.removed,
      redacted: built.redacted,
      truncated: built.truncated,
      unreadable: built.unreadable,
      keywordOnly,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await RagService.finishSync(source.id, null, message).catch(
      () => undefined,
    );
    throw error;
  } finally {
    clearInterval(heartbeat);
  }
}

/**
 * Creates the source row and runs its first sync. Trying again after a failed
 * sync passes the row that attempt created as `retryOf`; a second row for the
 * same content would index everything twice.
 */
export async function addAndSyncSource(
  collectionId: string,
  orgId: string,
  input: SourceInput,
  onProgress?: (progress: SyncProgress) => void,
  {
    retryOf,
    onCreated,
  }: {
    retryOf?: RagSource | null;
    onCreated?: (source: RagSource) => void;
  } = {},
): Promise<{ source: RagSource; result: SyncResult }> {
  if (input.kind === "url" && isPrivateUrl(input.url)) {
    throw new RagServiceError("blocked_host", 400);
  }
  let source = retryOf ?? null;
  if (!source) {
    const { name, config } = sourceConfigFor(input);
    source = await RagService.createSource(
      collectionId,
      orgId,
      input.kind as RagSourceKind,
      name,
      config,
    );
    onCreated?.(source);
  }
  try {
    const result = await syncSource(source, input, onProgress);
    return { source, result };
  } catch (error) {
    // Refused as private after a redirect or a server-side check: trying again
    // can never work, so the row would only be something to clean up.
    if (error instanceof RagServiceError && error.code === "blocked_host") {
      await RagService.deleteSource(source.id).catch(() => undefined);
    }
    throw error;
  }
}
