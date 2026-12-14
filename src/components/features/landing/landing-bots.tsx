import React from "react";
import { Link } from "react-router";
import { motion } from "framer-motion";
import { ArrowRight } from "lucide-react";
import { BotAvatar } from "#/components/features/bots/bot-avatar";
import { BLANK_TEMPLATE_ID, BOT_TEMPLATES } from "#/lib/bots/templates";
import type { BotMood } from "#/lib/bots/model";
import { BOTS } from "./landing-copy";

/** Moods cycled across the lineup so the crew looks alive, not cloned. */
const LINEUP_MOODS: BotMood[] = [
  "happy",
  "working",
  "thinking",
  "celebrating",
  "idle",
  "happy",
  "working",
  "idle",
];

/**
 * Neo Bots on the landing page: the real starter bots (same data and the
 * same avatar rig the product uses), what a bot is, and the way in.
 */
export function LandingBots() {
  const lineup = BOT_TEMPLATES.filter((tpl) => tpl.id !== BLANK_TEMPLATE_ID);
  return (
    <section
      id="bots"
      data-testid="landing-bots"
      className="relative overflow-hidden bg-[#fff] py-24 md:py-32"
    >
      <div className="mx-auto w-full max-w-6xl px-4 md:px-6">
        <span className="lp-eyebrow">{BOTS.eyebrow}</span>
        <h2 className="mt-4 max-w-3xl text-[clamp(2rem,4.5vw,3.6rem)] leading-[1.04] font-semibold tracking-[-0.035em]">
          {BOTS.title}
        </h2>
        <p className="mt-4 max-w-2xl text-lg text-[var(--lp-ink-2)]">
          {BOTS.subtitle}
        </p>

        <ul className="mt-12 grid grid-cols-2 gap-4 md:grid-cols-4">
          {lineup.map((bot, i) => (
            <motion.li
              key={bot.id}
              initial={{ opacity: 0, y: 24 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: "-60px" }}
              transition={{ duration: 0.5, delay: i * 0.05 }}
              className="flex flex-col items-center gap-2 rounded-[24px] border border-[var(--lp-line)] p-5 text-center"
              style={{
                background: `linear-gradient(165deg, ${bot.look.primary}1f 0%, ${bot.look.secondary}14 45%, #ffffff 80%)`,
              }}
            >
              <BotAvatar
                look={bot.look}
                mood={LINEUP_MOODS[i % LINEUP_MOODS.length]}
                size={104}
                label={bot.name}
              />
              <div className="text-lg font-semibold tracking-[-0.02em]">
                {bot.name}
              </div>
              <div className="text-[13px] leading-snug text-[var(--lp-ink-2)]">
                {bot.tagline}
              </div>
            </motion.li>
          ))}
        </ul>

        <div className="mt-14 grid gap-x-10 gap-y-8 md:grid-cols-2">
          {BOTS.points.map((point, i) => (
            <div key={point.title} className="flex gap-4">
              <span className="lp-mono pt-1 text-xs text-[var(--lp-ink-3)]">
                {`0${i + 1}`}
              </span>
              <div>
                <h3 className="text-xl font-semibold tracking-[-0.02em]">
                  {point.title}
                </h3>
                <p className="mt-2 text-[15px] leading-relaxed text-[var(--lp-ink-2)]">
                  {point.body}
                </p>
              </div>
            </div>
          ))}
        </div>

        <div className="mt-12 flex flex-wrap items-center gap-4">
          <Link
            to="/bots"
            data-testid="landing-bots-cta"
            className="lp-btn lp-btn-primary px-7 py-3.5 text-[16px]"
          >
            {BOTS.cta}
            <ArrowRight size={16} />
          </Link>
          <span className="text-sm text-[var(--lp-ink-3)]">{BOTS.ctaSub}</span>
        </div>
      </div>
    </section>
  );
}
