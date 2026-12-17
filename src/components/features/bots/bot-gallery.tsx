import React from "react";
import { useTranslation } from "react-i18next";
import {
  Bot as BotIcon,
  Copy,
  Download,
  Footprints,
  Pin,
  Plus,
  Search,
  Settings2,
  Trash2,
  Upload,
} from "lucide-react";
import { I18nKey } from "#/i18n/declaration";
import { cn } from "#/utils/utils";
import { useNavigation } from "#/context/navigation-context";
import { ModalBackdrop } from "#/components/shared/modals/modal-backdrop";
import { displayErrorToast } from "#/utils/custom-toast-handlers";
import { useDeleteConversation } from "#/hooks/mutation/use-delete-conversation";
import {
  botConversationIds,
  openDecisions,
  rankBots,
  useBotsStore,
  type BotRecord,
} from "#/stores/bots-store";
import {
  presenceOf,
  useBotsLiveStore,
  type BotPresence,
} from "#/stores/bots-live-store";
import {
  MAX_BOTS,
  exportBot,
  importBot,
  levelOf,
  type BotDraft,
} from "#/lib/bots/model";
import {
  BLANK_TEMPLATE_ID,
  TEMPLATE_LIBRARY,
  draftFromTemplate,
  findTemplate,
  type BotTemplate,
} from "#/lib/bots/templates";
import { BotAvatar } from "./bot-avatar";
import { BotBuilder } from "./bot-builder";
import { BotGoalBox } from "./bot-goal-box";
import { BotInbox } from "./bot-inbox";
import {
  MODULE_LABEL,
  PRESENCE_LABEL,
  RANK_LABEL,
  relativeTime,
} from "./labels";
import "./bots.css";

const EXPORT_MIME = "application/json";

const FILTERS = ["all", "needs_you", "working", "ready"] as const;
type Filter = (typeof FILTERS)[number];
const FILTER_LABEL: Record<Filter, I18nKey> = {
  all: I18nKey.BOTS$FILTER_ALL,
  needs_you: I18nKey.BOTS$PRESENCE_NEEDS_YOU,
  working: I18nKey.BOTS$PRESENCE_WORKING,
  ready: I18nKey.BOTS$PRESENCE_READY,
};

const PRESENCE_BADGE: Record<BotPresence, string> = {
  needs_you: "ame-badge-warning",
  working: "ame-badge-primary",
  failed: "ame-badge-danger",
  ready: "ame-badge-success",
  checking: "ame-badge-neutral",
  new: "ame-badge-neutral",
};

