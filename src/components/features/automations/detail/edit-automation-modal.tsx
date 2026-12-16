import { useEffect, useMemo, useRef, useState } from "react";
import {
  buildGitHubEventTrigger,
  parseGitHubEventTrigger,
  type GitHubTriggerEvent,
} from "#/utils/automation-event-trigger";
import { GitHubTriggerFields } from "../github-trigger-fields";
import { ModelRecommendationHint } from "../model-recommendation-hint";
import { withoutDeliveryContract } from "#/lib/automation/delivery-contract";
import { useTranslation } from "react-i18next";
import { I18nKey } from "#/i18n/declaration";
import type { Automation } from "#/types/automation";
import { useUpdateAutomation } from "#/hooks/query/use-automations";
import { useLlmProfiles } from "#/hooks/query/use-llm-profiles";
import { SettingsInput } from "#/components/features/settings/settings-input";
import { SettingsDropdownInput } from "#/components/features/settings/settings-dropdown-input";
import { BrandButton } from "#/components/features/settings/brand-button";
import { ModalBackdrop } from "#/components/shared/modals/modal-backdrop";
import { ModalCloseButton } from "#/components/shared/modals/modal-close-button";
import {
  displaySuccessToast,
  displayErrorToast,
} from "#/utils/custom-toast-handlers";
import { getApiErrorMessage } from "#/utils/api-error-message";
import { modalTitleLgMediumClassName } from "#/utils/modal-classes";
import {
  parseCronSchedule,
  buildCronSchedule,
  formatTimeOfDay,
  parseTimeOfDay,
  replaceCronTime,
  formatEventOn,
  type SchedulePresetKind,
} from "#/utils/automation-schedule";
import {
  validateAutomationTimeout,
  AUTOMATION_TIMEOUT_DEFAULT_SECONDS,
} from "#/utils/automation-timeout";
import { useDeploymentCapabilities } from "#/hooks/query/use-manifest-capabilities";
import {
  getAttributeSpec,
  getInterfaceCopy,
} from "#/manifests/automation-interface";
import { interfaceText } from "#/manifests/automation-interface-copy";
import { cn } from "#/utils/utils";
import {
  formControlMultilineFieldClassName,
  formControlSettingsFieldClassName,
} from "#/utils/form-control-classes";

interface EditAutomationModalProps {
  automation: Automation;
  isOpen: boolean;
  onClose: () => void;
}

type FrequencyKey = SchedulePresetKind | "custom";

// Sentinel key for the "Active profile" picker option. Real profile names must
// start with an alphanumeric (backend MODEL_PROFILE_PATTERN), so this cannot
// collide with a stored profile name. Maps to an empty `form.model` (= use the
// active/default profile).
const ACTIVE_PROFILE_KEY = "__active__";

const WEEKDAY_KEYS: I18nKey[] = [
  I18nKey.AUTOMATIONS$WEEKDAY_SUN,
  I18nKey.AUTOMATIONS$WEEKDAY_MON,
  I18nKey.AUTOMATIONS$WEEKDAY_TUE,
  I18nKey.AUTOMATIONS$WEEKDAY_WED,
  I18nKey.AUTOMATIONS$WEEKDAY_THU,
  I18nKey.AUTOMATIONS$WEEKDAY_FRI,
  I18nKey.AUTOMATIONS$WEEKDAY_SAT,
];

interface FormState {
  githubEvent: GitHubTriggerEvent;
  githubMatch: string;
  name: string;
  prompt: string;
  model: string;
  frequency: FrequencyKey;
  weekday: number;
  timeOfDay: string;
  isCustomSchedule: boolean;
  rawSchedule: string;
  timeout: string;
}

function buildInitialState(automation: Automation): FormState {
  const github = withGitHubTrigger(automation);
  return { ...github, ...buildScheduleState(automation) };
}

function withGitHubTrigger(
  automation: Automation,
): Pick<FormState, "githubEvent" | "githubMatch"> {
  const parsed = parseGitHubEventTrigger(automation.trigger);
  return {
    githubEvent: parsed?.event ?? "issue_opened",
    githubMatch: parsed?.match ?? "",
  };
}

