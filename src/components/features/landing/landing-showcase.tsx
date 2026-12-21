import React from "react";
import {
  motion,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
} from "framer-motion";
import { LandingProductWindow } from "./landing-product-window";
import { SHOWCASE } from "./landing-copy";

/**
 * The real product under the 3D hero: the Neo window starts tilted back and
 * lays flat (and grows) as it scrolls into view.
 */
export function LandingShowcase() {
  const reduce = useReducedMotion();
  const windowRef = React.useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({
    target: windowRef,
    offset: ["start end", "center center"],
  });
  const smooth = useSpring(scrollYProgress, { stiffness: 90, damping: 24 });
  const rotateX = useTransform(smooth, [0, 1], [reduce ? 0 : 28, 0]);
  const scale = useTransform(smooth, [0, 1], [reduce ? 1 : 0.86, 1]);
  const y = useTransform(smooth, [0, 1], [reduce ? 0 : 60, 0]);

  return (
    <section className="px-4 py-20 md:py-28">
      <div className="mx-auto max-w-3xl text-center">
        <span className="lp-eyebrow">{SHOWCASE.eyebrow}</span>
        <h2 className="mt-4 text-[clamp(2rem,4.5vw,3.25rem)] leading-[1.05] font-semibold tracking-[-0.035em]">
          {SHOWCASE.title}
        </h2>
        <p className="mt-5 text-lg leading-relaxed text-[var(--lp-ink-2)]">
          {SHOWCASE.subtitle}
        </p>
      </div>
      <div
        ref={windowRef}
        className="mx-auto mt-14 max-w-6xl [perspective:1400px]"
      >
        <motion.div style={{ rotateX, scale, y, transformOrigin: "50% 0%" }}>
          <LandingProductWindow />
        </motion.div>
      </div>
    </section>
  );
}
