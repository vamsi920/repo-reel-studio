import React from "react";
import { Link } from "react-router";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowRight, Sparkles } from "lucide-react";
import { BotAvatar } from "#/components/features/bots/bot-avatar";
import { BLANK_TEMPLATE_ID, BOT_TEMPLATES } from "#/lib/bots/templates";
import type { BotMood } from "#/lib/bots/model";
import {
  ANNOUNCE,
  BOTS_APP_PATH,
  BOTS_HERO,
  BOTS_PAGE_PATH,
  CREW_LINES,
} from "./bots-page-copy";

const EASE = [0.22, 1, 0.36, 1] as const;

export const CREW_TEMPLATES = BOT_TEMPLATES.filter(
  (tpl) => tpl.id !== BLANK_TEMPLATE_ID,
);

/** Moods a speaking bot cycles through, so the stage never looks frozen. */
const SPEAKING_MOODS: BotMood[] = ["happy", "working", "celebrating"];
const RESTING_MOODS: BotMood[] = ["idle", "thinking", "idle", "working"];

/** Index that advances every `ms`, paused when motion is reduced. */
export function useTicker(length: number, ms: number): number {
  const reduce = useReducedMotion();
  const [index, setIndex] = React.useState(0);
  React.useEffect(() => {
    if (reduce || length < 2) return undefined;
    const id = window.setInterval(
      () => setIndex((prev) => (prev + 1) % length),
      ms,
    );
    return () => window.clearInterval(id);
  }, [length, ms, reduce]);
  return index;
}

/**
 * The announcement card the home page puts above its headline, like a
 * product launch banner: a few real bots and a link to the bots page.
 */
export function BotsAnnouncement({ className = "" }: { className?: string }) {
  return (
    <Link
      to={BOTS_PAGE_PATH}
      data-testid="landing-bots-announce"
      className={`group inline-flex items-center gap-2 rounded-full border border-[var(--lp-line-strong)] bg-[rgba(255,255,255,0.80)] py-1.5 pr-4 pl-1.5 shadow-[var(--lp-shadow)] backdrop-blur transition-transform hover:-translate-y-0.5 ${className}`}
    >
      <span className="flex -space-x-2">
        {CREW_TEMPLATES.slice(0, 4).map((tpl) => (
          <span
            key={tpl.id}
            className="rounded-full bg-[#fff] ring-2 ring-[#fff]"
          >
            <BotAvatar look={tpl.look} mood="happy" size={28} still />
          </span>
        ))}
      </span>
      <span className="rounded-full bg-[var(--lp-ink)] px-2 py-0.5 text-[11px] font-semibold tracking-wide text-[#fff] uppercase">
        {ANNOUNCE.badge}
      </span>
      <span className="text-sm font-medium whitespace-nowrap text-[var(--lp-ink)]">
        {ANNOUNCE.title}
      </span>
      <ArrowRight
        size={14}
        className="text-[var(--lp-ink-2)] transition-transform group-hover:translate-x-0.5"
      />
    </Link>
  );
}

/**
 * The crew on stage: every starter bot, one of them speaking at a time.
 * Used by the bots page hero and the home page.
 */
export function BotsCrewStage({
  size = 112,
  dark = false,
}: {
  size?: number;
  dark?: boolean;
}) {
  const speaker = useTicker(CREW_TEMPLATES.length, 2600);
  const beat = useTicker(4, 1300);
  return (
    <ul
      data-testid="bots-crew-stage"
      className="grid grid-cols-4 items-end justify-items-center gap-x-1 gap-y-16 [&_svg]:max-w-full md:grid-cols-8 md:gap-x-2"
    >
      {CREW_TEMPLATES.map((tpl, i) => {
        const speaking = i === speaker;
        const mood = speaking
          ? SPEAKING_MOODS[beat % SPEAKING_MOODS.length]
          : RESTING_MOODS[(i + beat) % RESTING_MOODS.length];
        const lift = i % 2 === 0 ? 0 : -18;
        return (
          <motion.li
            key={tpl.id}
            initial={{ opacity: 0, y: 40, scale: 0.8 }}
            animate={{ opacity: 1, y: lift, scale: 1 }}
            transition={{ duration: 0.8, delay: 0.25 + i * 0.07, ease: EASE }}
            className="relative flex flex-col items-center"
          >
            <AnimatePresence>
              {speaking && (
                <motion.span
                  key={tpl.id}
                  initial={{ opacity: 0, y: 8, scale: 0.9 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.35 }}
                  className={`absolute bottom-full z-10 mb-1 w-max max-w-[104px] rounded-2xl px-2.5 py-1.5 text-left text-[11.5px] md:max-w-[200px] md:px-3 md:py-2 md:text-[12.5px] leading-snug shadow-lg ${
                    dark
                      ? "bg-[#fff] text-[#0a1b2b]"
                      : "border border-[var(--lp-line)] bg-[#fff] text-[var(--lp-ink)]"
                  }`}
                >
                  {CREW_LINES[i]}
                </motion.span>
              )}
            </AnimatePresence>
            <motion.div
              animate={{ scale: speaking ? 1.12 : 1 }}
              transition={{ type: "spring", stiffness: 220, damping: 16 }}
            >
              <BotAvatar
                look={tpl.look}
                mood={mood}
                speaking={speaking}
                size={size}
                label={tpl.name}
              />
            </motion.div>
            <span
              className={`mt-1 text-sm font-semibold tracking-[-0.01em] ${
                dark ? "text-[rgba(255,255,255,0.9)]" : "text-[var(--lp-ink)]"
              }`}
            >
              {tpl.name}
            </span>
          </motion.li>
        );
      })}
    </ul>
  );
}

