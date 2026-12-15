import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ModalBackdrop } from "#/components/shared/modals/modal-backdrop";
import { ModalCloseButton } from "#/components/shared/modals/modal-close-button";
import { I18nKey } from "#/i18n/declaration";
import { cn } from "#/utils/utils";
import { modalTitleLgClassName } from "#/utils/modal-classes";
import { CreateInstructionsContent } from "./create-instructions";
import {
  CreateAutomationForm,
  type AutomationDraft,
} from "./create-automation-form";

interface AddAutomationModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function AddAutomationModal({
  isOpen,
  onClose,
}: AddAutomationModalProps) {
  const { t } = useTranslation("openhands");
  // The modal used to only explain how to ask an agent to build an automation,
  // which left "Add Automation" as a dead end. The form is now the primary
  // path; describing it in a conversation stays available underneath.
  const [showChatInstructions, setShowChatInstructions] = useState(false);

  // Escape (also pressed to close the repository suggestions), the backdrop
  // and the close button only dismiss the dialog: what was typed is still
  // there on reopening. Cancel and a successful create discard it.
  const draftRef = useRef<AutomationDraft | null>(null);
  const saveDraft = useCallback((draft: AutomationDraft) => {
    draftRef.current = draft;
  }, []);
  const discardAndClose = () => {
    draftRef.current = null;
    onClose();
  };

  // The parent always renders this component, only toggling `isOpen`, so
  // this instance never unmounts on close — unlike the form/instructions
  // content below, which do unmount (they're only rendered while `isOpen`).
  // Without this, switching to the chat-instructions view and closing the
  // modal left it reopening on that view instead of back on the create form.
  useEffect(() => {
    if (isOpen) setShowChatInstructions(false);
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <ModalBackdrop
      onClose={onClose}
      aria-label={
        showChatInstructions
          ? t(I18nKey.AUTOMATIONS$EMPTY_HOW_TO_CREATE_TITLE)
          : t(I18nKey.AUTOMATIONS$CREATE_TITLE)
      }
    >
      <div
        data-testid="add-automation-modal"
        className="relative flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-[var(--oh-border)] bg-base-secondary"
      >
        <ModalCloseButton
          onClose={onClose}
          testId="add-automation-modal-close"
        />
        <header className="flex-shrink-0 px-6 pb-4 pt-6">
          <h2
            id="add-automation-modal-title"
            className={cn("pr-6", modalTitleLgClassName)}
          >
            {showChatInstructions
              ? t(I18nKey.AUTOMATIONS$EMPTY_HOW_TO_CREATE_TITLE)
              : t(I18nKey.AUTOMATIONS$CREATE_TITLE)}
          </h2>
        </header>
        <div className="overflow-y-auto px-6 pb-6">
          {showChatInstructions ? (
            <CreateInstructionsContent onLaunch={onClose} />
          ) : (
            <>
              <CreateAutomationForm
                onCreated={discardAndClose}
                onCancel={discardAndClose}
                initialDraft={draftRef.current}
                onDraftChange={saveDraft}
              />
              <button
                type="button"
                data-testid="add-automation-use-chat"
                onClick={() => setShowChatInstructions(true)}
                className="mt-4 text-xs text-muted underline hover:text-content"
              >
                {t(I18nKey.AUTOMATIONS$CREATE_FROM_CHAT)}
              </button>
            </>
          )}
        </div>
      </div>
    </ModalBackdrop>
  );
}
