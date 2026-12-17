import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";

import { NoFileSelectedMessage } from "#/components/features/files-tab/no-file-selected-message";
import { I18nKey } from "#/i18n/declaration";
import { useFilesTabStore } from "#/stores/files-tab-store";
import { useWorkspaceFiles } from "#/hooks/query/use-workspace-files";
import {
  WorkspaceFileReadError,
  useWorkspaceFileContent,
} from "#/hooks/query/use-workspace-file-content";
import { useHasAttachedSource } from "#/hooks/use-has-attached-source";
import { useHasGitCommits } from "#/hooks/query/use-has-git-commits";
import { useAutoRefreshFilesOnEdit } from "#/hooks/use-auto-refresh-files-on-edit";
import { useUnifiedGetGitChanges } from "#/hooks/query/use-unified-get-git-changes";
import { useOptionalConversationId } from "#/hooks/use-conversation-id";
import { useConversationLocalStorageState } from "#/utils/conversation-local-storage";
import {
  useWorkspaceMutationCounter,
  withWorkspaceCacheBuster,
} from "#/stores/use-workspace-mutation-counter";
import { sortFilesByPriority } from "#/utils/file-priority";
import { FileQuickRow } from "#/components/features/files-tab/file-quick-row";
import { FileTreeView } from "#/components/features/files-tab/file-tree-view";
import { FileContentViewer } from "#/components/features/files-tab/file-content-viewer";
import {
  FileListErrorMessage,
  FileListStaleNotice,
} from "#/components/features/files-tab/file-list-error";
import { FileListTruncatedNotice } from "#/components/features/files-tab/file-list-truncated-notice";
import { SegmentedToggle } from "#/components/features/files-tab/segmented-toggle";
import type { ViewMode } from "#/components/features/files-tab/view-mode";
import RefreshIcon from "#/icons/u-refresh.svg?react";
import LinkExternalIcon from "#/icons/link-external.svg?react";
import { useUnifiedGitCommits } from "#/hooks/query/use-unified-git-commits";
import GitChanges from "./changes-tab";
import GitCommits from "./commits-tab";

