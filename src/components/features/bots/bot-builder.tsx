import React from "react";
import { useTranslation } from "react-i18next";
import { Shuffle, Volume2, X } from "lucide-react";
import { I18nKey } from "#/i18n/declaration";
import { cn } from "#/utils/utils";
import { ModalBackdrop } from "#/components/shared/modals/modal-backdrop";
import {
  BOT_ACCESSORIES,
  BOT_AURAS,
  BOT_AUTONOMY_LEVELS,
  BOT_EYES,
  BOT_MODULES,
  BOT_MOODS,
  BOT_NAME_MAX,
  BOT_PALETTES,
  BOT_SPECIES,
  BOT_TEXT_MAX,
  PERSONALITY_TRAITS,
  isHexColor,
  normalizeCheckIn,
  normalizeHome,
  normalizeLook,
  normalizeModel,
  normalizeModules,
  normalizePersonality,
  normalizeVoice,
  readBudget,
  type BotAutonomy,
  type BotCheckIn,
  type BotDraft,
  type BotHome,
  type BotLook,
  type BotModule,
  type BotMood,
  type BotPersonality,
  type BotVoice,
} from "#/lib/bots/model";
import { BotAvatar } from "./bot-avatar";
import { BotHomePicker } from "./bot-home-picker";
import {
  SIDEBAR_RAIL_COLLAPSE_MAX_WIDTH,
  useBreakpoint,
} from "#/hooks/use-breakpoint";
import { BotCheckInSelect, BotModelSelect } from "./bot-setup";
import { speakAs, useSpeechVoices, voicesSupported } from "./bot-voice";
import {
  ACCESSORY_LABEL,
  AURA_LABEL,
  AUTONOMY_LABEL,
  EYES_LABEL,
  MODULE_LABEL,
  MOOD_LABEL,
  SPECIES_LABEL,
  TRAIT_LABEL,
} from "./labels";
import "./bots.css";

const TABS = ["look", "personality", "job", "powers", "voice"] as const;
type Tab = (typeof TABS)[number];

const TAB_LABEL: Record<Tab, I18nKey> = {
  look: I18nKey.BOTS$TAB_LOOK,
  personality: I18nKey.BOTS$TAB_PERSONALITY,
  job: I18nKey.BOTS$TAB_JOB,
  powers: I18nKey.BOTS$TAB_POWERS,
  voice: I18nKey.BOTS$TAB_VOICE,
};

/** The draft with every optional part filled in, so the form is controlled. */
interface FullDraft {
  name: string;
  tagline: string;
  templateId?: string;
  look: BotLook;
  personality: BotPersonality;
  voice: BotVoice;
  mission: string;
  instructions: string;
  modules: BotModule[];
  autonomy: BotAutonomy;
  budget: string;
  home: BotHome;
  model: string;
  teamModel: string;
  checkIn: BotCheckIn;
}

function fill(draft: BotDraft): FullDraft {
  return {
    name: draft.name ?? "",
    tagline: draft.tagline ?? "",
    templateId: draft.templateId,
    look: normalizeLook(draft.look),
    personality: normalizePersonality(draft.personality),
    voice: normalizeVoice(draft.voice),
    mission: draft.mission ?? "",
    instructions: draft.instructions ?? "",
    modules: normalizeModules(draft.modules ?? [...BOT_MODULES]),
    autonomy: draft.autonomy ?? "balanced",
    budget:
      draft.budgetUsd === null || draft.budgetUsd === undefined
        ? ""
        : String(draft.budgetUsd),
    home: normalizeHome(draft.home),
    model: normalizeModel(draft.model),
    teamModel: normalizeModel(draft.teamModel),
    checkIn: normalizeCheckIn(draft.checkIn, "daily"),
  };
}

function pick<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

function randomLook(): BotLook {
  const palette = pick(BOT_PALETTES);
  return {
    species: pick(BOT_SPECIES),
    primary: palette.primary,
    secondary: palette.secondary,
    eyes: pick(BOT_EYES),
    accessory: pick(BOT_ACCESSORIES),
    aura: pick(BOT_AURAS),
  };
}

