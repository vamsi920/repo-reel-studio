import React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  LandingConstellation,
  type ConstellationHover,
  type ConstellationPhase,
} from "./landing-constellation";
import { CONSTELLATION } from "./landing-copy";

const PHASE_COLORS = ["#7fe3f7", "#ffb547", "#3ee58a", "#a5b4fc"];

/**
 * The dark stage under the hero headline: the 3D map of a codebase, with a
 * task bar, Neo's current step and the file under the pointer laid over it.
 * A soft light follows the pointer across the stage.
 */
export function LandingStage({
  scrollRef,
}: {
  scrollRef: React.RefObject<number>;
}) {
  const [phase, setPhase] = React.useState<ConstellationPhase>(0);
  const [file, setFile] = React.useState("");
  const [hover, setHover] = React.useState<ConstellationHover | null>(null);
  const stageRef = React.useRef<HTMLDivElement>(null);

  const onPhase = React.useCallback(
    (next: ConstellationPhase, current: string) => {
      setPhase(next);
      setFile(current);
    },
    [],
  );

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    el.style.setProperty("--sx", `${event.clientX - rect.left}px`);
    el.style.setProperty("--sy", `${event.clientY - rect.top}px`);
  };

  const current = CONSTELLATION.phases[phase];

  return (
    <div
      ref={stageRef}
      onPointerMove={onPointerMove}
      data-testid="landing-stage"
      className="lp-stage relative h-[460px] overflow-hidden rounded-[28px] md:h-[600px]"
    >
      <LandingConstellation
        onPhase={onPhase}
        onHover={setHover}
        scrollRef={scrollRef}
        className="absolute inset-0"
      />

      {/* Task bar */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex flex-wrap items-center justify-between gap-3 p-4 md:p-6">
        <div className="lp-stage-glass flex items-center gap-3 rounded-full px-4 py-2">
          <span className="lp-pulse h-2 w-2 rounded-full bg-[#3ee58a]" />
          <span className="text-[13px] font-semibold text-[#f4fbff]">
            {CONSTELLATION.live}
          </span>
          <span className="lp-mono text-[12px] text-[#8fb3cc]">
            {CONSTELLATION.repo}
          </span>
        </div>
        <div className="lp-stage-glass hidden max-w-[50%] truncate rounded-full px-4 py-2 text-[13px] text-[#d6e6f2] sm:block">
          {CONSTELLATION.task}
        </div>
      </div>

      {/* File under the pointer */}
      <AnimatePresence>
        {hover && (
          <motion.div
            key="hover"
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9 }}
            transition={{ duration: 0.15 }}
            className="lp-stage-glass lp-mono pointer-events-none absolute z-10 rounded-lg px-2.5 py-1 text-[12px] whitespace-nowrap text-[#f4fbff]"
            style={{
              left: hover.x,
              top: hover.y,
              translateX: "-50%",
              translateY: "calc(-100% - 14px)",
            }}
          >
            {hover.label}
          </motion.div>
        )}
      </AnimatePresence>

      {/* What Neo is doing */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 p-4 md:p-6">
        <div className="lp-stage-glass mx-auto max-w-3xl rounded-2xl p-3 md:p-4">
          <div className="grid grid-cols-4 gap-2">
            {CONSTELLATION.phases.map((item, i) => (
              <div key={item.label} className="relative">
                <div className="h-1 overflow-hidden rounded-full bg-white/10">
                  {i <= phase && (
                    <motion.div
                      layoutId={i === phase ? "lp-stage-bar" : undefined}
                      className="h-full rounded-full"
                      style={{ background: PHASE_COLORS[i] }}
                      initial={{ width: i === phase ? "0%" : "100%" }}
                      animate={{ width: "100%" }}
                      transition={{ duration: i === phase ? 0.8 : 0 }}
                    />
                  )}
                </div>
                <span
                  className="mt-2 block text-[12px] font-semibold tracking-wide uppercase transition-colors md:text-[13px]"
                  style={{
                    color:
                      i === phase ? PHASE_COLORS[i] : "rgba(214,230,242,0.45)",
                  }}
                >
                  {item.label}
                </span>
              </div>
            ))}
          </div>
          <div className="mt-3 flex flex-col gap-1 md:flex-row md:items-center md:justify-between">
            <AnimatePresence mode="wait">
              <motion.p
                key={phase}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.25 }}
                className="text-[14px] text-[#f4fbff] md:text-[15px]"
              >
                {current.line}
                <span
                  className="ml-2 font-semibold"
                  style={{ color: PHASE_COLORS[phase] }}
                >
                  {current.stat}
                </span>
              </motion.p>
            </AnimatePresence>
            <span className="lp-mono truncate text-[12px] text-[#8fb3cc]">
              {file}
            </span>
          </div>
        </div>
      </div>

      <span className="pointer-events-none absolute top-1/2 right-6 hidden -translate-y-1/2 text-[12px] tracking-wide text-[#8fb3cc]/70 [writing-mode:vertical-rl] lg:block">
        {CONSTELLATION.hoverHint}
      </span>
    </div>
  );
}
