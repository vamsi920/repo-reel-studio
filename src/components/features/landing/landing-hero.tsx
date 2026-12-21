import React from "react";
import {
  motion,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
} from "framer-motion";
import { Link } from "react-router";
import { ArrowRight } from "lucide-react";
import { LandingConsoleLink } from "./landing-console-link";
import { HERO } from "./landing-copy";
import { LandingStage } from "./landing-stage";
import { BotsAnnouncement } from "./bots-page-hero";
import { BOTS_PAGE_PATH } from "./bots-page-copy";

const EASE = [0.22, 1, 0.36, 1] as const;

function Words({ text, delay }: { text: string; delay: number }) {
  return (
    <>
      {text.split(" ").map((word, i) => (
        <span key={`${word}-${i}`} className="inline-block overflow-hidden">
          <motion.span
            className="inline-block"
            initial={{ y: "110%" }}
            animate={{ y: 0 }}
            transition={{ duration: 0.9, delay: delay + i * 0.06, ease: EASE }}
          >
            {word}
            {" "}
          </motion.span>
        </span>
      ))}
    </>
  );
}

/**
 * Headline that rises in word by word, then a product window that starts
 * tilted back in 3D and lays flat (and grows) as you scroll into it.
 */
export function LandingHero() {
  const reduce = useReducedMotion();
  const heroRef = React.useRef<HTMLElement>(null);
  const stageProgress = React.useRef(0);

  const { scrollYProgress: heroProgress } = useScroll({
    target: heroRef,
    offset: ["start start", "end start"],
  });
  React.useEffect(
    () =>
      heroProgress.on("change", (value) => {
        stageProgress.current = value;
      }),
    [heroProgress],
  );
  const smooth = useSpring(heroProgress, { stiffness: 90, damping: 24 });

  const textY = useTransform(smooth, [0, 0.5], [0, reduce ? 0 : -80]);
  const textOpacity = useTransform(heroProgress, [0, 0.4], [1, 0]);
  const stageScale = useTransform(smooth, [0, 0.6], [1, reduce ? 1 : 1.04]);

  return (
    <section
      ref={heroRef}
      className="relative overflow-hidden px-4 pt-36 pb-16 md:pt-44 md:pb-24"
    >
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
        <div className="lp-grid-bg absolute inset-0" />
        <div
          className="lp-blob"
          style={{
            width: 560,
            height: 560,
            top: -180,
            left: "8%",
            background: "#9fe3f5",
          }}
        />
        <div
          className="lp-blob"
          style={{
            width: 520,
            height: 520,
            top: -120,
            right: "4%",
            background: "#c7cdfd",
            animationDelay: "-6s",
          }}
        />
        <div
          className="lp-blob"
          style={{
            width: 420,
            height: 420,
            top: 380,
            left: "38%",
            background: "#b8e6f2",
            animationDelay: "-12s",
          }}
        />
      </div>

      <motion.div
        style={{ y: textY, opacity: textOpacity }}
        className="mx-auto flex max-w-5xl flex-col items-center text-center"
      >
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, ease: EASE }}
          className="flex flex-col items-center gap-4"
        >
          <BotsAnnouncement />
          <span className="lp-eyebrow">{HERO.eyebrow}</span>
        </motion.div>

        <h1 className="mt-7 text-[clamp(2.75rem,8vw,6.5rem)] leading-[0.98] font-semibold tracking-[-0.045em]">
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
          className="mt-7 max-w-2xl text-lg leading-relaxed text-[var(--lp-ink-2)] md:text-xl"
        >
          {HERO.subtitle}
        </motion.p>

        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, delay: 0.85, ease: EASE }}
          className="mt-9 flex flex-col items-center gap-4"
        >
          <div className="flex flex-wrap items-center justify-center gap-3">
            <LandingConsoleLink
              label={HERO.cta}
              className="lp-btn lp-btn-primary px-7 py-3.5 text-[16px]"
            />
            <Link
              to={BOTS_PAGE_PATH}
              data-testid="landing-hero-bots"
              className="lp-btn lp-btn-ghost px-7 py-3.5 text-[16px]"
            >
              {HERO.secondaryCta}
              <ArrowRight size={16} />
            </Link>
          </div>
          <span className="text-sm text-[var(--lp-ink-3)]">{HERO.ctaSub}</span>
        </motion.div>
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: reduce ? 0 : 40 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 1.1, delay: 0.6, ease: EASE }}
        style={{ scale: stageScale }}
        className="mx-auto mt-12 max-w-6xl md:mt-14"
      >
        <LandingStage scrollRef={stageProgress} />
      </motion.div>
    </section>
  );
}