function buildScheduleState(
  automation: Automation,
): Omit<FormState, "githubEvent" | "githubMatch"> {
  const timeout = automation.timeout != null ? String(automation.timeout) : "";
  if (automation.trigger.type === "event") {
    return {
      name: automation.name,
      prompt: withoutDeliveryContract(automation.prompt ?? ""),
      model: automation.model ?? "",
      frequency: "custom",
      weekday: 1,
      timeOfDay: "",
      isCustomSchedule: true,
      rawSchedule: "",
      timeout,
    };
  }
  const parsed = parseCronSchedule(automation.trigger.schedule);
  if (parsed.kind === "custom") {
    return {
      name: automation.name,
      prompt: withoutDeliveryContract(automation.prompt ?? ""),
      model: automation.model ?? "",
      frequency: "custom",
      weekday: 1,
      timeOfDay:
        parsed.hour !== undefined && parsed.minute !== undefined
          ? formatTimeOfDay(parsed.hour, parsed.minute)
          : "",
      isCustomSchedule: true,
      rawSchedule: parsed.raw,
      timeout,
    };
  }
  return {
    name: automation.name,
    prompt: withoutDeliveryContract(automation.prompt ?? ""),
    model: automation.model ?? "",
    frequency: parsed.kind,
    weekday: parsed.kind === "weekly" ? (parsed.weekday ?? 1) : 1,
    timeOfDay: formatTimeOfDay(parsed.hour, parsed.minute),
    isCustomSchedule: false,
    rawSchedule: automation.trigger.schedule ?? "",
    timeout,
  };
}