function Chip({
  active,
  onClick,
  children,
  testId,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  testId?: string;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "rounded-full border px-3 py-1 text-xs transition-colors",
        active
          ? "border-[var(--nb-primary)] bg-[color-mix(in_srgb,var(--nb-primary)_16%,transparent)] text-[var(--text-primary)]"
          : "border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
      )}
    >
      {children}
    </button>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs font-medium uppercase tracking-wide text-[var(--text-tertiary)]">
        {label}
      </span>
      {children}
      {hint ? (
        <span className="text-xs text-[var(--text-tertiary)]">{hint}</span>
      ) : null}
    </div>
  );
}

const INPUT =
  "w-full rounded-lg border border-[var(--oh-border)] bg-transparent px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--nb-primary)]";

interface BotBuilderProps {
  mode: "create" | "edit";
  initial: BotDraft;
  onClose: () => void;
  onSubmit: (draft: BotDraft) => void;
}

/**
 * The bot customizer: live avatar on the left, five tabs on the right.
 * Everything here is the user's choice; nothing is saved until they submit.
 */
export function BotBuilder({
  mode,
  initial,
  onClose,
  onSubmit,
}: BotBuilderProps) {
  const { t } = useTranslation("openhands");
  const isPhone = useBreakpoint(SIDEBAR_RAIL_COLLAPSE_MAX_WIDTH);
  const [draft, setDraft] = React.useState<FullDraft>(() => fill(initial));
  const [tab, setTab] = React.useState<Tab>("look");
  const [previewMood, setPreviewMood] = React.useState<BotMood>("happy");
  const [speaking, setSpeaking] = React.useState(false);
  const voices = useSpeechVoices();

  const patch = (edit: Partial<FullDraft>) =>
    setDraft((current) => ({ ...current, ...edit }));
  const patchLook = (edit: Partial<BotLook>) =>
    setDraft((current) => ({ ...current, look: { ...current.look, ...edit } }));
  const patchPersonality = (edit: Partial<BotPersonality>) =>
    setDraft((current) => ({
      ...current,
      personality: { ...current.personality, ...edit },
    }));
  const patchVoice = (edit: Partial<BotVoice>) =>
    setDraft((current) => ({
      ...current,
      voice: { ...current.voice, ...edit },
    }));

  const name = draft.name.trim();
  const canSubmit = name.length > 0;

  const budgetUsd = readBudget(draft.budget);
  const budgetErrorId = React.useId();
  const budgetRef = React.useRef<HTMLInputElement>(null);
  const [budgetRefused, setBudgetRefused] = React.useState(0);
  React.useEffect(() => {
    if (budgetRefused) budgetRef.current?.focus();
  }, [budgetRefused]);

  const submit = () => {
    if (!canSubmit) return;
    if (budgetUsd === undefined) {
      // The field may be on a tab the user has left: take them to it.
      setTab("powers");
      setBudgetRefused((count) => count + 1);
      return;
    }
    onSubmit({
      name,
      tagline: draft.tagline.trim(),
      templateId: draft.templateId,
      look: draft.look,
      personality: draft.personality,
      voice: draft.voice,
      mission: draft.mission.trim(),
      instructions: draft.instructions.trim(),
      modules: draft.modules,
      autonomy: draft.autonomy,
      budgetUsd,
      home: draft.home,
      model: draft.model,
      teamModel: draft.teamModel,
      checkIn: draft.checkIn,
    });
  };

  const toggleModule = (module: BotModule) =>
    patch({
      modules: draft.modules.includes(module)
        ? draft.modules.filter((m) => m !== module)
        : [...draft.modules, module],
    });

  const stageStyle = {
    "--nb-primary": draft.look.primary,
    "--nb-secondary": draft.look.secondary,
  } as React.CSSProperties;

  return (
    <ModalBackdrop
      onClose={onClose}
      aria-label={
        mode === "create"
          ? t(I18nKey.BOTS$BUILDER_CREATE_TITLE)
          : t(I18nKey.BOTS$BUILDER_EDIT_TITLE, { name })
      }
    >
      <div
        data-testid="bot-builder"
        style={stageStyle}
        className="flex h-[min(720px,92vh)] w-[min(960px,94vw)] flex-col overflow-hidden rounded-2xl border border-[var(--border-color)] bg-base-secondary text-[var(--text-primary)] shadow-2xl md:flex-row"
      >
        {/* Live preview */}
        <div
          data-testid="bot-builder-preview"
          className="nb-stage flex shrink-0 items-center gap-4 p-4 md:w-[320px] md:flex-col md:p-6"
        >
          <BotAvatar
            look={draft.look}
            mood={previewMood}
            speaking={speaking}
            size={isPhone ? 72 : 200}
            label={name || t(I18nKey.BOTS$BUILDER_CREATE_TITLE)}
          />
          <div className="min-w-0 flex-1 md:flex-none md:text-center">
            <div className="break-words text-lg font-semibold">
              {name || t(I18nKey.BOTS$NAME_PLACEHOLDER)}
            </div>
            {draft.tagline ? (
              <div className="text-xs text-[var(--text-secondary)]">
                {draft.tagline}
              </div>
            ) : null}
          </div>
          <div
            data-testid="bot-builder-moods"
            className="flex flex-col items-center gap-2 max-md:hidden"
          >
            <span className="text-[11px] uppercase tracking-wide text-[var(--text-tertiary)]">
              {t(I18nKey.BOTS$PREVIEW_MOOD)}
            </span>
            <div className="flex flex-wrap justify-center gap-1">
              {BOT_MOODS.map((mood) => (
                <Chip
                  key={mood}
                  active={previewMood === mood}
                  onClick={() => setPreviewMood(mood)}
                  testId={`bot-builder-mood-${mood}`}
                >
                  {t(MOOD_LABEL[mood])}
                </Chip>
              ))}
            </div>
          </div>
          <button
            type="button"
            data-testid="bot-builder-randomize"
            onClick={() => patch({ look: randomLook() })}
            className="ame-btn-secondary ame-btn-sm flex items-center gap-2 md:mt-auto"
          >
            <Shuffle size={14} aria-hidden />
            {t(I18nKey.BOTS$RANDOMIZE)}
          </button>
        </div>

        {/* Form */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex items-center justify-between gap-3 px-6 pt-5">
            <h2 className="text-lg font-semibold">
              {mode === "create"
                ? t(I18nKey.BOTS$BUILDER_CREATE_TITLE)
                : t(I18nKey.BOTS$BUILDER_EDIT_TITLE, { name })}
            </h2>
            <button
              type="button"
              data-testid="bot-builder-close"
              aria-label={t(I18nKey.BOTS$CANCEL)}
              onClick={onClose}
              className="ame-btn-icon ame-btn-icon-sm"
            >
              <X size={16} aria-hidden />
            </button>
          </div>
          <div
            role="tablist"
            className="flex shrink-0 gap-1 overflow-x-auto border-b border-[var(--border-color)] px-5 pt-3"
          >
            {TABS.map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                data-testid={`bot-builder-tab-${id}`}
                onClick={() => setTab(id)}
                className={cn(
                  "-mb-px border-b-2 px-3 py-2 text-sm",
                  tab === id
                    ? "border-[var(--nb-primary)] text-[var(--text-primary)]"
                    : "border-transparent text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]",
                )}
              >
                {t(TAB_LABEL[id])}
              </button>
            ))}
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 py-5">
            {tab === "look" ? (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={t(I18nKey.BOTS$FIELD_NAME)}>
                    <input
                      data-testid="bot-builder-name"
                      value={draft.name}
                      maxLength={BOT_NAME_MAX}
                      placeholder={t(I18nKey.BOTS$NAME_PLACEHOLDER)}
                      onChange={(e) => patch({ name: e.target.value })}
                      className={INPUT}
                    />
                  </Field>
                  <Field label={t(I18nKey.BOTS$FIELD_TAGLINE)}>
                    <input
                      data-testid="bot-builder-tagline"
                      value={draft.tagline}
                      maxLength={80}
                      placeholder={t(I18nKey.BOTS$TAGLINE_PLACEHOLDER)}
                      onChange={(e) => patch({ tagline: e.target.value })}
                      className={INPUT}
                    />
                  </Field>
                </div>
                <Field label={t(I18nKey.BOTS$FIELD_SPECIES)}>
                  <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
                    {BOT_SPECIES.map((species) => (
                      <button
                        key={species}
                        type="button"
                        data-testid={`bot-builder-species-${species}`}
                        aria-pressed={draft.look.species === species}
                        aria-label={t(SPECIES_LABEL[species])}
                        title={t(SPECIES_LABEL[species])}
                        onClick={() => patchLook({ species })}
                        className={cn(
                          "flex aspect-square items-center justify-center rounded-xl border transition-colors",
                          draft.look.species === species
                            ? "border-[var(--nb-primary)] bg-[color-mix(in_srgb,var(--nb-primary)_14%,transparent)]"
                            : "border-[var(--border-color)] hover:border-[var(--text-tertiary)]",
                        )}
                      >
                        <BotAvatar
                          look={{ ...draft.look, species, aura: "none" }}
                          size={44}
                          still
                        />
                      </button>
                    ))}
                  </div>
                </Field>
                <Field label={t(I18nKey.BOTS$FIELD_COLORS)}>
                  <div className="flex flex-wrap items-center gap-2">
                    {BOT_PALETTES.map((palette) => (
                      <button
                        key={palette.id}
                        type="button"
                        data-testid={`bot-builder-palette-${palette.id}`}
                        aria-label={palette.id}
                        aria-pressed={
                          draft.look.primary === palette.primary &&
                          draft.look.secondary === palette.secondary
                        }
                        onClick={() =>
                          patchLook({
                            primary: palette.primary,
                            secondary: palette.secondary,
                          })
                        }
                        style={{
                          background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})`,
                        }}
                        className={cn(
                          "h-8 w-8 rounded-full border-2",
                          draft.look.primary === palette.primary &&
                            draft.look.secondary === palette.secondary
                            ? "border-[var(--text-primary)]"
                            : "border-transparent",
                        )}
                      />
                    ))}
                    <label className="ml-2 flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                      {t(I18nKey.BOTS$FIELD_PRIMARY)}
                      <input
                        type="color"
                        data-testid="bot-builder-primary"
                        value={draft.look.primary}
                        onChange={(e) =>
                          isHexColor(e.target.value) &&
                          patchLook({ primary: e.target.value })
                        }
                        className="h-7 w-9 cursor-pointer rounded border-0 bg-transparent p-0"
                      />
                    </label>
                    <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                      {t(I18nKey.BOTS$FIELD_SECONDARY)}
                      <input
                        type="color"
                        data-testid="bot-builder-secondary"
                        value={draft.look.secondary}
                        onChange={(e) =>
                          isHexColor(e.target.value) &&
                          patchLook({ secondary: e.target.value })
                        }
                        className="h-7 w-9 cursor-pointer rounded border-0 bg-transparent p-0"
                      />
                    </label>
                  </div>
                </Field>
                <Field label={t(I18nKey.BOTS$FIELD_EYES)}>
                  <div className="flex flex-wrap gap-2">
                    {BOT_EYES.map((eyes) => (
                      <Chip
                        key={eyes}
                        active={draft.look.eyes === eyes}
                        onClick={() => patchLook({ eyes })}
                        testId={`bot-builder-eyes-${eyes}`}
                      >
                        {t(EYES_LABEL[eyes])}
                      </Chip>
                    ))}
                  </div>
                </Field>
                <Field label={t(I18nKey.BOTS$FIELD_ACCESSORY)}>
                  <div className="flex flex-wrap gap-2">
                    {BOT_ACCESSORIES.map((accessory) => (
                      <Chip
                        key={accessory}
                        active={draft.look.accessory === accessory}
                        onClick={() => patchLook({ accessory })}
                        testId={`bot-builder-accessory-${accessory}`}
                      >
                        {t(ACCESSORY_LABEL[accessory])}
                      </Chip>
                    ))}
                  </div>
                </Field>
                <Field label={t(I18nKey.BOTS$FIELD_AURA)}>
                  <div className="flex flex-wrap gap-2">
                    {BOT_AURAS.map((aura) => (
                      <Chip
                        key={aura}
                        active={draft.look.aura === aura}
                        onClick={() => patchLook({ aura })}
                        testId={`bot-builder-aura-${aura}`}
                      >
                        {t(AURA_LABEL[aura])}
                      </Chip>
                    ))}
                  </div>
                </Field>
              </>
            ) : null}

            {tab === "personality" ? (
              <>
                <p className="text-sm text-[var(--text-secondary)]">
                  {t(I18nKey.BOTS$PERSONALITY_HINT)}
                </p>
                {PERSONALITY_TRAITS.map((trait) => (
                  <div key={trait} className="flex flex-col gap-1">
                    <div className="flex items-center justify-between text-sm">
                      <span className="font-medium">
                        {t(TRAIT_LABEL[trait].name)}
                      </span>
                      <span className="tabular-nums text-[var(--text-tertiary)]">
                        {draft.personality[trait]}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      data-testid={`bot-builder-trait-${trait}`}
                      aria-label={t(TRAIT_LABEL[trait].name)}
                      value={draft.personality[trait]}
                      onChange={(e) =>
                        patchPersonality({ [trait]: Number(e.target.value) })
                      }
                      className="nb-slider w-full"
                    />
                    <div className="flex justify-between text-[11px] text-[var(--text-tertiary)]">
                      <span>{t(TRAIT_LABEL[trait].low)}</span>
                      <span>{t(TRAIT_LABEL[trait].high)}</span>
                    </div>
                  </div>
                ))}
                <Field label={t(I18nKey.BOTS$FIELD_CATCHPHRASE)}>
                  <input
                    data-testid="bot-builder-catchphrase"
                    value={draft.personality.catchphrase}
                    maxLength={80}
                    placeholder={t(I18nKey.BOTS$CATCHPHRASE_PLACEHOLDER)}
                    onChange={(e) =>
                      patchPersonality({ catchphrase: e.target.value })
                    }
                    className={INPUT}
                  />
                </Field>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    data-testid="bot-builder-emoji"
                    checked={draft.personality.emoji}
                    onChange={(e) =>
                      patchPersonality({ emoji: e.target.checked })
                    }
                    className="nb-slider"
                  />
                  {t(I18nKey.BOTS$FIELD_EMOJI)}
                </label>
              </>
            ) : null}

            {tab === "job" ? (
              <>
                <Field label={t(I18nKey.BOTS$FIELD_MISSION)}>
                  <textarea
                    data-testid="bot-builder-mission"
                    value={draft.mission}
                    rows={3}
                    maxLength={BOT_TEXT_MAX}
                    placeholder={t(I18nKey.BOTS$MISSION_PLACEHOLDER)}
                    onChange={(e) => patch({ mission: e.target.value })}
                    className={cn(INPUT, "resize-y")}
                  />
                </Field>
                <Field label={t(I18nKey.BOTS$FIELD_INSTRUCTIONS)}>
                  <textarea
                    data-testid="bot-builder-instructions"
                    value={draft.instructions}
                    rows={5}
                    maxLength={BOT_TEXT_MAX}
                    placeholder={t(I18nKey.BOTS$INSTRUCTIONS_PLACEHOLDER)}
                    onChange={(e) => patch({ instructions: e.target.value })}
                    className={cn(INPUT, "resize-y")}
                  />
                </Field>
                <Field
                  label={t(I18nKey.BOTS$FIELD_HOME)}
                  hint={t(I18nKey.BOTS$HOME_HINT)}
                >
                  <BotHomePicker
                    testId="bot-builder-home"
                    home={draft.home}
                    onChange={(home) => patch({ home })}
                  />
                </Field>
              </>
            ) : null}

            {tab === "powers" ? (
              <>
                <Field
                  label={t(I18nKey.BOTS$FIELD_MODULES)}
                  hint={t(I18nKey.BOTS$MODULES_HINT)}
                >
                  <div className="flex gap-2">
                    <button
                      type="button"
                      data-testid="bot-builder-modules-all"
                      onClick={() => patch({ modules: [...BOT_MODULES] })}
                      className="ame-btn-ghost ame-btn-xs"
                    >
                      {t(I18nKey.BOTS$MODULES_ALL)}
                    </button>
                    <button
                      type="button"
                      data-testid="bot-builder-modules-none"
                      onClick={() => patch({ modules: [] })}
                      className="ame-btn-ghost ame-btn-xs"
                    >
                      {t(I18nKey.BOTS$MODULES_NONE)}
                    </button>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {BOT_MODULES.map((module) => {
                      const on = draft.modules.includes(module);
                      return (
                        <button
                          key={module}
                          type="button"
                          role="switch"
                          aria-checked={on}
                          data-testid={`bot-builder-module-${module}`}
                          onClick={() => toggleModule(module)}
                          className={cn(
                            "flex items-start gap-3 rounded-xl border p-3 text-left transition-colors",
                            on
                              ? "border-[var(--nb-primary)] bg-[color-mix(in_srgb,var(--nb-primary)_10%,transparent)]"
                              : "border-[var(--border-color)] opacity-70",
                          )}
                        >
                          <span
                            aria-hidden
                            className={cn(
                              "mt-0.5 flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors",
                              on
                                ? "justify-end bg-[var(--nb-primary)]"
                                : "justify-start bg-[var(--border-color)]",
                            )}
                          >
                            <span className="h-3 w-3 rounded-full bg-white" />
                          </span>
                          <span className="flex min-w-0 flex-col">
                            <span className="text-sm font-medium">
                              {t(MODULE_LABEL[module].name)}
                            </span>
                            <span className="text-xs text-[var(--text-tertiary)]">
                              {t(MODULE_LABEL[module].description)}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </Field>
                <Field label={t(I18nKey.BOTS$FIELD_AUTONOMY)}>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {BOT_AUTONOMY_LEVELS.map((level) => (
                      <button
                        key={level}
                        type="button"
                        aria-pressed={draft.autonomy === level}
                        data-testid={`bot-builder-autonomy-${level}`}
                        onClick={() => patch({ autonomy: level })}
                        className={cn(
                          "flex flex-col gap-1 rounded-xl border p-3 text-left",
                          draft.autonomy === level
                            ? "border-[var(--nb-primary)] bg-[color-mix(in_srgb,var(--nb-primary)_10%,transparent)]"
                            : "border-[var(--border-color)]",
                        )}
                      >
                        <span className="text-sm font-medium">
                          {t(AUTONOMY_LABEL[level].name)}
                        </span>
                        <span className="text-xs text-[var(--text-tertiary)]">
                          {t(AUTONOMY_LABEL[level].description)}
                        </span>
                      </button>
                    ))}
                  </div>
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field
                    label={t(I18nKey.BOTS$MODEL_OWN)}
                    hint={t(I18nKey.BOTS$MODEL_OWN_HINT)}
                  >
                    <BotModelSelect
                      testId="bot-builder-model"
                      label={t(I18nKey.BOTS$MODEL_OWN)}
                      value={draft.model}
                      onChange={(model) => patch({ model })}
                    />
                  </Field>
                  <Field
                    label={t(I18nKey.BOTS$MODEL_TEAM)}
                    hint={t(I18nKey.BOTS$MODEL_TEAM_HINT)}
                  >
                    <BotModelSelect
                      testId="bot-builder-team-model"
                      label={t(I18nKey.BOTS$MODEL_TEAM)}
                      value={draft.teamModel}
                      onChange={(teamModel) => patch({ teamModel })}
                    />
                  </Field>
                </div>
                <Field
                  label={t(I18nKey.BOTS$CHECK_IN)}
                  hint={t(I18nKey.BOTS$CHECK_IN_HINT)}
                >
                  <BotCheckInSelect
                    testId="bot-builder-check-in"
                    value={draft.checkIn}
                    onChange={(checkIn) => patch({ checkIn })}
                  />
                </Field>
                <Field
                  label={t(I18nKey.BOTS$FIELD_BUDGET)}
                  hint={t(I18nKey.BOTS$BUDGET_HINT)}
                >
                  {/* Text, not number: a number field reports "-" or "abc"
                      as empty, which would mean "no cap". */}
                  <input
                    ref={budgetRef}
                    type="text"
                    inputMode="decimal"
                    data-testid="bot-builder-budget"
                    aria-label={t(I18nKey.BOTS$FIELD_BUDGET)}
                    aria-invalid={budgetUsd === undefined}
                    aria-describedby={
                      budgetUsd === undefined ? budgetErrorId : undefined
                    }
                    value={draft.budget}
                    placeholder={t(I18nKey.BOTS$BUDGET_PLACEHOLDER)}
                    onChange={(e) => patch({ budget: e.target.value })}
                    className={cn(
                      INPUT,
                      "max-w-[180px]",
                      budgetUsd === undefined && "border-red-500",
                    )}
                  />
                  {budgetUsd === undefined ? (
                    <p
                      id={budgetErrorId}
                      role="alert"
                      className="text-xs text-danger"
                    >
                      {t(I18nKey.BOTS$BUDGET_INVALID)}
                    </p>
                  ) : null}
                </Field>
              </>
            ) : null}

            {tab === "voice" ? (
              <>
                {voicesSupported() ? (
                  <>
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        data-testid="bot-builder-voice-enabled"
                        checked={draft.voice.enabled}
                        onChange={(e) =>
                          patchVoice({ enabled: e.target.checked })
                        }
                        className="nb-slider"
                      />
                      {t(I18nKey.BOTS$VOICE_ENABLED)}
                    </label>
                    <p className="text-xs text-[var(--text-tertiary)]">
                      {t(I18nKey.BOTS$VOICE_HINT)}
                    </p>
                    <Field label={t(I18nKey.BOTS$FIELD_VOICE)}>
                      <select
                        data-testid="bot-builder-voice"
                        value={draft.voice.voiceUri}
                        onChange={(e) =>
                          patchVoice({ voiceUri: e.target.value })
                        }
                        className={INPUT}
                      >
                        <option value="">
                          {t(I18nKey.BOTS$VOICE_DEFAULT)}
                        </option>
                        {voices.map((voice) => (
                          <option key={voice.voiceURI} value={voice.voiceURI}>
                            {`${voice.name} (${voice.lang})`}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field label={t(I18nKey.BOTS$FIELD_RATE)}>
                        <input
                          type="range"
                          min={0.5}
                          max={2}
                          step={0.1}
                          data-testid="bot-builder-voice-rate"
                          aria-label={t(I18nKey.BOTS$FIELD_RATE)}
                          value={draft.voice.rate}
                          onChange={(e) =>
                            patchVoice({ rate: Number(e.target.value) })
                          }
                          className="nb-slider w-full"
                        />
                      </Field>
                      <Field label={t(I18nKey.BOTS$FIELD_PITCH)}>
                        <input
                          type="range"
                          min={0}
                          max={2}
                          step={0.1}
                          data-testid="bot-builder-voice-pitch"
                          aria-label={t(I18nKey.BOTS$FIELD_PITCH)}
                          value={draft.voice.pitch}
                          onChange={(e) =>
                            patchVoice({ pitch: Number(e.target.value) })
                          }
                          className="nb-slider w-full"
                        />
                      </Field>
                    </div>
                    <button
                      type="button"
                      data-testid="bot-builder-voice-test"
                      onClick={() =>
                        speakAs(
                          draft.voice,
                          t(I18nKey.BOTS$VOICE_SAMPLE, {
                            name: name || t(I18nKey.BOTS$PAGE_TITLE),
                          }),
                          setSpeaking,
                        )
                      }
                      className="ame-btn-secondary ame-btn-sm flex w-fit items-center gap-2"
                    >
                      <Volume2 size={14} aria-hidden />
                      {t(I18nKey.BOTS$VOICE_TEST)}
                    </button>
                  </>
                ) : (
                  <p
                    data-testid="bot-builder-voice-unsupported"
                    className="text-sm text-[var(--text-secondary)]"
                  >
                    {t(I18nKey.BOTS$VOICE_UNSUPPORTED)}
                  </p>
                )}
              </>
            ) : null}
          </div>

          <div className="flex shrink-0 justify-end gap-2 border-t border-[var(--border-color)] px-6 py-4">
            <button
              type="button"
              onClick={onClose}
              className="ame-btn-secondary ame-btn-sm"
            >
              {t(I18nKey.BOTS$CANCEL)}
            </button>
            <button
              type="button"
              data-testid="bot-builder-submit"
              disabled={!canSubmit}
              onClick={submit}
              className="ame-btn-primary ame-btn-sm"
            >
              {mode === "create"
                ? t(I18nKey.BOTS$BUILDER_CREATE)
                : t(I18nKey.BOTS$BUILDER_SAVE)}
            </button>
          </div>
        </div>
      </div>
    </ModalBackdrop>
  );
}
