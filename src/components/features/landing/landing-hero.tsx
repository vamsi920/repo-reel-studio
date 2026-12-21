import React from "react";
import {
  AnimatePresence,
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
} from "framer-motion";
import { Link } from "react-router";
import { ArrowRight } from "lucide-react";
import { LandingConsoleLink } from "./landing-console-link";
import { HERO, HERO_SCENE } from "./landing-copy";
import { LandingCubes, SCENE_PHASES, type ScenePhase } from "./landing-cubes";
import { BotsAnnouncement } from "./bots-page-hero";
import { BOTS_PAGE_PATH } from "./bots-page-copy";

const EASE = [0.22, 1, 0.36, 1] as const;

function Words({ text, delay }: { text: string; delay: number }) {
  return (
    <>
      {text.split(" ").map((word, i) => (
        <React.Fragment key={`${word}-${i}`}>
          {i > 0 && " "}
          <span className="inline-block overflow-hidden pb-[0.08em]">
            <motion.span
              className="inline-block"
              initial={{ y: "110%" }}
              animate={{ y: 0 }}
              transition={{
                duration: 0.9,
                delay: delay + i * 0.06,
                ease: EASE,
              }}
            >
              {word}
            </motion.span>
          </span>
        </React.Fragment>
      ))}
    </>
  );
}

/** Pulls its child a little toward the pointer, then springs back. */
function Magnetic({ children }: { children: React.ReactNode }) {
  const reduce = useReducedMotion();
  const x = useSpring(useMotionValue(0), { stiffness: 220, damping: 16 });
  const y = useSpring(useMotionValue(0), { stiffness: 220, damping: 16 });
  return (
    <motion.span
      className="inline-flex"
      style={{ x, y }}
      onPointerMove={(event) => {
        if (reduce || event.pointerType !== "mouse") return;
        const rect = event.currentTarget.getBoundingClientRect();
        x.set((event.clientX - rect.left - rect.width / 2) * 0.3);
        y.set((event.clientY - rect.top - rect.height / 2) * 0.3);
      }}
      onPointerLeave={() => {
        x.set(0);
        y.set(0);
      }}
    >
      {children}
    </motion.span>
  );
}

const PHASE_COLORS = ["#0b81b7", "#5b6cf0", "#12a150", "#22c3e6"];

/**
 * Two columns: the headline on the left, and on the right thousands of
 * cubes rebuilding what Neo does (learn, build, prove, ship), with a card
 * that says what the current shape means.
 */
export function LandingHero() {
  const [phase, setPhase] = React.useState<ScenePhase>("learn");
  const index = SCENE_PHASES.indexOf(phase);
  const current = HERO_SCENE.phases[index];

  return (
    <section className="relative overflow-hidden px-4 pt-32 pb-16 md:pt-40 md:pb-24">
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
        <div className="lp-grid-bg absolute inset-0" />
        <div
          className="lp-blob"
          style={{
            width: 560,
            height: 560,
            top: -160,
            right: "2%",
            background: "#9fe3f5",
          }}
        />
        <div
          className="lp-blob"
          style={{
            width: 480,
            height: 480,
            top: 260,
            right: "24%",
            background: "#c7cdfd",
            animationDelay: "-6s",
          }}
        />
        <div
          className="lp-blob"
          style={{
            width: 420,
            height: 420,
            top: -80,
            left: "-6%",
            background: "#b8e6f2",
            animationDelay: "-12s",
          }}
        />
      </div>

      <div className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-10 lg:grid-cols-[1.05fr_1fr] lg:gap-6 [&>*]:min-w-0">
        <div className="flex flex-col items-center text-center lg:items-start lg:text-left">
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, ease: EASE }}
            className="flex flex-col items-center gap-4 lg:items-start"
          >
            <BotsAnnouncement />
            <span className="lp-eyebrow">{HERO.eyebrow}</span>
          </motion.div>

          <h1 className="mt-6 text-[clamp(2.75rem,6.2vw,5.6rem)] leading-[0.98] font-semibold tracking-[-0.045em]">
            <span className="block">
              <Words text={HERO.titleLead} delay={0.1} />
            </span>
            <span className="lp-gradient-text block pb-2">
              <Words text={HERO.titleTail} delay={0.35} />
            </span>
          </h1>

          <motion.p
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8, delay: 0.7, ease: EASE }}
            className="mt-6 max-w-xl text-lg leading-relaxed text-[var(--lp-ink-2)]"
          >
            {HERO.subtitle}
          </motion.p>

          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8, delay: 0.85, ease: EASE }}
            className="mt-8 flex flex-col items-center gap-4 lg:items-start"
          >
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Magnetic>
                <LandingConsoleLink
                  label={HERO.cta}
                  className="lp-btn lp-btn-primary px-7 py-3.5 text-[16px]"
                />
              </Magnetic>
              <Magnetic>
                <Link
                  to={BOTS_PAGE_PATH}
                  data-testid="landing-hero-bots"
                  className="lp-btn lp-btn-ghost px-7 py-3.5 text-[16px]"
                >
                  {HERO.secondaryCta}
                  <ArrowRight size={16} />
                </Link>
              </Magnetic>
            </div>
            <span className="text-sm text-[var(--lp-ink-3)]">
              {HERO.ctaSub}
            </span>
          </motion.div>
        </div>

        <motion.div
          initial={{ opacity: 0, scale: 0.94 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 1.2, delay: 0.3, ease: EASE }}
          className="relative"
        >
          <LandingCubes
            onPhase={setPhase}
            className="h-[340px] w-full md:h-[460px] lg:h-[600px]"
          />

          <div className="lp-hero-card pointer-events-none relative z-10 mx-auto -mt-6 max-w-md rounded-2xl p-4 lg:absolute lg:inset-x-6 lg:bottom-0 lg:mt-0">
            <div className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-2 text-[13px] font-semibold">
                <span className="lp-pulse h-2 w-2 rounded-full bg-[var(--lp-green)]" />
                {HERO_SCENE.live}
                <span className="lp-mono font-normal text-[var(--lp-ink-3)]">
                  {HERO_SCENE.repo}
                </span>
              </span>
              <span className="truncate text-[12px] text-[var(--lp-ink-3)]">
                {HERO_SCENE.task}
              </span>
            </div>
            <div className="mt-3 grid grid-cols-4 gap-2">
              {HERO_SCENE.phases.map((item, i) => (
                <div key={item.label}>
                  <div className="h-1 overflow-hidden rounded-full bg-[var(--lp-line)]">
                    <motion.div
                      className="h-full rounded-full"
                      style={{ background: PHASE_COLORS[i] }}
                      initial={false}
                      animate={{ width: i <= index ? "100%" : "0%" }}
                      transition={{ duration: i === index ? 0.9 : 0.3 }}
                    />
                  </div>
                  <span
                    className="mt-1.5 block text-[11px] font-semibold tracking-wide uppercase"
                    style={{
                      color: i === index ? PHASE_COLORS[i] : "var(--lp-ink-3)",
                    }}
                  >
                    {item.label}
                  </span>
                </div>
              ))}
            </div>
            <AnimatePresence mode="wait">
              <motion.p
                key={phase}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.25 }}
                className="mt-3 text-[14px] leading-snug text-[var(--lp-ink-2)]"
              >
                {current.line}{" "}
                <span
                  className="font-semibold"
                  style={{ color: PHASE_COLORS[index] }}
                >
                  {current.stat}
                </span>
              </motion.p>
            </AnimatePresence>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
