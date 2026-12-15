import { useTranslation } from "react-i18next";
import { I18nKey } from "#/i18n/declaration";
import { ModalBackdrop } from "./modal-backdrop";

interface ProjectDeleteConfirmProps {
  name: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Confirm step before a studio (Synth / Neo ME / Test) project is removed
 * from its list. Escape, a backdrop click and Cancel all close it without
 * deleting; only the danger button calls `onConfirm`.
 */
export function ProjectDeleteConfirm({
  name,
  onConfirm,
  onCancel,
}: ProjectDeleteConfirmProps) {
  const { t } = useTranslation("openhands");
  return (
    <ModalBackdrop onClose={onCancel}>
      <div
        data-testid="project-delete-confirm"
        className="flex w-[min(420px,92vw)] flex-col gap-4 rounded-xl border border-[var(--border-color)] bg-base-secondary p-6 text-[var(--text-primary)]"
      >
        <h2 className="text-base font-semibold">
          {t(I18nKey.STUDIO_PROJECT$DELETE_CONFIRM_TITLE, { name })}
        </h2>
        <p className="text-sm text-[var(--text-secondary)]">
          {t(I18nKey.STUDIO_PROJECT$DELETE_CONFIRM_BODY)}
        </p>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            data-testid="project-delete-cancel"
            onClick={onCancel}
            className="ame-btn-secondary ame-btn-sm"
          >
            {t(I18nKey.BUTTON$CANCEL)}
          </button>
          <button
            type="button"
            data-testid="project-delete-confirm-button"
            onClick={onConfirm}
            className="ame-btn-danger ame-btn-sm"
          >
            {t(I18nKey.BUTTON$DELETE)}
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
}
