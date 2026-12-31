import React from "react";
import { useTranslation } from "react-i18next";
import { I18nKey } from "#/i18n/declaration";
import { BrandButton } from "#/components/features/settings/brand-button";
import { ModalBackdrop } from "#/components/shared/modals/modal-backdrop";
import { teamRepository } from "#/lib/data-platform/repositories/team-repository";
import { teamErrorMessageKey } from "#/lib/teams/errors";
import { switchActiveTeam } from "#/hooks/query/use-teams";
import { teamFieldClassName, teamMutedTextClassName } from "./team-labels";

const NAME_MIN = 2;
const NAME_MAX = 60;

interface CreateTeamModalProps {
  onClose: () => void;
}

/**
 * Creates the team, or finds it when the server made it but its answer was
 * lost (connection dropped after the insert). Without this a retry made a
 * second team with the same name.
 */
async function createOnce(name: string): Promise<string> {
  const before = new Set(
    (await teamRepository.listMyTeams()).map((item) => item.id),
  );
  try {
    return await teamRepository.createTeam(name);
  } catch (error) {
    const after = await teamRepository.listMyTeams().catch(() => []);
    const made = after.find(
      (item) => !item.isPersonal && !before.has(item.id) && item.name === name,
    );
    if (made) return made.id;
    throw error;
  }
}

/** Creates a team and moves the app into it. */
export function CreateTeamModal({ onClose }: CreateTeamModalProps) {
  const { t } = useTranslation("openhands");
  const [name, setName] = React.useState("");
  const [isBusy, setIsBusy] = React.useState(false);
  const [errorKey, setErrorKey] = React.useState<I18nKey | null>(null);
  // Set synchronously so a second submit in the same tick is dropped.
  const inFlight = React.useRef(false);
  // The team this dialog already made. A retry after a failed switch opens
  // it instead of creating a second team with the same name.
  const createdTeamId = React.useRef<string | null>(null);

  const trimmed = name.trim().replace(/\s+/g, " ");
  const isValid = trimmed.length >= NAME_MIN && trimmed.length <= NAME_MAX;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!isValid || isBusy || inFlight.current) return;
    inFlight.current = true;
    setIsBusy(true);
    setErrorKey(null);
    try {
      if (!createdTeamId.current) {
        createdTeamId.current = await createOnce(trimmed);
      }
      await switchActiveTeam(createdTeamId.current);
    } catch (error) {
      setErrorKey(teamErrorMessageKey(error));
      setIsBusy(false);
      inFlight.current = false;
    }
  };

  return (
    <ModalBackdrop
      onClose={isBusy ? undefined : onClose}
      closeOnEscape={!isBusy}
      aria-label={t(I18nKey.TEAM$CREATE_TITLE)}
    >
      <form
        data-testid="create-team-modal"
        onSubmit={handleSubmit}
        className="bg-base-secondary flex w-[440px] max-w-[90vw] flex-col gap-4 rounded-xl border border-[var(--oh-border)] p-5"
      >
        <div className="flex flex-col gap-1">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            {t(I18nKey.TEAM$CREATE_TITLE)}
          </h2>
          <p className={teamMutedTextClassName}>
            {t(I18nKey.TEAM$CREATE_SUBTITLE)}
          </p>
        </div>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-[var(--text-secondary)]">
            {t(I18nKey.TEAM$NAME_LABEL)}
          </span>
          <input
            data-testid="create-team-name"
            className={teamFieldClassName}
            value={name}
            maxLength={NAME_MAX}
            autoComplete="off"
            placeholder={t(I18nKey.TEAM$NAME_PLACEHOLDER)}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        {errorKey ? (
          <p role="alert" className="text-sm text-[var(--error-500)]">
            {t(errorKey)}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <BrandButton
            testId="create-team-cancel"
            type="button"
            variant="secondary"
            isDisabled={isBusy}
            onClick={onClose}
          >
            {t(I18nKey.BUTTON$CANCEL)}
          </BrandButton>
          <BrandButton
            testId="create-team-submit"
            type="submit"
            variant="primary"
            isDisabled={!isValid || isBusy}
            aria-busy={isBusy}
          >
            {t(I18nKey.TEAM$CREATE_SUBMIT)}
          </BrandButton>
        </div>
      </form>
    </ModalBackdrop>
  );
}
