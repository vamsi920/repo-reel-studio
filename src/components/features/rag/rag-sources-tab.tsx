import React from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { I18nKey } from "#/i18n/declaration";
import {
  RagService,
  type RagCollection,
  type RagSource,
  type RagSourceKind,
} from "#/api/rag/rag-service.api";
import {
  addAndSyncSource,
  inputFromSource,
  sourceConfigFor,
  syncSource,
  type SourceInput,
  type SyncProgress,
  type SyncResult,
  syncLiveness,
} from "#/services/rag-sync";
import { stripBidiOverrides } from "#/utils/strip-bidi-overrides";
import { ProjectDeleteConfirm } from "#/components/shared/modals/project-delete-confirm";
import { parseWebUrl } from "#/lib/rag/url";
import { useKnowledgeStore } from "#/stores/knowledge-store";
import { useUsageWorkspaceOptions } from "#/components/features/usage/usage-workspace-select";
import { DOCUMENT_EXTENSIONS } from "#/lib/synth/documents/read";
import {
  ErrorNote,
  RAG_QUERY_KEYS,
  SOURCE_KINDS,
  SOURCE_KIND_HINT,
  SOURCE_KIND_LABEL,
  SourceKindIcon,
  StatusPill,
  formatWhen,
  ragCardClassName,
  ragInputClassName,
  ragMutedClassName,
  ragPrimaryButtonClassName,
  ragSecondaryButtonClassName,
  useErrorMessage,
} from "./rag-shared";

const CODE_UPLOAD_EXTENSIONS = [
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".py",
  ".go",
  ".java",
  ".rb",
  ".rs",
  ".sql",
  ".json",
  ".yaml",
  ".yml",
  ".csv",
];

/** Up to this many chosen files are listed by name, more as a count. */
const MAX_NAMED_FILES = 5;

