import React from "react";
import { useTranslation } from "react-i18next";
import {
  Bot as BotIcon,
  Copy,
  Download,
  Footprints,
  Plus,
  Settings2,
  Trash2,
  Upload,
} from "lucide-react";
import { I18nKey } from "#/i18n/declaration";
import { useNavigation } from "#/context/navigation-context";
import { ModalBackdrop } from "#/components/shared/modals/modal-backdrop";
import { displayErrorToast } from "#/utils/custom-toast-handlers";
import { useDeleteConversation } from "#/hooks/mutation/use-delete-conversation";
import {
  botConversationIds,
  openDecisions,
  useBotsStore,
  type BotRecord,
} from "#/stores/bots-store";
import {
  MAX_BOTS,
  exportBot,
  importBot,
  levelOf,
  type BotDraft,
} from "#/lib/bots/model";
import {
  BLANK_TEMPLATE_ID,
  BOT_TEMPLATES,
  draftFromTemplate,
  findTemplate,
  type BotTemplate,
} from "#/lib/bots/templates";
import { BotAvatar } from "./bot-avatar";
import { BotBuilder } from "./bot-builder";
import { MODULE_LABEL, RANK_LABEL, relativeTime } from "./labels";
import "./bots.css";

const EXPORT_MIME = "application/json";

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
  onOpen,
  onEdit,
  onDuplicate,
  onDelete,
}: {
  bot: BotRecord;
  onOpen: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const { t, i18n } = useTranslation("openhands");
  const level = levelOf(bot.stats);
  const waiting = openDecisions(bot).length;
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
            <span className="ame-badge ame-badge-primary">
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
          {" · "}
          {bot.stats.lastActiveAt
            ? t(I18nKey.BOTS$LAST_ACTIVE, {
                when: relativeTime(bot.stats.lastActiveAt, i18n.language),
              })
            : t(I18nKey.BOTS$NEVER_ACTIVE)}
        </span>
        <div className="flex shrink-0 gap-1">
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
export function BotGallery() {
  const { t } = useTranslation("openhands");
  const { navigate } = useNavigation();
  const botsById = useBotsStore((s) => s.bots);
  const createBot = useBotsStore((s) => s.createBot);
  const updateBot = useBotsStore((s) => s.updateBot);
  const duplicateBot = useBotsStore((s) => s.duplicateBot);
  const removeBot = useBotsStore((s) => s.removeBot);
  const { mutate: deleteConversation } = useDeleteConversation();
  const bots = React.useMemo(
    () =>
      Object.values(botsById).sort((a, b) =>
        b.updatedAt.localeCompare(a.updatedAt),
      ),
    [botsById],
  );
  const [builder, setBuilder] = React.useState<BuilderState | null>(null);
  const [deleting, setDeleting] = React.useState<BotRecord | null>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const full = bots.length >= MAX_BOTS;
  const starters = BOT_TEMPLATES.filter((tpl) => tpl.id !== BLANK_TEMPLATE_ID);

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

      <section className="flex flex-col gap-3 px-8 py-4">
        <h2 className="text-sm font-semibold text-[var(--text-primary)]">
          {t(I18nKey.BOTS$YOUR_BOTS)}
        </h2>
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
            {bots.map((bot) => (
              <BotCard
                key={bot.id}
                bot={bot}
                onOpen={() => navigate(`/bots/${bot.id}`)}
                onEdit={() =>
                  setBuilder({ mode: "edit", botId: bot.id, draft: bot })
                }
                onDuplicate={() => {
                  const copy = duplicateBot(
                    bot.id,
                    t(I18nKey.BOTS$COPY_NAME, { name: bot.name }),
                  );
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
        <div>
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            {t(I18nKey.BOTS$TEMPLATES_TITLE)}
          </h2>
          <p className="text-xs text-[var(--text-tertiary)]">
            {t(I18nKey.BOTS$TEMPLATES_SUBTITLE)}
          </p>
        </div>
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {starters.map((template) => (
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
            <h2 className="text-base font-semibold">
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