/** Light launch hero for /meet-bots: white paper, soft colour washes. */
export function BotsPageHero() {
  return (
    <section
      data-testid="bots-page-hero"
      className="relative overflow-hidden bg-[linear-gradient(180deg,#ffffff,#f4f7fb)] px-4 pt-20 pb-14 text-[var(--lp-ink)] lg:pt-[min(7rem,11.5svh)] lg:pb-[min(3.5rem,2svh)]"
    >
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div
          className="lp-blob"
          style={{
            width: 620,
            height: 620,
            top: -220,
            left: "-6%",
            background: "#c7d2fe",
            opacity: 0.55,
          }}
        />
        <div
          className="lp-blob"
          style={{
            width: 560,
            height: 560,
            top: -160,
            right: "-4%",
            background: "#bae6fd",
            opacity: 0.6,
            animationDelay: "-7s",
          }}
        />
        <div
          className="lp-blob"
          style={{
            width: 480,
            height: 480,
            bottom: -260,
            left: "35%",
            background: "#fbcfe8",
            opacity: 0.4,
            animationDelay: "-12s",
          }}
        />
        <div className="lp-grid-bg absolute inset-0 opacity-50" />
      </div>

      <div className="relative mx-auto flex max-w-5xl flex-col items-center text-center">
        <motion.span
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, ease: EASE }}
          className="inline-flex items-center gap-2 rounded-full border border-[var(--lp-line-strong)] bg-[#fff] px-4 py-1.5 text-[13px] tracking-wide text-[var(--lp-ink-2)] shadow-[var(--lp-shadow)]"
        >
          <Sparkles size={14} className="text-[#f59e0b]" />
          {BOTS_HERO.eyebrow}
        </motion.span>
        <motion.h1
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.9, delay: 0.1, ease: EASE }}
          className="mt-4 bg-[linear-gradient(110deg,#0a1b2b_25%,#0b81b7_60%,#5b6cf0_90%)] bg-clip-text pb-2 text-[clamp(3.4rem,min(11vw,15svh),8.5rem)] leading-[0.95] font-semibold tracking-[-0.05em] text-transparent"
        >
          {BOTS_HERO.title}
        </motion.h1>
        <motion.p
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, delay: 0.35, ease: EASE }}
          className="mt-3 max-w-3xl text-[16px] leading-relaxed text-[var(--lp-ink-2)] md:text-lg"
        >
          {BOTS_HERO.subtitle}
        </motion.p>
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, delay: 0.5, ease: EASE }}
          className="mt-6 flex flex-col items-center gap-3"
        >
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link
              to={BOTS_APP_PATH}
              data-testid="bots-page-hero-cta"
              className="lp-btn bg-[var(--lp-ink)] px-5 py-3 text-[15px] sm:px-7 sm:text-[16px] text-[#fff] shadow-[0_12px_40px_-10px_rgba(10,27,43,0.45)] hover:bg-[var(--lp-primary-deep)]"
            >
              {BOTS_HERO.cta}
              <ArrowRight size={16} />
            </Link>
            <a
              href="#crew"
              className="lp-btn border border-[var(--lp-line-strong)] bg-[#fff] px-5 py-3 text-[15px] sm:px-7 sm:text-[16px] text-[var(--lp-ink)] hover:border-[var(--lp-ink-3)]"
            >
              {BOTS_HERO.secondary}
            </a>
          </div>
          <span className="hidden text-sm text-[var(--lp-ink-3)] sm:inline">
            {BOTS_HERO.sub}
          </span>
        </motion.div>
      </div>

      <div className="relative mx-auto mt-28 max-w-6xl md:mt-16 lg:mt-[min(5rem,9svh)]">
        <BotsCrewStage size={104} />
        <div
          aria-hidden
          className="mx-auto mt-2 h-6 max-w-4xl rounded-[50%] bg-[radial-gradient(closest-side,rgba(11,129,183,0.18),transparent)] blur-xl"
        />
      </div>
    </section>
  );
}