function ProgressLine({ progress }: { progress: SyncProgress | null }) {
  const { t } = useTranslation("openhands");
  if (!progress) return null;
  let label = t(I18nKey.RAG$SYNC_READING);
  if (progress.phase === "embedding") {
    label = t(I18nKey.RAG$SYNC_EMBEDDING, {
      done: progress.done + 1,
      total: progress.total,
    });
  } else if (progress.phase === "finishing") {
    label = t(I18nKey.RAG$SYNC_FINISHING);
  }
  const pct =
    progress.phase === "finishing"
      ? 100
      : progress.total
        ? Math.round((progress.done / progress.total) * 100)
        : 5;
  return (
    <div data-testid="rag-sync-progress" className="flex flex-col gap-1">
      <span className={ragMutedClassName}>{label}</span>
      <div className="h-1.5 w-full overflow-hidden rounded bg-[var(--oh-interactive-hover)]">
        <div
          className="h-full bg-[var(--primary-500)] transition-all"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

/** The sync worked but the source holds nothing that can be searched. */
function indexedNothing(result: SyncResult): boolean {
  return result.documents === 0 && result.skipped === 0;
}

function ResultLine({ result }: { result: SyncResult | null }) {
  const { t } = useTranslation("openhands");
  if (!result) return null;
  return (
    <div
      data-testid="rag-sync-result"
      className="flex flex-col gap-0.5 text-sm"
    >
      {indexedNothing(result) ? (
        <span role="alert" className="text-[var(--warning-500)]">
          {t(I18nKey.RAG$SYNC_NOTHING)}
        </span>
      ) : (
        <span className="text-success">
          {t(I18nKey.RAG$SYNC_DONE, {
            documents: result.documents,
            chunks: result.chunks,
          })}
        </span>
      )}
      <span className={ragMutedClassName}>
        {t(I18nKey.RAG$SYNC_DETAILS, {
          skipped: result.skipped,
          removed: result.removed,
          redacted: result.redacted,
        })}
      </span>
      {result.keywordOnly > 0 ? (
        <span className="text-[var(--warning-500)]">
          {t(I18nKey.RAG$KEYWORD_ONLY_INDEXED)}
        </span>
      ) : null}
      {result.unreadable.length ? (
        <span className="text-[var(--warning-500)]">
          {t(I18nKey.RAG$SYNC_UNREADABLE, {
            files: result.unreadable.join(", "),
          })}
        </span>
      ) : null}
      {result.truncated.length ? (
        <span className="text-[var(--warning-500)]">
          {t(I18nKey.RAG$SYNC_TRUNCATED, {
            files: result.truncated.join(", "),
          })}
        </span>
      ) : null}
    </div>
  );
}

function AddSourceForm({
  collection,
  sources,
  onDone,
}: {
  collection: RagCollection;
  sources: RagSource[];
  onDone: () => void;
}) {
  const { t } = useTranslation("openhands");
  const [kind, setKind] = React.useState<RagSourceKind>("upload");
  const [files, setFiles] = React.useState<File[]>([]);
  const [title, setTitle] = React.useState("");
  const [text, setText] = React.useState("");
  const [url, setUrl] = React.useState("");
  const [repository, setRepository] = React.useState("");
  const [branch, setBranch] = React.useState("");
  const [ktRepo, setKtRepo] = React.useState("");
  const [workspaceId, setWorkspaceId] = React.useState("");
  const [progress, setProgress] = React.useState<SyncProgress | null>(null);
  const [result, setResult] = React.useState<SyncResult | null>(null);
  const [error, setError] = React.useState<unknown>(null);
  /** The row a failed attempt left behind, and the input it was made from. */
  const failed = React.useRef<{ key: string; source: RagSource } | null>(null);
  /** `busy` only disables the button on the next render. */
  const inFlight = React.useRef(false);
  const fileInput = React.useRef<HTMLInputElement>(null);
  const [urlRefused, setUrlRefused] = React.useState(false);
  const busy = progress !== null;

  const knowledge = useKnowledgeStore((s) => s.byRepositoryId);
  const ktOptions = Object.keys(knowledge).filter(
    (id) => knowledge[id]?.knowledge,
  );
  const { options: workspaceOptions, labelByWorkspaceId } =
    useUsageWorkspaceOptions();

  const cleanTitle = stripBidiOverrides(title).trim();
  const input = (): SourceInput | null => {
    switch (kind) {
      case "upload":
        return files.length ? { kind, files } : null;
      case "text":
        return cleanTitle && text.trim()
          ? { kind, title: cleanTitle, text }
          : null;
      case "url":
        return parseWebUrl(url) ? { kind, url: url.trim() } : null;
      case "github":
        return /^[\w.-]+\/[\w.-]+$/.test(repository.trim())
          ? {
              kind,
              repository: repository.trim(),
              ref: branch.trim() || undefined,
            }
          : null;
      case "kt":
        return /^[^/\s]+\/[^@\s]+@\S+$/.test(ktRepo.trim())
          ? { kind, repositoryId: ktRepo.trim() }
          : null;
      case "memory":
        return workspaceId
          ? {
              kind,
              workspaceId,
              label: labelByWorkspaceId[workspaceId] ?? workspaceId,
            }
          : null;
      default:
        return null;
    }
  };
  const ready = input();

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (inFlight.current) return;
    setUrlRefused(kind === "url" && !ready);
    if (!ready) return;
    inFlight.current = true;
    setError(null);
    setResult(null);
    setProgress({ phase: "reading", done: 0, total: 1 });
    const key = JSON.stringify([ready.kind, sourceConfigFor(ready)]);
    const retryOf =
      failed.current?.key === key &&
      sources.some((s) => s.id === failed.current?.source.id)
        ? failed.current.source
        : null;
    try {
      const { result: done } = await addAndSyncSource(
        collection.id,
        collection.org_id,
        ready,
        setProgress,
        {
          retryOf,
          onCreated: (source) => {
            failed.current = { key, source };
          },
        },
      );
      setResult(done);
      onDone();
      // Nothing was saved, so what was typed stays; the same input tried
      // again uses the row this attempt made.
      if (indexedNothing(done)) return;
      failed.current = null;
      setFiles([]);
      setTitle("");
      setText("");
      setUrl("");
      setRepository("");
      setBranch("");
    } catch (e) {
      setError(e);
      onDone();
    } finally {
      inFlight.current = false;
      setProgress(null);
    }
  };

  return (
    <form
      onSubmit={submit}
      data-testid="rag-add-source-form"
      className={`${ragCardClassName} flex flex-col gap-3`}
    >
      <div role="radiogroup" className="flex flex-wrap gap-2">
        {SOURCE_KINDS.map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={kind === k}
            data-testid={`rag-kind-${k}`}
            onClick={() => {
              setKind(k);
              // The last attempt's outcome belongs to the kind it was for.
              setError(null);
              setResult(null);
              setUrlRefused(false);
            }}
            className={`flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm ${
              kind === k
                ? "border-[var(--primary-500)] text-[var(--text-primary)]"
                : "border-[var(--border-color)] text-[var(--text-secondary)]"
            }`}
          >
            <SourceKindIcon kind={k} size={14} />
            {t(SOURCE_KIND_LABEL[k])}
          </button>
        ))}
      </div>
      <p className={ragMutedClassName}>{t(SOURCE_KIND_HINT[kind])}</p>

      {kind === "upload" ? (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={ragSecondaryButtonClassName}
            onClick={() => fileInput.current?.click()}
          >
            {t(I18nKey.RAG$PICK_FILES)}
          </button>
          <input
            ref={fileInput}
            data-testid="rag-files-input"
            type="file"
            multiple
            hidden
            accept={[...DOCUMENT_EXTENSIONS, ...CODE_UPLOAD_EXTENSIONS].join(
              ",",
            )}
            onChange={(e) => {
              setFiles(Array.from(e.target.files ?? []));
              // Picking the same file again must fire another change event.
              if (fileInput.current) fileInput.current.value = "";
            }}
          />
          {files.length ? (
            <span className={`${ragMutedClassName} min-w-0 break-words`}>
              {files.length <= MAX_NAMED_FILES
                ? files.map((file) => file.name).join(", ")
                : t(I18nKey.RAG$FILES_SELECTED, { count: files.length })}
            </span>
          ) : null}
        </div>
      ) : null}

      {kind === "text" ? (
        <>
          <input
            data-testid="rag-text-title"
            className={ragInputClassName}
            placeholder={t(I18nKey.RAG$TITLE_FIELD)}
            value={title}
            maxLength={300}
            onChange={(e) => setTitle(e.target.value)}
          />
          <textarea
            data-testid="rag-text-body"
            className={ragInputClassName}
            rows={8}
            placeholder={t(I18nKey.RAG$TEXT_FIELD)}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </>
      ) : null}

      {kind === "url" ? (
        <>
          <input
            data-testid="rag-url"
            className={ragInputClassName}
            placeholder={t(I18nKey.RAG$URL_FIELD)}
            value={url}
            aria-invalid={urlRefused}
            onChange={(e) => {
              setUrl(e.target.value);
              setUrlRefused(false);
            }}
          />
          {urlRefused ? (
            <p role="alert" className="text-sm text-danger">
              {t(I18nKey.RAG$ERR_INVALID_URL)}
            </p>
          ) : null}
        </>
      ) : null}

      {kind === "github" ? (
        <div className="flex flex-wrap gap-2">
          <input
            data-testid="rag-github-repository"
            className={`${ragInputClassName} min-w-[14rem] flex-1`}
            placeholder={t(I18nKey.RAG$REPOSITORY_FIELD)}
            value={repository}
            onChange={(e) => setRepository(e.target.value)}
          />
          <input
            className={`${ragInputClassName} w-40`}
            placeholder={t(I18nKey.RAG$BRANCH_FIELD)}
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
          />
        </div>
      ) : null}

      {kind === "kt" ? (
        <label className="flex flex-col gap-1 text-sm text-[var(--text-primary)]">
          {t(I18nKey.RAG$PICK_KT)}
          <input
            data-testid="rag-kt-repository"
            list="rag-kt-options"
            className={ragInputClassName}
            value={ktRepo}
            placeholder={t(I18nKey.RAG$KT_PLACEHOLDER)}
            onChange={(e) => setKtRepo(e.target.value)}
          />
          <datalist id="rag-kt-options">
            {ktOptions.map((id) => (
              <option key={id} value={id} />
            ))}
          </datalist>
          {ktOptions.length === 0 ? (
            <span className={ragMutedClassName}>{t(I18nKey.RAG$NO_KT)}</span>
          ) : null}
        </label>
      ) : null}

      {kind === "memory" ? (
        <label className="flex flex-col gap-1 text-sm text-[var(--text-primary)]">
          {t(I18nKey.RAG$PICK_WORKSPACE)}
          <select
            data-testid="rag-memory-workspace"
            className={ragInputClassName}
            value={workspaceId}
            onChange={(e) => setWorkspaceId(e.target.value)}
          >
            <option value="" />
            {workspaceOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          {workspaceOptions.length === 0 ? (
            <span className={ragMutedClassName}>
              {t(I18nKey.RAG$NO_WORKSPACES)}
            </span>
          ) : null}
        </label>
      ) : null}

      <ProgressLine progress={progress} />
      <ResultLine result={result} />
      <ErrorNote error={error} />
      <div>
        <button
          type="submit"
          data-testid="rag-add-and-index"
          className={ragPrimaryButtonClassName}
          // A wrong address is answered with the reason, not a dead button.
          disabled={busy || (!ready && !(kind === "url" && url.trim()))}
        >
          {t(I18nKey.RAG$ADD_AND_INDEX)}
        </button>
      </div>
    </form>
  );
}