export function EditAutomationModal({
  automation,
  isOpen,
  onClose,
}: EditAutomationModalProps) {
  const { t } = useTranslation("openhands");
  const updateMutation = useUpdateAutomation();
  // Which attributes the dialog offers, and their copy, come from the
  // interface manifest; absent one, the host defaults reproduce today's form.
  const editTitle = interfaceText(
    t,
    getInterfaceCopy().editTitle,
    I18nKey.AUTOMATIONS$EDIT_TITLE,
  );
  const nameSpec = getAttributeSpec("name");
  const promptSpec = getAttributeSpec("prompt");
  const modelSpec = getAttributeSpec("model");
  const timeoutSpec = getAttributeSpec("timeout");
  const scheduleSpec = getAttributeSpec("schedule");
  const { data: capabilities } = useDeploymentCapabilities();
  const serviceTimeoutMax = capabilities?.maxAutomationTimeoutSeconds;
  // The deployment owns the absolute ceiling. A manifest may narrow it, never
  // expand it; without discovery, leave maximum enforcement to the service.
  const timeoutMax =
    serviceTimeoutMax === undefined
      ? undefined
      : Math.min(serviceTimeoutMax, timeoutSpec.max ?? serviceTimeoutMax);
  // The deployment has no notion of a floor -- only the manifest does. Falls
  // back to 1 (today's implicit "must be positive" floor) absent a manifest.
  const timeoutMin = timeoutSpec.min ?? 1;
  const { data: profilesData, isLoading: isLoadingProfiles } = useLlmProfiles();
  const profiles = profilesData?.profiles ?? [];
  const modelItems = [
    { key: ACTIVE_PROFILE_KEY, label: t(I18nKey.COMMON$ACTIVE_PROFILE) },
    ...profiles.map((p) => ({ key: p.name, label: p.name })),
  ];

  const initial = useMemo(() => buildInitialState(automation), [automation]);
  const githubTrigger = useMemo(
    () => parseGitHubEventTrigger(automation.trigger),
    [automation.trigger],
  );
  const [form, setForm] = useState<FormState>(initial);
  const [nameError, setNameError] = useState<string | null>(null);
  const [timeoutError, setTimeoutError] = useState<string | null>(null);

  // `automation` is live react-query data, not a frozen snapshot: a
  // background refetch (mutation-triggered invalidation, refetchOnWindowFocus)
  // changes its reference while the modal stays open and would otherwise
  // re-run this effect and silently overwrite an in-progress edit. Only reset
  // on the closed -> open transition.
  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      setForm(initial);
      setNameError(null);
      setTimeoutError(null);
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, initial]);

  if (!isOpen) return null;

  const frequencyItems = [
    {
      key: "daily",
      label: t(I18nKey.AUTOMATIONS$FREQUENCY_DAILY),
    },
    {
      key: "weekdays",
      label: t(I18nKey.AUTOMATIONS$FREQUENCY_WEEKDAYS),
    },
    {
      key: "weekly",
      label: t(I18nKey.AUTOMATIONS$FREQUENCY_WEEKLY),
    },
    ...(form.isCustomSchedule
      ? [
          {
            key: "custom",
            label: t(I18nKey.AUTOMATIONS$FREQUENCY_CUSTOM),
          },
        ]
      : []),
  ];

  const weekdayItems = WEEKDAY_KEYS.map((key, index) => ({
    key: String(index),
    label: t(key),
  }));

  // A custom cron can still be re-timed when its minute and hour fields are
  // plain integers (`initial.timeOfDay` is derived exactly then); a list or
  // range there ("0 9,17 * * *") has no single time to offer, so the field is
  // disabled rather than accepting an edit that could never be saved.
  const isTimeEditable = !form.isCustomSchedule || initial.timeOfDay !== "";

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    const trimmedName = form.name.trim();
    if (!trimmedName) {
      setNameError(t(I18nKey.AUTOMATIONS$NAME_REQUIRED));
      return;
    }
    setNameError(null);

    const timeoutResult = validateAutomationTimeout(
      form.timeout,
      timeoutMax,
      timeoutMin,
    );
    if ("errorKey" in timeoutResult) {
      setTimeoutError(
        t(timeoutResult.errorKey, { max: timeoutMax, min: timeoutMin }),
      );
      return;
    }
    setTimeoutError(null);

    const body: Partial<Automation> = {};

    if (trimmedName !== automation.name) {
      body.name = trimmedName;
    }

    const trimmedPrompt = form.prompt.trim();
    const initialPrompt = withoutDeliveryContract(automation.prompt ?? "");
    if (trimmedPrompt !== initialPrompt.trim()) {
      body.prompt = trimmedPrompt.length === 0 ? null : trimmedPrompt;
    }

    const selectedModel = form.model.trim();
    const initialModel = automation.model ?? "";
    if (selectedModel !== initialModel) {
      body.model = selectedModel === "" ? null : selectedModel;
    }

    if ((timeoutResult.value ?? null) !== (automation.timeout ?? null)) {
      body.timeout = timeoutResult.value;
    }

    // GitHub triggers the app built can be changed the same way they were
    // made; anything else (Jira, hand-written filters) stays read-only.
    if (githubTrigger) {
      const next = buildGitHubEventTrigger(
        form.githubEvent,
        githubTrigger.repo,
        form.githubMatch,
      );
      if (
        next.on !== automation.trigger.on ||
        next.source !== automation.trigger.source ||
        next.filter !== automation.trigger.filter
      ) {
        body.trigger = next;
      }
    }

    if (automation.trigger.type !== "event") {
      const parsedTime = parseTimeOfDay(form.timeOfDay);
      let newSchedule: string | null = null;
      if (!form.isCustomSchedule && form.frequency !== "custom") {
        if (parsedTime) {
          newSchedule = buildCronSchedule({
            kind: form.frequency,
            hour: parsedTime.hour,
            minute: parsedTime.minute,
            weekday: form.frequency === "weekly" ? form.weekday : undefined,
          });
        }
      } else if (isTimeEditable && parsedTime && form.rawSchedule) {
        // Keep the hand-written day/month/weekday fields; only the time moves.
        newSchedule = replaceCronTime(
          form.rawSchedule,
          parsedTime.hour,
          parsedTime.minute,
        );
      }
      if (newSchedule !== null && newSchedule !== automation.trigger.schedule) {
        // The old summary ("Weekdays at 09:00") no longer describes the new
        // cron; drop it so the service recomputes it rather than keeping it.
        const { schedule_human: _staleSummary, ...trigger } =
          automation.trigger;
        body.trigger = { ...trigger, schedule: newSchedule };
      }
    }

    if (Object.keys(body).length === 0) {
      onClose();
      return;
    }

    updateMutation.mutate(
      { id: automation.id, body },
      {
        onSuccess: () => {
          displaySuccessToast(t(I18nKey.AUTOMATIONS$EDIT_SUCCESS));
          onClose();
        },
        onError: (error) => {
          displayErrorToast(
            getApiErrorMessage(error, t(I18nKey.AUTOMATIONS$EDIT_ERROR)),
          );
        },
      },
    );
  };

  return (
    <ModalBackdrop onClose={onClose} aria-label={editTitle}>
      <div className="relative w-full max-w-md rounded-xl border border-[var(--oh-border)] bg-[var(--oh-surface)] p-6">
        <ModalCloseButton onClose={onClose} testId="edit-automation-close" />

        <h2 className={modalTitleLgMediumClassName}>{editTitle}</h2>

        <form
          onSubmit={handleSubmit}
          noValidate
          className="mt-4 flex flex-col gap-4"
          aria-label={editTitle}
        >
          {nameSpec.present && (
            <SettingsInput
              testId="edit-automation-name"
              name="name"
              type="text"
              label={interfaceText(t, nameSpec.label, I18nKey.AUTOMATIONS$NAME)}
              value={form.name}
              onChange={(value) => setForm((f) => ({ ...f, name: value }))}
              error={nameError ?? undefined}
              showRequiredTag={nameSpec.required}
            />
          )}

          {promptSpec.present && (
            <label className="flex flex-col gap-2.5 w-full min-w-0">
              <span className="text-sm">
                {interfaceText(t, promptSpec.label, I18nKey.AUTOMATIONS$PROMPT)}
              </span>
              <textarea
                data-testid="edit-automation-prompt"
                name="prompt"
                value={form.prompt}
                onChange={(e) =>
                  setForm((f) => ({ ...f, prompt: e.target.value }))
                }
                rows={4}
                className={cn(
                  formControlMultilineFieldClassName,
                  "placeholder:italic",
                )}
              />
              <span className="text-xs text-muted">
                {interfaceText(
                  t,
                  promptSpec.help,
                  I18nKey.AUTOMATIONS$EDIT_PROMPT_HINT,
                )}
              </span>
            </label>
          )}

          {modelSpec.present && (isLoadingProfiles || profiles.length > 0) && (
            <SettingsDropdownInput
              testId="edit-automation-model"
              name="model"
              label={interfaceText(
                t,
                modelSpec.label,
                I18nKey.AUTOMATIONS$DETAIL$MODEL,
              )}
              items={modelItems}
              selectedKey={form.model || ACTIVE_PROFILE_KEY}
              isLoading={isLoadingProfiles}
              placeholder={t(I18nKey.COMMON$ACTIVE_PROFILE)}
              onSelectionChange={(key) =>
                setForm((f) => ({
                  ...f,
                  model: key && key !== ACTIVE_PROFILE_KEY ? String(key) : "",
                }))
              }
            />
          )}
          {modelSpec.present && (
            <ModelRecommendationHint
              profiles={profiles}
              active={profilesData?.active_profile ?? null}
              selected={form.model}
              prompt={form.prompt}
              onUse={(profile) => setForm((f) => ({ ...f, model: profile }))}
              testIdPrefix="edit-automation"
            />
          )}

          {timeoutSpec.present && (
            <div className="flex flex-col gap-2.5 w-full min-w-0">
              <SettingsInput
                testId="edit-automation-timeout"
                name="timeout"
                type="number"
                label={interfaceText(
                  t,
                  timeoutSpec.label,
                  I18nKey.AUTOMATIONS$TIMEOUT,
                )}
                value={form.timeout}
                onChange={(value) => setForm((f) => ({ ...f, timeout: value }))}
                error={timeoutError ?? undefined}
                showOptionalTag
                min={timeoutMin}
                max={timeoutMax}
                step={1}
                placeholder={String(AUTOMATION_TIMEOUT_DEFAULT_SECONDS)}
              />
              <span
                data-testid="edit-automation-timeout-hint"
                className="text-xs text-muted"
              >
                {interfaceText(
                  t,
                  timeoutSpec.help,
                  I18nKey.AUTOMATIONS$TIMEOUT_HINT,
                )}
              </span>
            </div>
          )}

          {githubTrigger ? (
            <GitHubTriggerFields
              testIdPrefix="edit-automation"
              event={form.githubEvent}
              match={form.githubMatch}
              onEventChange={(githubEvent) =>
                setForm((f) => ({ ...f, githubEvent }))
              }
              onMatchChange={(githubMatch) =>
                setForm((f) => ({ ...f, githubMatch }))
              }
            />
          ) : automation.trigger.type === "event" ? (
            <div className="flex flex-col gap-3 rounded-lg bg-[var(--oh-surface-raised)] p-3">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-muted">
                  {t(I18nKey.AUTOMATIONS$DETAIL$TRIGGER)}
                </span>
                <span className="text-sm text-content">
                  {t(I18nKey.AUTOMATIONS$DETAIL$TRIGGER_EVENT)}
                </span>
              </div>
              {automation.trigger.source && (
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-muted">
                    {t(I18nKey.AUTOMATIONS$DETAIL$EVENT_SOURCE)}
                  </span>
                  <span className="text-sm text-content">
                    {automation.trigger.source}
                  </span>
                </div>
              )}
              {automation.trigger.on && (
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-muted">
                    {t(I18nKey.AUTOMATIONS$DETAIL$EVENT_TYPE)}
                  </span>
                  <code className="text-xs font-mono text-content">
                    {formatEventOn(automation.trigger.on)}
                  </code>
                </div>
              )}
              {automation.trigger.filter && (
                <div className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted">
                    {t(I18nKey.AUTOMATIONS$DETAIL$EVENT_FILTER)}
                  </span>
                  <code className="text-xs font-mono text-content break-all">
                    {automation.trigger.filter}
                  </code>
                </div>
              )}
            </div>
          ) : scheduleSpec.present ? (
            <>
              <SettingsDropdownInput
                testId="edit-automation-frequency"
                name="frequency"
                label={interfaceText(
                  t,
                  scheduleSpec.label,
                  I18nKey.AUTOMATIONS$FREQUENCY,
                )}
                items={frequencyItems}
                selectedKey={form.frequency}
                isDisabled={form.isCustomSchedule}
                onSelectionChange={(key) => {
                  if (!key || form.isCustomSchedule) return;
                  setForm((f) => ({ ...f, frequency: key as FrequencyKey }));
                }}
              />

              {form.frequency === "weekly" && !form.isCustomSchedule && (
                <SettingsDropdownInput
                  testId="edit-automation-weekday"
                  name="weekday"
                  label={t(I18nKey.AUTOMATIONS$WEEKDAY)}
                  items={weekdayItems}
                  selectedKey={String(form.weekday)}
                  onSelectionChange={(key) => {
                    if (key === null) return;
                    setForm((f) => ({ ...f, weekday: Number(key) }));
                  }}
                />
              )}

              <label className="flex flex-col gap-2.5 w-full min-w-0">
                <span className="text-sm">
                  {t(I18nKey.AUTOMATIONS$TIME_OF_DAY)}
                </span>
                <input
                  data-testid="edit-automation-time"
                  name="timeOfDay"
                  type="time"
                  value={form.timeOfDay}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, timeOfDay: e.target.value }))
                  }
                  disabled={!isTimeEditable}
                  className={cn(
                    formControlSettingsFieldClassName,
                    "disabled:bg-[var(--oh-surface-raised)]",
                  )}
                />
                {(automation.timezone ?? automation.trigger.timezone) && (
                  <span className="text-xs text-muted">
                    {t(I18nKey.AUTOMATIONS$TIMEZONE)}:{" "}
                    {automation.timezone ?? automation.trigger.timezone}
                  </span>
                )}
              </label>

              {form.isCustomSchedule && (
                <p
                  className="text-xs text-muted"
                  data-testid="custom-schedule-hint"
                >
                  {t(I18nKey.AUTOMATIONS$CUSTOM_SCHEDULE_HINT)}
                  {form.rawSchedule && (
                    <>
                      {" "}
                      <code className="text-xs text-content">
                        {form.rawSchedule}
                      </code>
                    </>
                  )}
                </p>
              )}
            </>
          ) : null}

          <div className="mt-2 flex justify-end gap-3">
            <BrandButton
              testId="edit-automation-cancel"
              type="button"
              variant="secondary"
              onClick={onClose}
              isDisabled={updateMutation.isPending}
            >
              {t(I18nKey.AUTOMATIONS$CANCEL)}
            </BrandButton>
            <BrandButton
              testId="edit-automation-save"
              type="submit"
              variant="primary"
              isDisabled={updateMutation.isPending}
              aria-busy={updateMutation.isPending}
            >
              {updateMutation.isPending
                ? t(I18nKey.AUTOMATIONS$SAVING)
                : t(I18nKey.AUTOMATIONS$SAVE)}
            </BrandButton>
          </div>
        </form>
      </div>
    </ModalBackdrop>
  );
}
