import { Link } from "react-router";
import { ArrowRight } from "lucide-react";
import { BotsCrewStage } from "./bots-page-hero";
import { BOTS_APP_PATH, BOTS_PAGE_PATH } from "./bots-page-copy";
import { BOTS } from "./landing-copy";

/**
 * Neo Bots, right under the home page hero: the real starter crew (same
 * data and avatar rig the product uses) taking turns to speak, what a bot
 * is, and the way in. The full story is on /meet-bots.
 */
export function LandingBots() {
  return (
    <section
      id="bots"
      data-testid="landing-bots"
      className="relative overflow-hidden bg-[#fff] py-24 md:py-32"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-[radial-gradient(60%_100%_at_50%_0%,rgba(124,92,255,0.12),transparent)]"
      />
      <div className="relative mx-auto w-full max-w-6xl px-4 md:px-6">
        <div className="mx-auto max-w-3xl text-center">
          <span className="lp-eyebrow">{BOTS.eyebrow}</span>
          <h2 className="mt-4 text-[clamp(2rem,4.8vw,3.8rem)] leading-[1.04] font-semibold tracking-[-0.035em]">
            {BOTS.title}
          </h2>
          <p className="mx-auto mt-4 max-w-2xl text-lg text-[var(--lp-ink-2)]">
            {BOTS.subtitle}
          </p>
        </div>

        <div className="mt-24">
          <BotsCrewStage size={100} />
        </div>

        <div className="mt-16 grid gap-x-10 gap-y-8 md:grid-cols-2">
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

        <div className="mt-12 flex flex-wrap items-center justify-center gap-3">
          <Link
            to={BOTS_APP_PATH}
            data-testid="landing-bots-cta"
            className="lp-btn lp-btn-primary px-7 py-3.5 text-[16px]"
          >
            {BOTS.cta}
            <ArrowRight size={16} />
          </Link>
          <Link
            to={BOTS_PAGE_PATH}
            data-testid="landing-bots-more"
            className="lp-btn lp-btn-ghost px-7 py-3.5 text-[16px]"
          >
            {BOTS.more}
          </Link>
        </div>
        <p className="mt-4 text-center text-sm text-[var(--lp-ink-3)]">
          {BOTS.ctaSub}
        </p>
      </div>
    </section>
  );
}