/** A sync that failed before storing anything is not "last synced". */
function hasSynced(source: RagSource): boolean {
  return Boolean(
    source.last_synced_at &&
    (source.status !== "error" || source.chunk_count > 0),
  );
}

function SourceRow({
  source,
  now,
  onChanged,
}: {
  source: RagSource;
  /** Re-renders the row as a stopped heartbeat goes stale. */
  now: number;
  onChanged: () => void;
}) {
  const { t } = useTranslation("openhands");
  const [progress, setProgress] = React.useState<SyncProgress | null>(null);
  const [result, setResult] = React.useState<SyncResult | null>(null);
  const [error, setError] = React.useState<unknown>(null);
  const [showDocs, setShowDocs] = React.useState(false);
  const [confirming, setConfirming] = React.useState(false);
  /** `progress` only disables the button on the next render. */
  const inFlight = React.useRef(false);
  const fileInput = React.useRef<HTMLInputElement>(null);
  const errorMessage = useErrorMessage();
  const documents = useQuery({
    queryKey: RAG_QUERY_KEYS.documents(source.id),
    queryFn: () => RagService.listDocuments(source.id),
    enabled: showDocs,
  });

  const run = async (input: SourceInput) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setError(null);
    setResult(null);
    setProgress({ phase: "reading", done: 0, total: 1 });
    try {
      setResult(await syncSource(source, input, setProgress));
    } catch (e) {
      setError(e);
    } finally {
      inFlight.current = false;
      setProgress(null);
      onChanged();
    }
  };
  const resyncInput = inputFromSource(source);
  // Without local progress, "syncing" is either another tab's live sync or
  // one a closed or reloaded page left behind: say which, so a stopped sync
  // never reads "Indexing" forever.
  const liveness = progress ? null : syncLiveness(source, now);
  let restingStatus: React.ComponentProps<typeof StatusPill>["status"] =
    source.status;
  if (liveness === "interrupted") restingStatus = "interrupted";
  else if (source.status === "ready" && source.document_count === 0)
    restingStatus = "empty";
  const savedError =
    source.status === "error" && source.error && !progress
      ? errorMessage(source.error)
      : null;

  return (
    <li
      data-testid="rag-source-row"
      className={`${ragCardClassName} flex flex-col gap-2`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <SourceKindIcon kind={source.kind} />
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-[var(--text-primary)]">
          {source.name}
        </span>
        <StatusPill status={progress ? "syncing" : restingStatus} />
      </div>
      <p className="text-xs text-[var(--text-secondary)]">
        {t(SOURCE_KIND_LABEL[source.kind])} ·{" "}
        {t(I18nKey.RAG$DOCUMENT_COUNT, { count: source.document_count })} ·{" "}
        {t(I18nKey.RAG$PASSAGE_COUNT, { count: source.chunk_count })} ·{" "}
        {hasSynced(source)
          ? t(I18nKey.RAG$LAST_SYNCED, {
              time: formatWhen(source.last_synced_at!),
            })
          : t(I18nKey.RAG$NEVER_SYNCED)}
      </p>
      {savedError ? <p className="text-xs text-danger">{savedError}</p> : null}
      {liveness === "interrupted" ? (
        <p
          data-testid="rag-sync-interrupted"
          className="text-xs text-[var(--warning-500)]"
        >
          {t(I18nKey.RAG$SYNC_INTERRUPTED)}
        </p>
      ) : null}
      {liveness === "live" ? (
        <p
          data-testid="rag-sync-elsewhere"
          className="text-xs text-[var(--text-secondary)]"
        >
          {t(I18nKey.RAG$SYNC_ELSEWHERE)}
        </p>
      ) : null}
      <ProgressLine progress={progress} />
      <ResultLine result={result} />
      {error && errorMessage(error) !== savedError ? (
        <ErrorNote error={error} />
      ) : null}
      <div className="flex flex-wrap gap-2">
        {resyncInput ? (
          <button
            type="button"
            data-testid="rag-resync"
            className={ragSecondaryButtonClassName}
            disabled={progress !== null || liveness === "live"}
            onClick={() => void run(resyncInput)}
          >
            {t(I18nKey.RAG$RESYNC)}
          </button>
        ) : (
          <>
            <button
              type="button"
              className={ragSecondaryButtonClassName}
              disabled={progress !== null || liveness === "live"}
              onClick={() => fileInput.current?.click()}
            >
              {t(I18nKey.RAG$ADD_FILES)}
            </button>
            <input
              ref={fileInput}
              type="file"
              multiple
              hidden
              accept={[...DOCUMENT_EXTENSIONS, ...CODE_UPLOAD_EXTENSIONS].join(
                ",",
              )}
              onChange={(e) => {
                const picked = Array.from(e.target.files ?? []);
                // Picking the same file again must fire another change event.
                if (fileInput.current) fileInput.current.value = "";
                if (picked.length) void run({ kind: "upload", files: picked });
              }}
            />
          </>
        )}
        <button
          type="button"
          className={ragSecondaryButtonClassName}
          onClick={() => setShowDocs((v) => !v)}
        >
          {showDocs
            ? t(I18nKey.RAG$HIDE_DOCUMENTS)
            : t(I18nKey.RAG$SHOW_DOCUMENTS, { count: source.document_count })}
        </button>
        <button
          type="button"
          data-testid="rag-remove-source"
          className={`${ragSecondaryButtonClassName} text-danger`}
          disabled={progress !== null}
          onClick={() => setConfirming(true)}
        >
          {t(I18nKey.RAG$REMOVE)}
        </button>
      </div>
      {confirming ? (
        <ProjectDeleteConfirm
          name={source.name}
          body={t(I18nKey.RAG$CONFIRM_REMOVE_SOURCE, { name: source.name })}
          onCancel={() => setConfirming(false)}
          onConfirm={async () => {
            setConfirming(false);
            try {
              await RagService.deleteSource(source.id);
            } catch (e) {
              setError(e);
            }
            onChanged();
          }}
        />
      ) : null}
      {showDocs ? (
        <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto">
          {(documents.data ?? []).map((doc) => (
            <li
              key={doc.id}
              className="flex items-center justify-between gap-2 text-xs"
            >
              {doc.uri && /^https?:/.test(doc.uri) ? (
                <a
                  href={doc.uri}
                  target="_blank"
                  rel="noreferrer"
                  className="truncate text-[var(--primary-500)] hover:underline"
                >
                  {doc.title}
                </a>
              ) : (
                <span className="truncate text-[var(--text-primary)]">
                  {doc.title}
                </span>
              )}
              <span className="shrink-0 text-[var(--text-secondary)]">
                {doc.chunk_count}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** How often a sync that is not this tab's own is checked on. */
const SOURCE_POLL_MS = 5_000;

export function RagSourcesTab({ collection }: { collection: RagCollection }) {
  const { t } = useTranslation("openhands");
  const queryClient = useQueryClient();
  const [adding, setAdding] = React.useState(false);
  const [now, setNow] = React.useState(() => Date.now());
  const sources = useQuery({
    queryKey: RAG_QUERY_KEYS.sources(collection.id),
    queryFn: () => RagService.listSources(collection.id),
    // A sync running in another tab or on another device: follow it.
    refetchInterval: (query) =>
      (query.state.data ?? []).some((s) => syncLiveness(s) === "live")
        ? SOURCE_POLL_MS
        : false,
  });
  const waiting = (sources.data ?? []).some((s) => syncLiveness(s) !== null);
  React.useEffect(() => {
    if (!waiting) return undefined;
    const timer = setInterval(() => setNow(Date.now()), SOURCE_POLL_MS);
    return () => clearInterval(timer);
  }, [waiting]);
  const refresh = () => {
    void queryClient.invalidateQueries({
      queryKey: RAG_QUERY_KEYS.sources(collection.id),
    });
    void queryClient.invalidateQueries({
      queryKey: RAG_QUERY_KEYS.collections,
    });
  };
  const list = sources.data ?? [];

  return (
    <div data-testid="rag-sources-tab" className="flex flex-col gap-3">
      <div>
        <button
          type="button"
          data-testid="rag-add-source"
          className={
            adding ? ragSecondaryButtonClassName : ragPrimaryButtonClassName
          }
          onClick={() => setAdding((v) => !v)}
        >
          {adding ? t(I18nKey.RAG$CANCEL) : t(I18nKey.RAG$ADD_SOURCE)}
        </button>
      </div>
      {adding ? (
        <AddSourceForm
          collection={collection}
          sources={list}
          onDone={refresh}
        />
      ) : null}
      {sources.error ? <ErrorNote error={sources.error} /> : null}
      {sources.isSuccess && list.length === 0 && !adding ? (
        <p className={`${ragCardClassName} ${ragMutedClassName}`}>
          {t(I18nKey.RAG$EMPTY_SOURCES)}
        </p>
      ) : null}
      <ul className="flex flex-col gap-2">
        {list.map((source) => (
          <SourceRow
            key={source.id}
            source={source}
            now={now}
            onChanged={refresh}
          />
        ))}
      </ul>
    </div>
  );
}
