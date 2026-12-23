import React, { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { BaseModalTitle } from "#/components/shared/modals/confirmation-modals/base-modal";
import { ModalBackdrop } from "#/components/shared/modals/modal-backdrop";
import {
  MODAL_MAX_WIDTH_VIEWPORT,
  modalWidthClassName,
} from "#/components/shared/modals/modal-body";
import { BrandButton } from "#/components/features/settings/brand-button";
import { I18nKey } from "#/i18n/declaration";
import { LocalWorkspace, LocalWorkspaceParent } from "#/types/workspace";
import {
  type HomeDirectoryResponse,
  useHomeDirectory,
  useSearchSubdirs,
} from "#/hooks/query/use-search-subdirs";
import { getErrorStatus } from "#/hooks/query/use-settings";
import { DEFAULT_WORKING_DIR } from "#/api/agent-server-config";
import { useActiveBackend } from "#/contexts/active-backend-context";
import { cn } from "#/utils/utils";
import { modalTitleSmClassName } from "#/utils/modal-classes";
import FolderIcon from "#/icons/folder.svg?react";
import ChevronLeft from "#/icons/chevron-left-small.svg?react";

const PROJECTS_PATH = "/projects";
const CONTAINER_HOME = "/home/openhands";
/** Where a chat without a workspace works: `<this>/<conversation id>`. */
const CHAT_WORKSPACE_PATH = `${CONTAINER_HOME}/${DEFAULT_WORKING_DIR}`;

interface FolderBrowserModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAdd: (items: LocalWorkspace[]) => void;
  onAddParent?: (items: LocalWorkspaceParent[]) => void;
}

interface SidebarEntry {
  label: string;
  path: string;
  /** Stable test id suffix for a translated label. */
  id?: string;
}

interface SidebarSectionProps {
  label: string;
  entries: SidebarEntry[];
  currentPath: string | null;
  onPick: (path: string) => void;
}

