import { useTranslation } from "react-i18next";
import { Plus } from "lucide-react";
import { I18nKey } from "#/i18n/declaration";
import { cn } from "#/utils/utils";
import { NavigationLink } from "#/components/shared/navigation-link";
import { BotAvatar } from "#/components/features/bots/bot-avatar";
import { PRESENCE_LABEL } from "#/components/features/bots/labels";
import { openDecisions, rankBots, useBotsStore } from "#/stores/bots-store";
import {
  presenceOf,
  useBotsLiveStore,
  type BotPresence,
} from "#/stores/bots-live-store";
import { SidebarNavLink } from "./sidebar-nav-link";
import {
  SIDEBAR_ROW_INTERACTIVE_CLASS,
  sidebarNavRowClassName,
} from "./sidebar-layout";
import type { SidebarSectionSpec } from "./sidebar-nav-items";

/** Enough to see the team at a glance; the rest live on the Bots page. */
const ROSTER_SIZE = 5;

export const PRESENCE_DOT: Record<BotPresence, string> = {
  needs_you: "bg-[var(--warning-500,#f59e0b)]",
  working: "bg-[var(--primary-500,#2563eb)] animate-pulse",
  failed: "bg-[var(--danger-500,#ef4444)]",
  ready: "bg-[var(--success-500,#10b981)]",
  checking: "bg-[var(--oh-border)]",
  new: "bg-[var(--oh-border)]",
};

/** The user's bots, in the sidebar, with what each is doing right now. */
export function SidebarBots({
  section,
  collapsed,
  currentPath,
}: {
  section: SidebarSectionSpec;
  collapsed: boolean;
  currentPath: string;
}) {
  const { t } = useTranslation("openhands");
  const botsById = useBotsStore((s) => s.bots);
  const live = useBotsLiveStore((s) => s.byBot);
  const bots = rankBots(Object.values(botsById));
  const waiting = bots.reduce((n, bot) => n + openDecisions(bot).length, 0);
  const shown = bots.slice(0, ROSTER_SIZE);

  if (collapsed) {
    return (
      <span className="relative">
        <SidebarNavLink
          to={section.path}
          label={section.label}
          testId={section.testId}
          collapsed
          forceActive={currentPath.startsWith(section.path)}
          icon={section.icon}
        />
        {waiting > 0 ? (
          <span
            data-testid="sidebar-bots-waiting-dot"
            className={cn(
              "pointer-events-none absolute right-1 top-1 size-2 rounded-full",
              PRESENCE_DOT.needs_you,
            )}
          />
        ) : null}
      </span>
    );
  }

  return (
    <div data-testid="sidebar-bots" className="flex flex-col">
      <div className="relative">
        <SidebarNavLink
          to={section.path}
          end
          label={section.label}
          testId={section.testId}
          icon={section.icon}
        />
        <NavigationLink
          to="/bots?new=1"
          data-testid="sidebar-bots-new"
          aria-label={t(I18nKey.BOTS$NEW_BOT)}
          className="absolute right-1 top-1/2 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-[var(--oh-muted)] hover:bg-[var(--oh-interactive-hover)] hover:text-[var(--oh-foreground)]"
        >
          <Plus size={14} aria-hidden />
        </NavigationLink>
      </div>
      {shown.map((bot) => {
        const presence = presenceOf(bot, live[bot.id]);
        const decisions = openDecisions(bot).length;
        const active = currentPath.endsWith(`/bots/${bot.id}`);
        return (
          <NavigationLink
            key={bot.id}
            to={`/bots/${bot.id}`}
            data-testid={`sidebar-bot-${bot.id}`}
            data-presence={presence}
            title={`${bot.name} · ${t(PRESENCE_LABEL[presence])}`}
            className={cn(
              sidebarNavRowClassName({ collapsed: false }),
              active
                ? SIDEBAR_ROW_INTERACTIVE_CLASS.active
                : SIDEBAR_ROW_INTERACTIVE_CLASS.idle,
            )}
          >
            <span className="relative inline-flex size-[22px] shrink-0 items-center justify-center">
              <BotAvatar
                look={bot.look}
                mood={presence === "working" ? "working" : "idle"}
                size={22}
                still
              />
              <span
                aria-hidden
                className={cn(
                  "absolute -bottom-0.5 -right-0.5 size-2 rounded-full ring-2 ring-[var(--oh-surface,#fff)]",
                  PRESENCE_DOT[presence],
                )}
              />
            </span>
            <span className="min-w-0 flex-1 truncate">{bot.name}</span>
            {decisions > 0 ? (
              <span
                data-testid={`sidebar-bot-waiting-${bot.id}`}
                className="shrink-0 rounded-full bg-[var(--warning-500,#f59e0b)] px-1.5 text-[10px] font-semibold leading-4 text-[var(--cool-grey-950)] tabular-nums"
              >
                {decisions}
              </span>
            ) : null}
          </NavigationLink>
        );
      })}
      {bots.length > ROSTER_SIZE ? (
        <NavigationLink
          to="/bots"
          data-testid="sidebar-bots-all"
          className={cn(
            sidebarNavRowClassName({ collapsed: false }),
            "text-xs text-[var(--oh-muted)]",
          )}
        >
          {t(I18nKey.BOTS$SEE_ALL, { count: bots.length })}
        </NavigationLink>
      ) : null}
    </div>
  );
}