function FilesTab() {
  const { t } = useTranslation("openhands");

  // Keep the list / content / diff caches fresh as the agent writes files.
  useAutoRefreshFilesOnEdit();

  const { hasAttachedSource, isLoading: isAttachedSourceLoading } =
    useHasAttachedSource();
  // A workspace with zero commits has no diff base to compare against, so
  // the diff view would just be empty / misleading. Only probe when we
  // already believe the user attached a source — saves a workspace round
  // trip on every plain (no-attachment) conversation.
  const { hasCommits } = useHasGitCommits({ enabled: hasAttachedSource });

  // Diff view defaults to ON when the user attached a source (repo or
  // local workspace) *and* there's at least one commit, OFF otherwise
  // (no attachment, or attachment with no commits yet).
  //
  // While the attachment / commit probes are still resolving we stay
  // optimistic — most attached conversations live in a real repo, so
  // defaulting to diff during the brief loading window avoids a
  // "files → diff" flash on initial load. We only flip to files-view
  // once `hasAttachedSource` *or* `hasCommits` definitively resolves
  // false. The user's persisted choice always wins.
  const { conversationId } = useOptionalConversationId();
  const {
    state: persistedState,
    setFilesTabDiffView,
    setFilesTabContentViewMode,
    setFilesTabTreeVisible,
  } = useConversationLocalStorageState(conversationId ?? "");

  const diffViewDefault =
    (hasAttachedSource || isAttachedSourceLoading) && hasCommits !== false;
  const diffViewEnabled = persistedState.filesTabDiffView ?? diffViewDefault;
  const contentViewMode = persistedState.filesTabContentViewMode;

  // Commit history gets a third toggle segment, offered only when the
  // agent server supports the commits API (older servers 404 → the toggle
  // stays two-way and the tab looks exactly as it did before). The
  // selection is session-local; the persisted diff/files preference is
  // untouched so falling out of the commits view restores it.
  const { isSuccess: commitsIsSuccess, isUnsupported: commitsUnsupported } =
    useUnifiedGitCommits();
  const showCommitsOption = commitsIsSuccess && !commitsUnsupported;
  const [commitsViewSelected, setCommitsViewSelected] = useState(false);
  let activeView: "on" | "off" | "commits" = diffViewEnabled ? "on" : "off";
  if (commitsViewSelected && showCommitsOption) activeView = "commits";

  // Session-local per the comment above, so it must not leak into the next
  // conversation: `FilesTab` isn't remounted on a conversation switch (see
  // `selectedPath`'s own re-scoping a few lines down for why), so without
  // this a commits-view selection made in one conversation would silently
  // re-apply to the next one the moment its commits-API support resolves,
  // overriding that conversation's actual diff/files default.
  useEffect(() => {
    setCommitsViewSelected(false);
  }, [conversationId]);

  // Collapsed by default — the quick-access pill row at the top is usually
  // enough; the user can expand the tree on demand. The choice is
  // remembered per conversation so it survives a reload instead of
  // silently collapsing again every time.
  const isTreeVisible = persistedState.filesTabTreeVisible ?? false;

  const filesQuery = useWorkspaceFiles();
  const paths = useMemo(() => filesQuery.data ?? [], [filesQuery.data]);
  // A failed listing must not masquerade as an empty workspace: with no
  // data at all we replace the list with an error + Retry; with a stale
  // list from an earlier success we keep showing it under a "couldn't
  // refresh" notice so the user knows it may be out of date.
  const listFailedWithNoData =
    filesQuery.isError && filesQuery.data === undefined;
  const listFailedWithStaleData =
    filesQuery.isError && filesQuery.data !== undefined;
  const retryFileList = filesQuery.refetch;

  const storedSelectedPath = useFilesTabStore((s) => s.selectedPath);
  const selectedConversationId = useFilesTabStore(
    (s) => s.selectedConversationId,
  );
  const setSelectedPath = useFilesTabStore((s) => s.setSelectedPath);

  // A selection is scoped to the conversation it was made in. Ignore a path
  // that belongs to a different conversation so we never try to open a file
  // that only exists in the previous conversation's workspace (issue #1350).
  // The auto-select effect below then picks this conversation's top file.
  const selectedPath =
    selectedConversationId === conversationId ? storedSelectedPath : null;

  // Tag every selection with the active conversation so it can't leak into
  // the next one. FileQuickRow / FileTreeView call this with just the path.
  const handleSelectFile = useCallback(
    (path: string) => setSelectedPath(path, conversationId),
    [conversationId, setSelectedPath],
  );

  // Pre-fetch the selected file's content here too so the toolbar's
  // "open in new window" link can reach for its `staticUrl`. react-query
  // dedupes against `FileContentViewer`'s identical call, so this costs
  // nothing extra.
  const selectedFileContent = useWorkspaceFileContent(selectedPath);
  const mutationCounter = useWorkspaceMutationCounter((state) => state.count);
  const selectedFileStaticUrl = withWorkspaceCacheBuster(
    selectedFileContent.data?.staticUrl ?? null,
    mutationCounter,
  );

  useEffect(() => {
    if (selectedConversationId === conversationId) return;
    setSelectedPath(null, conversationId);
  }, [selectedConversationId, conversationId, setSelectedPath]);

  // Auto-select the highest-priority file the first time we load the list,
  // so users see something useful immediately.
  useEffect(() => {
    if (selectedPath || paths.length === 0) return;
    const [first] = sortFilesByPriority(paths);
    if (first) setSelectedPath(first, conversationId);
  }, [paths, selectedPath, conversationId, setSelectedPath]);

  // Reconcile the selection when the agent deletes the open file (e.g.
  // `rm one.txt` through the shell): the refreshed list no longer contains
  // it, so nothing is highlighted, yet the viewer would stay pinned to the
  // dead path and the "open in new window" link would 404. Fall back the
  // way first load does — the highest-priority remaining file, or the
  // "no file selected" state when the workspace is empty.
  //
  // Both signals are required before we let go of a selection:
  //   - the fileserver answered 404 for the path (proof it is gone — a
  //     stale list alone is not, e.g. right after `navigate_to_file` on a
  //     freshly created file whose listing hasn't refetched yet), and
  //   - a settled, successful listing does not contain it (so an explicit
  //     click on a file that merely failed to read keeps its error + Retry).
  const selectedFileError = selectedFileContent.error;
  const selectedFileIsGone =
    selectedFileError instanceof WorkspaceFileReadError &&
    selectedFileError.status === 404;
  useEffect(() => {
    if (!selectedPath || !selectedFileIsGone) return;
    if (
      filesQuery.data === undefined ||
      filesQuery.isFetching ||
      filesQuery.isError
    )
      return;
    if (paths.includes(selectedPath)) return;
    const [first] = sortFilesByPriority(
      paths.filter((path) => path !== selectedPath),
    );
    setSelectedPath(first ?? null, conversationId);
  }, [
    paths,
    selectedPath,
    selectedFileIsGone,
    filesQuery.data,
    filesQuery.isFetching,
    filesQuery.isError,
    conversationId,
    setSelectedPath,
  ]);

  // Refresh button: covers the diff view (git changes) and the file viewer
  // (workspace listing + cached file contents). Lives in this toolbar — not
  // in the outer ConversationTabs bar — so it sits with the other
  // files-tab-local controls.
  const queryClient = useQueryClient();
  const { refetch: refetchGitChanges, isFetching: isFetchingGitChanges } =
    useUnifiedGetGitChanges();
  const refreshFiles = () => {
    refetchGitChanges();
    queryClient.invalidateQueries({ queryKey: ["workspace-files"] });
    queryClient.invalidateQueries({ queryKey: ["workspace-file-content"] });
    queryClient.invalidateQueries({ queryKey: ["git_commits"] });
    // Per-file diff content (an already-expanded row in the Diff view) has
    // its own 5-minute staleTime and is not covered by `refetchGitChanges`
    // (which only refreshes the top-level changed-files list) — without
    // this, clicking Refresh while looking at a stale diff would leave that
    // diff's body untouched. `useAutoRefreshFilesOnEdit` already invalidates
    // this same key on every agent-driven edit; the manual button must do
    // the same. Per-commit diffs (`commit_file_diff`) are sha-addressed and
    // immutable, so they are deliberately left out here too.
    queryClient.invalidateQueries({ queryKey: ["file_diff"] });
  };

  return (
    <main
      className="h-full w-full flex flex-col items-stretch"
      data-testid="files-tab"
    >
      {/* Top toolbar: diff/files + rich/plain toggles (left-aligned) plus
          the refresh button on the right. */}
      <div className="flex items-center gap-3 px-3 py-1.5 border-b border-[var(--oh-border)]">
        <SegmentedToggle<"on" | "off" | "commits">
          ariaLabel={t(I18nKey.FILES$VIEW_TOGGLE_LABEL)}
          testId="files-tab-diff-toggle"
          value={activeView}
          options={[
            { value: "on", label: t(I18nKey.FILES$DIFF_VIEW) },
            ...(showCommitsOption
              ? [
                  {
                    value: "commits" as const,
                    label: t(I18nKey.DIFF_VIEWER$COMMITS),
                  },
                ]
              : []),
            { value: "off", label: t(I18nKey.COMMON$FILES) },
          ]}
          onChange={(value) => {
            if (value === "commits") {
              setCommitsViewSelected(true);
            } else {
              setCommitsViewSelected(false);
              setFilesTabDiffView(value === "on");
            }
          }}
        />

        {activeView === "off" && (
          <SegmentedToggle<ViewMode>
            ariaLabel={t(I18nKey.FILES$CONTENT_MODE_TOGGLE_LABEL)}
            testId="files-tab-content-mode-toggle"
            value={contentViewMode}
            options={[
              { value: "rich", label: t(I18nKey.FILES$RICH) },
              { value: "plain", label: t(I18nKey.FILES$PLAIN) },
            ]}
            onChange={setFilesTabContentViewMode}
          />
        )}

        <div className="ml-auto flex items-center gap-1">
          {/* Open the currently-selected file in a new browser tab. Only
              meaningful while we're showing a file (not the diff view) and
              we've resolved its staticUrl from the workspace fileserver. */}
          {activeView === "off" && selectedFileStaticUrl && (
            <a
              href={selectedFileStaticUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t(I18nKey.FILES$OPEN_IN_NEW_WINDOW)}
              title={t(I18nKey.FILES$OPEN_IN_NEW_WINDOW)}
              data-testid="files-tab-open-in-new-window"
              className="flex items-center justify-center w-[26px] py-1 rounded-[7px] hover:bg-[var(--oh-interactive-hover)] cursor-pointer text-white"
            >
              <LinkExternalIcon width={14} height={14} />
            </a>
          )}
          <button
            type="button"
            onClick={refreshFiles}
            disabled={isFetchingGitChanges}
            aria-label={t(I18nKey.FILES$REFRESH)}
            title={t(I18nKey.FILES$REFRESH)}
            data-testid="files-tab-refresh"
            className="flex items-center justify-center w-[26px] py-1 rounded-[7px] hover:enabled:bg-[var(--oh-interactive-hover)] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <RefreshIcon
              width={12.75}
              height={15}
              color="var(--color-white)"
              className={isFetchingGitChanges ? "animate-spin" : ""}
            />
          </button>
        </div>
      </div>

      {activeView === "on" && (
        <div className="flex-1 min-h-0">
          <GitChanges />
        </div>
      )}
      {activeView === "commits" && (
        <div className="flex-1 min-h-0">
          <GitCommits />
        </div>
      )}
      {activeView === "off" && (
        <div className="flex flex-1 flex-col min-h-0">
          {filesQuery.isLoading && (
            <div
              role="status"
              className="flex flex-1 items-center justify-center text-sm text-[var(--oh-muted)]"
            >
              {t(I18nKey.FILES$LOADING_FILES)}
            </div>
          )}
          {!filesQuery.isLoading && listFailedWithNoData && (
            <FileListErrorMessage onRetry={retryFileList} />
          )}
          {!filesQuery.isLoading && !listFailedWithNoData && (
            <>
              {listFailedWithStaleData && (
                <FileListStaleNotice onRetry={retryFileList} />
              )}
              {filesQuery.isTruncated && (
                <FileListTruncatedNotice
                  shown={paths.length}
                  total={filesQuery.totalCount}
                />
              )}
              <FileQuickRow
                paths={paths}
                selectedPath={selectedPath}
                onSelectFile={handleSelectFile}
                isTreeVisible={isTreeVisible}
                onToggleTree={() => setFilesTabTreeVisible(!isTreeVisible)}
              />
              <div className="flex h-full min-h-0 flex-1">
                {isTreeVisible && (
                  <aside
                    className="w-56 shrink-0 border-r border-[var(--oh-border)] overflow-y-auto custom-scrollbar-always"
                    data-testid="files-tab-tree"
                  >
                    <FileTreeView
                      paths={paths}
                      selectedPath={selectedPath}
                      onSelectFile={handleSelectFile}
                    />
                  </aside>
                )}
                <section
                  className="flex h-full min-h-0 min-w-0 flex-1 flex-col"
                  data-testid="files-tab-content"
                >
                  {selectedPath ? (
                    <FileContentViewer
                      path={selectedPath}
                      viewMode={contentViewMode}
                    />
                  ) : (
                    <NoFileSelectedMessage isEmpty={paths.length === 0} />
                  )}
                </section>
              </div>
            </>
          )}
        </div>
      )}
    </main>
  );
}

export default FilesTab;