function SidebarSection({
  label,
  entries,
  currentPath,
  onPick,
}: SidebarSectionProps) {
  if (entries.length === 0) return null;
  return (
    <div className="px-2 pb-3">
      <div className="px-2 pb-1 text-[11px] uppercase tracking-wide text-[var(--oh-muted)] font-semibold">
        {label}
      </div>
      <ul>
        {entries.map((entry) => {
          const isActive = currentPath === entry.path;
          return (
            <li key={entry.path}>
              <button
                type="button"
                onClick={() => onPick(entry.path)}
                data-testid={`folder-browser-sidebar-${entry.id ?? entry.label.toLowerCase()}`}
                className={cn(
                  "flex items-center gap-2 w-full px-2 py-1 rounded text-sm cursor-pointer",
                  isActive
                    ? "bg-tertiary text-white"
                    : "text-[var(--oh-text-tertiary)] hover:bg-[var(--oh-surface-raised)]",
                )}
              >
                <FolderIcon width={14} height={14} className="shrink-0" />
                <span className="truncate">{entry.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function getParentPath(path: string): string | null {
  const trimmed = trimTrailingSeparators(path);
  if (!trimmed || trimmed === "/" || isWindowsDriveRoot(trimmed)) return null;

  const idx = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (idx < 0) return null;
  if (idx === 0) return "/";

  const parent = trimmed.slice(0, idx);
  if (/^[A-Za-z]:$/.test(parent)) {
    return `${parent}${trimmed[idx]}`;
  }

  return parent;
}

function isWindowsDriveRoot(path: string): boolean {
  return /^[A-Za-z]:[\\/]?$/.test(path);
}

function trimTrailingSeparators(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  if (/^[A-Za-z]:$/.test(trimmed)) {
    const separator = path.includes("/") && !path.includes("\\") ? "/" : "\\";
    return `${trimmed}${separator}`;
  }
  return trimmed;
}

function isContainerHome(homeData: HomeDirectoryResponse | undefined): boolean {
  return homeData?.home === CONTAINER_HOME;
}

export function FolderBrowserModal({
  isOpen,
  onClose,
  onAdd,
  onAddParent,
}: FolderBrowserModalProps) {
  const { t } = useTranslation("openhands");
  const [currentPath, setCurrentPath] = useState<string | null>(null);
  const active = useActiveBackend();
  // The modal closes on the next render, so the second click of a double
  // click still lands here; in a studio it would start a second paid chat.
  const isSubmitted = useRef(false);
  useEffect(() => {
    isSubmitted.current = false;
  }, [isOpen]);

  const { data: homeData } = useHomeDirectory();

  // Initialize / reset to home each time the modal is opened
  useEffect(() => {
    if (isOpen && homeData?.home && currentPath === null) {
      setCurrentPath(isContainerHome(homeData) ? PROJECTS_PATH : homeData.home);
    }
    if (!isOpen) {
      setCurrentPath(null);
    }
  }, [isOpen, homeData?.home, currentPath]);

  // A backend switch invalidates the previous path — clear it so the
  // open/close effect can re-seed from the new backend's homeData.home.
  useEffect(() => {
    setCurrentPath(null);
  }, [active.backend.id, active.orgId]);

  const {
    data: listing,
    isLoading,
    isError,
    error,
  } = useSearchSubdirs(isOpen ? currentPath : null);

  const favorites: SidebarEntry[] = useMemo(() => {
    if (!homeData?.home) return [];
    const trimmed = trimTrailingSeparators(homeData.home) || homeData.home;
    const backendFavorites: SidebarEntry[] = [
      { label: "Home", path: trimmed },
      ...(homeData.favorites ?? []),
    ];
    if (!isContainerHome(homeData)) return backendFavorites;

    // The hosted image links ~/workspace into its volume, and the server's
    // listing skips links: the chats' folders can only be reached by path.
    const containerFavorites: SidebarEntry[] = [
      {
        id: "workspace",
        label: t(I18nKey.WORKSPACE$TITLE),
        path: CHAT_WORKSPACE_PATH,
      },
      { label: PROJECTS_PATH, path: PROJECTS_PATH },
    ];
    return [
      ...backendFavorites,
      ...containerFavorites.filter(
        ({ path }) => !backendFavorites.some((entry) => entry.path === path),
      ),
    ];
  }, [homeData, t]);

  const locations: SidebarEntry[] = homeData?.locations ?? [];

  if (!isOpen) return null;

  const subdirs = listing?.items ?? [];
  const parent = currentPath ? getParentPath(currentPath) : null;

  // The container's home lists no folders (only hidden ones and links), so
  // point at the sidebar entries that do instead of the generic empty state.
  const showHostHomeHint =
    isContainerHome(homeData) &&
    (homeData?.favorites?.length ?? 0) === 0 &&
    currentPath === homeData?.home &&
    !isLoading &&
    !isError &&
    subdirs.length === 0;

  // On a fresh container the first chat creates this folder.
  const isChatWorkspaceMissing =
    isError &&
    currentPath === CHAT_WORKSPACE_PATH &&
    getErrorStatus(error) === 404;

  const getBasename = (path: string): string => {
    const trimmed = trimTrailingSeparators(path);
    if (!trimmed) return "/";
    if (trimmed === "/" || isWindowsDriveRoot(trimmed)) return trimmed;
    const idx = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
    return idx >= 0 ? trimmed.slice(idx + 1) || trimmed : trimmed;
  };

  const handleAddDirectory = () => {
    if (!currentPath || isSubmitted.current) return;
    isSubmitted.current = true;
    const item: LocalWorkspace = {
      id: currentPath,
      name: getBasename(currentPath),
      path: currentPath,
    };
    onAdd([item]);
    onClose();
  };

  const handleAddAllSubdirectories = () => {
    if (!currentPath || !onAddParent || isSubmitted.current) return;
    isSubmitted.current = true;
    onAddParent([
      {
        id: currentPath,
        name: getBasename(currentPath),
        path: currentPath,
      },
    ]);
    onClose();
  };

  return (
    <ModalBackdrop
      onClose={onClose}
      aria-label={t(I18nKey.HOME$ADD_WORKSPACES_TITLE)}
    >
      <div
        data-testid="folder-browser-modal"
        className={cn(
          "flex flex-col bg-[var(--oh-surface)] border border-[var(--oh-border-input)] rounded-xl",
          modalWidthClassName("xl"),
          MODAL_MAX_WIDTH_VIEWPORT,
          "h-[480px]",
        )}
      >
        {/* Title bar */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-[var(--oh-border-input)]">
          <BaseModalTitle
            className={modalTitleSmClassName}
            title={t(I18nKey.HOME$ADD_WORKSPACES_TITLE)}
          />
        </div>

        {/* Body: sidebar + main */}
        <div className="flex flex-1 min-h-0 max-md:flex-col">
          {/* Sidebar */}
          <aside
            data-testid="folder-browser-sidebar"
            className="w-[180px] shrink-0 border-r border-[var(--oh-border-input)] bg-[var(--oh-surface)] py-3 overflow-y-auto max-md:max-h-[40%] max-md:w-full max-md:border-r-0 max-md:border-b"
          >
            <SidebarSection
              label={t(I18nKey.HOME$FAVORITES)}
              entries={favorites}
              currentPath={currentPath}
              onPick={setCurrentPath}
            />
            <SidebarSection
              label={t(I18nKey.HOME$LOCATIONS)}
              entries={locations}
              currentPath={currentPath}
              onPick={setCurrentPath}
            />
          </aside>

          {/* Main */}
          <div className="flex-1 flex flex-col min-h-0 min-w-0">
            {/* Nav row */}
            <div className="flex items-center gap-2 px-4 py-2 border-b border-[var(--oh-border-input)]">
              <button
                type="button"
                data-testid="folder-browser-up"
                onClick={() => parent && setCurrentPath(parent)}
                disabled={!parent}
                aria-label={t(I18nKey.COMMON$UP)}
                className="p-1 rounded hover:bg-[var(--oh-interactive-hover)] text-white disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <ChevronLeft width={16} height={16} />
              </button>
              <span
                className="text-xs text-[var(--oh-muted)] truncate"
                data-testid="folder-browser-current-path"
              >
                {currentPath ?? ""}
              </span>
            </div>

            {/* Column headers */}
            <div className="grid grid-cols-[1fr_auto] gap-2 md:grid-cols-[1fr_120px] px-4 py-1 border-b border-[var(--oh-border-input)] text-xs text-[var(--oh-text-secondary)] font-semibold">
              <span>{t(I18nKey.HOME$NAME)}</span>
              <span>{t(I18nKey.HOME$KIND)}</span>
            </div>

            {/* List */}
            <ul
              className="flex-1 overflow-auto custom-scrollbar-always"
              data-testid="folder-browser-list"
            >
              {isLoading && (
                <li className="px-4 py-2 text-sm text-[var(--oh-text-secondary)]">
                  {t(I18nKey.HOME$LOADING)}
                </li>
              )}
              {isChatWorkspaceMissing && (
                <li
                  className="px-4 py-2 text-sm text-[var(--oh-text-secondary)]"
                  data-testid="folder-browser-workspace-not-created"
                >
                  {t(I18nKey.HOME$CHAT_WORKSPACE_NOT_CREATED)}
                </li>
              )}
              {isError && !isChatWorkspaceMissing && (
                <li
                  className="px-4 py-2 text-sm text-danger"
                  data-testid="folder-browser-error"
                >
                  {(error as Error | undefined)?.message ??
                    t(I18nKey.COMMON$FAILED_TO_LOAD)}
                </li>
              )}
              {!isLoading && !isError && subdirs.length === 0 && (
                <li
                  className="px-4 py-2 text-sm text-[var(--oh-text-secondary)]"
                  data-testid={
                    showHostHomeHint
                      ? "folder-browser-host-home-hint"
                      : "folder-browser-empty"
                  }
                >
                  {showHostHomeHint
                    ? t(I18nKey.HOME$CONTAINER_HOME_EMPTY_HINT, {
                        workspace: t(I18nKey.WORKSPACE$TITLE),
                        projects: PROJECTS_PATH,
                      })
                    : t(I18nKey.HOME$NO_WORKSPACES)}
                </li>
              )}
              {subdirs.map((entry) => (
                <li key={entry.path}>
                  <button
                    type="button"
                    onClick={() => setCurrentPath(entry.path)}
                    className="grid grid-cols-[1fr_auto] gap-2 md:grid-cols-[1fr_120px] items-center w-full select-none text-left px-4 py-1.5 text-sm text-white hover:bg-[var(--oh-interactive-hover)] cursor-pointer"
                    data-testid={`folder-browser-entry-${entry.name}`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <FolderIcon width={16} height={16} className="shrink-0" />
                      <span className="truncate">{entry.name}</span>
                    </span>
                    <span className="text-[var(--oh-text-secondary)] text-xs">
                      {t(I18nKey.HOME$FOLDER)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-end gap-2 px-5 py-3 border-t border-[var(--oh-border-input)]">
          <BrandButton
            type="button"
            variant="secondary"
            onClick={onClose}
            testId="folder-browser-cancel"
          >
            {t(I18nKey.HOME$CANCEL)}
          </BrandButton>
          {onAddParent && (
            <BrandButton
              type="button"
              variant="secondary"
              onClick={handleAddAllSubdirectories}
              isDisabled={!currentPath || isLoading || isChatWorkspaceMissing}
              testId="folder-browser-add-all-subdirs"
            >
              {t(I18nKey.HOME$ADD_ALL_SUBDIRECTORIES)}
            </BrandButton>
          )}
          <BrandButton
            type="button"
            variant="primary"
            onClick={handleAddDirectory}
            isDisabled={!currentPath || isLoading || isChatWorkspaceMissing}
            testId="folder-browser-use"
          >
            {t(I18nKey.HOME$ADD_THIS_DIRECTORY)}
          </BrandButton>
        </div>
      </div>
    </ModalBackdrop>
  );
}