function downloadBot(bot: BotRecord) {
  const blob = new Blob([exportBot(bot)], { type: EXPORT_MIME });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${bot.name.replace(/[^\w-]+/g, "-").toLowerCase() || "bot"}.neobot.json`;
  link.click();
  URL.revokeObjectURL(url);
}

function stageStyle(look: { primary: string; secondary: string }) {
  return {
    "--nb-primary": look.primary,
    "--nb-secondary": look.secondary,
  } as React.CSSProperties;
}

function BotCard({
  bot,
  presence,
  onOpen,
  onPin,
  onEdit,
  onDuplicate,
  onDelete,
}: {
  bot: BotRecord;
  presence: BotPresence;
  onOpen: () => void;
  onPin: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const { t, i18n } = useTranslation("openhands");
  const level = levelOf(bot.stats);
  const waiting = openDecisions(bot).length;
  let activity = "";
  if (bot.stats.lastActiveAt) {
    activity = t(I18nKey.BOTS$LAST_ACTIVE, {
      when: relativeTime(bot.stats.lastActiveAt, i18n.language),
    });
  } else if (!bot.conversationId) {
    // A bot that only chatted has no recorded action, but it was started.
    activity = t(I18nKey.BOTS$NEVER_ACTIVE);
  }
  return (
    <li
      data-testid={`bot-card-${bot.id}`}
      style={stageStyle(bot.look)}
      className="nb-card ame-card flex flex-col overflow-hidden !p-0"
    >
      <button
        type="button"
        data-testid={`bot-open-${bot.id}`}
        onClick={onOpen}
        className="nb-stage flex items-center gap-4 p-4 text-left"
      >
        <BotAvatar
          look={bot.look}
          mood={waiting > 0 ? "alert" : bot.mood}
          size={84}
          label={bot.name}
        />
        <span className="flex min-w-0 flex-col gap-1">
          <span className="truncate text-base font-semibold text-[var(--text-primary)]">
            {bot.name}
          </span>
          {bot.tagline ? (
            <span className="line-clamp-2 text-xs text-[var(--text-secondary)]">
              {bot.tagline}
            </span>
          ) : null}
          <span className="flex flex-wrap items-center gap-1.5 pt-1">
            {presence !== "needs_you" ? (
              <span className={cn("ame-badge", PRESENCE_BADGE[presence])}>
                {t(PRESENCE_LABEL[presence])}
              </span>
            ) : null}
            <span className="ame-badge ame-badge-neutral">
              {t(I18nKey.BOTS$LEVEL, { level: level.level })}
            </span>
            <span className="ame-badge ame-badge-neutral">
              {t(RANK_LABEL[level.rank])}
            </span>
            {waiting > 0 ? (
              <span
                data-testid={`bot-waiting-${bot.id}`}
                className="ame-badge ame-badge-warning"
              >
                {t(I18nKey.BOTS$COMPANION_NEEDS_YOU, { count: waiting })}
              </span>
            ) : null}
            {bot.follow ? (
              <span className="ame-badge ame-badge-neutral flex items-center gap-1">
                <Footprints size={10} aria-hidden />
                {t(I18nKey.BOTS$FOLLOWING)}
              </span>
            ) : null}
          </span>
        </span>
      </button>
      <div className="flex items-center justify-between gap-2 border-t border-[var(--border-color)] px-4 py-2.5">
        <span className="truncate text-xs text-[var(--text-tertiary)]">
          {t(I18nKey.BOTS$MODULE_COUNT, { count: bot.modules.length })}
          {activity ? ` · ${activity}` : null}
        </span>
        <div className="flex shrink-0 gap-1">
          <button
            type="button"
            data-testid={`bot-pin-${bot.id}`}
            aria-pressed={bot.pinned}
            aria-label={t(bot.pinned ? I18nKey.BOTS$UNPIN : I18nKey.BOTS$PIN)}
            title={t(bot.pinned ? I18nKey.BOTS$UNPIN : I18nKey.BOTS$PIN)}
            onClick={onPin}
            className={cn(
              "ame-btn-icon ame-btn-icon-sm",
              bot.pinned && "ame-btn-icon-primary",
            )}
          >
            <Pin size={14} aria-hidden />
          </button>
          <button
            type="button"
            data-testid={`bot-edit-${bot.id}`}
            aria-label={t(I18nKey.BOTS$EDIT)}
            title={t(I18nKey.BOTS$EDIT)}
            onClick={onEdit}
            className="ame-btn-icon ame-btn-icon-sm"
          >
            <Settings2 size={14} aria-hidden />
          </button>
          <button
            type="button"
            data-testid={`bot-duplicate-${bot.id}`}
            aria-label={t(I18nKey.BOTS$DUPLICATE)}
            title={t(I18nKey.BOTS$DUPLICATE)}
            onClick={onDuplicate}
            className="ame-btn-icon ame-btn-icon-sm"
          >
            <Copy size={14} aria-hidden />
          </button>
          <button
            type="button"
            data-testid={`bot-export-${bot.id}`}
            aria-label={t(I18nKey.BOTS$EXPORT)}
            title={t(I18nKey.BOTS$EXPORT)}
            onClick={() => downloadBot(bot)}
            className="ame-btn-icon ame-btn-icon-sm"
          >
            <Download size={14} aria-hidden />
          </button>
          <button
            type="button"
            data-testid={`bot-delete-${bot.id}`}
            aria-label={t(I18nKey.BOTS$DELETE)}
            title={t(I18nKey.BOTS$DELETE)}
            onClick={onDelete}
            className="ame-btn-icon ame-btn-icon-sm"
          >
            <Trash2 size={14} aria-hidden />
          </button>
        </div>
      </div>
    </li>
  );
}

function TemplateCard({
  template,
  disabled,
  onUse,
}: {
  template: BotTemplate;
  disabled: boolean;
  onUse: () => void;
}) {
  const { t } = useTranslation("openhands");
  return (
    <li
      data-testid={`bot-template-${template.id}`}
      style={stageStyle(template.look)}
      className="nb-card ame-card flex flex-col gap-3 overflow-hidden !p-0"
    >
      <div className="nb-stage flex items-center gap-3 p-4">
        <BotAvatar look={template.look} mood="happy" size={72} still />
        <div className="min-w-0">
          <div className="truncate text-base font-semibold text-[var(--text-primary)]">
            {template.name}
          </div>
          <div className="text-xs text-[var(--text-secondary)]">
            {template.tagline}
          </div>
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-3 px-4 pb-4">
        <p className="text-xs text-[var(--text-secondary)]">
          <span className="font-semibold text-[var(--text-primary)]">
            {t(I18nKey.BOTS$OWNS)}
            {": "}
          </span>
          {template.owns}
        </p>
        <div className="flex flex-wrap gap-1">
          {template.modules.slice(0, 5).map((module) => (
            <span key={module} className="ame-badge ame-badge-neutral">
              {t(MODULE_LABEL[module].name)}
            </span>
          ))}
          {template.modules.length > 5 ? (
            <span className="ame-badge ame-badge-neutral">
              {`+${template.modules.length - 5}`}
            </span>
          ) : null}
        </div>
        <button
          type="button"
          disabled={disabled}
          data-testid={`bot-template-use-${template.id}`}
          onClick={onUse}
          className="ame-btn-secondary ame-btn-sm mt-auto w-fit"
        >
          {t(I18nKey.BOTS$USE_TEMPLATE)}
        </button>
      </div>
    </li>
  );
}

type BuilderState =
  | { mode: "create"; draft: BotDraft }
  | { mode: "edit"; botId: string; draft: BotDraft };

/** `/bots`: every bot in this workspace, plus the starters to make more. */
export function BotGallery({ creating = false }: { creating?: boolean }) {
  const { t } = useTranslation("openhands");
  const { navigate } = useNavigation();
  const botsById = useBotsStore((s) => s.bots);
  const createBot = useBotsStore((s) => s.createBot);
  const updateBot = useBotsStore((s) => s.updateBot);
  const duplicateBot = useBotsStore((s) => s.duplicateBot);
  const removeBot = useBotsStore((s) => s.removeBot);
  const { mutate: deleteConversation } = useDeleteConversation();
  const bots = React.useMemo(
    () => rankBots(Object.values(botsById)),
    [botsById],
  );
  const setPinned = useBotsStore((s) => s.setPinned);
  const live = useBotsLiveStore((s) => s.byBot);
  const [filter, setFilter] = React.useState<Filter>("all");
  const [search, setSearch] = React.useState("");
  const shown = bots.filter(
    (bot) => filter === "all" || presenceOf(bot, live[bot.id]) === filter,
  );
  const [builder, setBuilder] = React.useState<BuilderState | null>(null);
  const [deleting, setDeleting] = React.useState<BotRecord | null>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const full = bots.length >= MAX_BOTS;
  const wanted = search.trim().toLowerCase();
  const templates = TEMPLATE_LIBRARY.filter((template) =>
    `${template.name} ${template.tagline} ${template.owns} ${template.mission} ${template.keywords ?? ""}`
      .toLowerCase()
      .includes(wanted),
  );

  const openTemplate = (template: BotTemplate) =>
    setBuilder({ mode: "create", draft: draftFromTemplate(template) });

  const submit = (draft: BotDraft) => {
    if (!builder) return;
    if (builder.mode === "edit") {
      updateBot(builder.botId, draft);
      setBuilder(null);
      return;
    }
    const created = createBot(draft);
    setBuilder(null);
    if (!created) {
      displayErrorToast(t(I18nKey.BOTS$LIMIT_REACHED, { max: MAX_BOTS }));
      return;
    }
    navigate(`/bots/${created.id}`);
  };

  const onImport = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // eslint-disable-next-line no-param-reassign
    event.target.value = "";
    if (!file) return;
    const result = importBot(await file.text());
    if (!result.ok) {
      displayErrorToast(t(I18nKey.BOTS$IMPORT_ERROR));
      return;
    }
    setBuilder({ mode: "create", draft: result.draft });
  };

  return (
    <main
      data-testid="bots-gallery"
      className="flex h-full min-h-0 flex-col overflow-y-auto"
    >
      <header className="flex flex-col gap-2 px-8 pt-8 pb-4">
        <span className="ame-eyebrow">{t(I18nKey.BOTS$EYEBROW)}</span>
        <div className="flex items-center gap-2">
          <BotIcon
            size={22}
            aria-hidden
            className="text-[var(--primary-500)]"
          />
          <h1 className="text-2xl font-semibold text-[var(--text-primary)]">
            {t(I18nKey.BOTS$PAGE_TITLE)}
          </h1>
        </div>
        <p className="max-w-[72ch] text-sm text-[var(--text-secondary)]">
          {t(I18nKey.BOTS$PAGE_SUBTITLE)}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="bots-new"
            disabled={full}
            onClick={() => openTemplate(findTemplate(BLANK_TEMPLATE_ID))}
            className="ame-btn-primary ame-btn-sm flex items-center gap-1.5"
          >
            <Plus size={14} aria-hidden />
            {t(I18nKey.BOTS$NEW_BOT)}
          </button>
          <button
            type="button"
            data-testid="bots-import"
            disabled={full}
            onClick={() => fileRef.current?.click()}
            className="ame-btn-secondary ame-btn-sm flex items-center gap-1.5"
          >
            <Upload size={14} aria-hidden />
            {t(I18nKey.BOTS$IMPORT)}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            data-testid="bots-import-input"
            onChange={(e) => void onImport(e)}
            className="hidden"
          />
          {full ? (
            <span
              data-testid="bots-limit"
              className="text-xs text-[var(--text-tertiary)]"
            >
              {t(I18nKey.BOTS$LIMIT_REACHED, { max: MAX_BOTS })}
            </span>
          ) : null}
        </div>
      </header>

      <div className="px-8 py-4">
        <BotGoalBox
          key={String(creating)}
          focusOnMount={creating}
          disabled={full}
          onCreated={(id) => navigate(`/bots/${id}?wake=1`)}
        />
      </div>

      <BotInbox bots={bots} />

      <section className="flex flex-col gap-3 px-8 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            {t(I18nKey.BOTS$YOUR_BOTS)}
          </h2>
          {bots.length > 1 ? (
            <div className="flex gap-1">
              {FILTERS.map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={filter === id}
                  data-testid={`bots-filter-${id}`}
                  onClick={() => setFilter(id)}
                  className={cn(
                    "ame-btn-xs",
                    filter === id ? "ame-btn-secondary" : "ame-btn-ghost",
                  )}
                >
                  {t(FILTER_LABEL[id])}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        {bots.length > 0 && shown.length === 0 ? (
          <p className="text-sm text-[var(--text-tertiary)]">
            {t(I18nKey.BOTS$FILTER_EMPTY)}
          </p>
        ) : null}
        {bots.length === 0 ? (
          <div
            data-testid="bots-empty"
            className="rounded-2xl border border-dashed border-[var(--border-color)] p-8 text-center"
          >
            <p className="text-sm font-medium text-[var(--text-primary)]">
              {t(I18nKey.BOTS$EMPTY_TITLE)}
            </p>
            <p className="text-xs text-[var(--text-tertiary)]">
              {t(I18nKey.BOTS$EMPTY_BODY)}
            </p>
          </div>
        ) : (
          <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {shown.map((bot) => (
              <BotCard
                key={bot.id}
                bot={bot}
                presence={presenceOf(bot, live[bot.id])}
                onPin={() => setPinned(bot.id, !bot.pinned)}
                onOpen={() => navigate(`/bots/${bot.id}`)}
                onEdit={() =>
                  setBuilder({ mode: "edit", botId: bot.id, draft: bot })
                }
                onDuplicate={() => {
                  const copy = duplicateBot(bot.id);
                  if (!copy)
                    displayErrorToast(
                      t(I18nKey.BOTS$LIMIT_REACHED, { max: MAX_BOTS }),
                    );
                }}
                onDelete={() => setDeleting(bot)}
              />
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-3 px-8 pt-4 pb-10">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              {t(I18nKey.BOTS$TEMPLATES_TITLE)}
            </h2>
            <p className="text-xs text-[var(--text-tertiary)]">
              {t(I18nKey.BOTS$TEMPLATES_SUBTITLE)}
            </p>
          </div>
          <label className="flex items-center gap-2 rounded-lg border border-[var(--border-color)] bg-base-secondary px-2.5 py-1.5 text-sm">
            <Search size={13} aria-hidden />
            <input
              data-testid="bots-template-search"
              value={search}
              aria-label={t(I18nKey.BOTS$TEMPLATE_SEARCH)}
              placeholder={t(I18nKey.BOTS$TEMPLATE_SEARCH)}
              onChange={(event) => setSearch(event.target.value)}
              className="w-44 bg-transparent text-[var(--text-primary)] outline-none"
            />
          </label>
        </div>
        {templates.length === 0 ? (
          <p className="text-sm text-[var(--text-tertiary)]">
            {t(I18nKey.BOTS$TEMPLATE_SEARCH_EMPTY)}
          </p>
        ) : null}
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {templates.map((template) => (
            <TemplateCard
              key={template.id}
              template={template}
              disabled={full}
              onUse={() => openTemplate(template)}
            />
          ))}
        </ul>
      </section>

      {builder ? (
        <BotBuilder
          mode={builder.mode}
          initial={builder.draft}
          onClose={() => setBuilder(null)}
          onSubmit={submit}
        />
      ) : null}

      {deleting ? (
        <ModalBackdrop onClose={() => setDeleting(null)}>
          <div
            data-testid="bot-delete-confirm"
            className="flex w-[min(420px,92vw)] flex-col gap-4 rounded-xl border border-[var(--border-color)] bg-base-secondary p-6 text-[var(--text-primary)]"
          >
            <h2 className="text-base font-semibold [overflow-wrap:anywhere]">
              {t(I18nKey.BOTS$DELETE_CONFIRM_TITLE, { name: deleting.name })}
            </h2>
            <p className="text-sm text-[var(--text-secondary)]">
              {t(I18nKey.BOTS$DELETE_CONFIRM_BODY)}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleting(null)}
                className="ame-btn-secondary ame-btn-sm"
              >
                {t(I18nKey.BOTS$CANCEL)}
              </button>
              <button
                type="button"
                data-testid="bot-delete-confirm-button"
                onClick={() => {
                  // The bot's chat and its teammates' chats go with it, so
                  // no orphaned "Bot: <name>" conversation stays behind.
                  botConversationIds(deleting).forEach((id) =>
                    deleteConversation({ conversationId: id }),
                  );
                  removeBot(deleting.id);
                  setDeleting(null);
                }}
                className="ame-btn-danger ame-btn-sm"
              >
                {t(I18nKey.BOTS$DELETE)}
              </button>
            </div>
          </div>
        </ModalBackdrop>
      ) : null}
    </main>
  );
}
