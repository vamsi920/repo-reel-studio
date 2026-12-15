import React from "react";
import { useTranslation } from "react-i18next";
import { FolderOpen, GitBranch } from "lucide-react";
import { I18nKey } from "#/i18n/declaration";
import { OpenRepositoryDialog } from "#/components/features/home/open-repository-dialog";
import { FolderBrowserModal } from "#/components/features/home/workspace-dropdown/folder-browser-modal";
import type { BotHome } from "#/lib/bots/model";

/** Which code a bot works in: nothing, a folder, or a repository. */
export function BotHomePicker({
  home,
  onChange,
  testId,
}: {
  home: BotHome;
  onChange: (home: BotHome) => void;
  testId: string;
}) {
  const { t } = useTranslation("openhands");
  const [folderOpen, setFolderOpen] = React.useState(false);
  const [repoOpen, setRepoOpen] = React.useState(false);
  let label: string;
  if (home.kind === "none") label = t(I18nKey.BOTS$HOME_NONE);
  else if (home.kind === "folder")
    label = home.name.split(/[\\/]/).filter(Boolean).at(-1) ?? home.name;
  else label = home.name;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span
        data-testid={testId}
        title={home.kind === "none" ? undefined : home.name}
        className="ame-badge ame-badge-neutral max-w-[220px] truncate"
      >
        {label}
      </span>
      <button
        type="button"
        data-testid={`${testId}-folder`}
        onClick={() => setFolderOpen(true)}
        className="ame-btn-secondary ame-btn-xs flex items-center gap-1"
      >
        <FolderOpen size={12} aria-hidden />
        {t(I18nKey.BOTS$HOME_FOLDER)}
      </button>
      <button
        type="button"
        data-testid={`${testId}-repository`}
        onClick={() => setRepoOpen(true)}
        className="ame-btn-secondary ame-btn-xs flex items-center gap-1"
      >
        <GitBranch size={12} aria-hidden />
        {t(I18nKey.BOTS$HOME_REPOSITORY)}
      </button>
      {home.kind !== "none" ? (
        <button
          type="button"
          data-testid={`${testId}-clear`}
          onClick={() => onChange({ kind: "none" })}
          className="ame-btn-ghost ame-btn-xs"
        >
          {t(I18nKey.BOTS$HOME_CLEAR)}
        </button>
      ) : null}
      <FolderBrowserModal
        isOpen={folderOpen}
        onClose={() => setFolderOpen(false)}
        onAdd={(items) => {
          setFolderOpen(false);
          const folder = items[0];
          if (folder) onChange({ kind: "folder", name: folder.path });
        }}
      />
      <OpenRepositoryDialog
        isOpen={repoOpen}
        onClose={() => setRepoOpen(false)}
        onConfirm={(selection) => {
          setRepoOpen(false);
          onChange({
            kind: "repository",
            name: selection.repository.full_name,
            branch: selection.branch.name,
            gitProvider:
              selection.provider ?? selection.repository.git_provider,
          });
        }}
      />
    </div>
  );
}
