// "Chaos to calm": a week's worth of tasks slams onto the screen on the beat,
// the crew drops in, and a board sorts itself while the bots work. Funk track.
import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { BotAvatar } from "../bots/bot-avatar";
import { makeFilm } from "./score";
import {
  ApproveCard,
  BLUE,
  Check,
  Confetti,
  CREW,
  EndCard,
  INK,
  MUTED,
  SHADOW,
  Shot,
  Words,
  clamp,
  ease,
  hitAt,
  springAt,
  useBeatPulse,
  useSceneHits,
} from "./ui";

const TASKS = [
  "Fix flaky checkout test",
  "Review 6 pull requests",
  "Ship release v2.4",
  "Rotate the API keys",
  "Payments 500s at 2 AM",
  "Write release notes",
  "Bump 14 dependencies",
  "Triage 23 new issues",
  "Seed the test database",
  "Redo onboarding screens",
  "Answer the security review",
  "Migrate the orders table",
  "Fix login on Safari",
  "Write the incident report",
  "Clean up feature flags",
  "Add tests for refunds",
  "Speed up search",
  "Plan next sprint",
];
const rnd = (i: number, k: number) => {
  const x = Math.sin(i * 91.7 + k * 47.3) * 43758.5;
  return x - Math.floor(x);
};
const POS = TASKS.map((_, i) => ({
  x: 80 + (i % 6) * 300 + rnd(i, 1) * 90,
  y: 120 + Math.floor(i / 6) * 290 + rnd(i, 2) * 120,
  r: (rnd(i, 3) - 0.5) * 22,
}));

function Sticky({ text, s, x, y, r }: { text: string; s: number; x: number; y: number; r: number }) {
  return (
    <div
      style={{
        position: "absolute",
        left: x,
        top: y,
        width: 330,
        padding: "22px 26px",
        background: "#fff",
        borderRadius: 24,
        boxShadow: SHADOW,
        border: "1px solid rgba(15,23,42,0.06)",
        fontSize: 30,
        fontWeight: 700,
        lineHeight: 1.2,
        transform: `rotate(${r}deg) scale(${1.5 - 0.5 * s})`,
        opacity: Math.min(1, s * 3),
      }}
    >
      <div style={{ width: 18, height: 18, borderRadius: 99, border: "3px solid #cbd2db", marginBottom: 10 }} />
      {text}
    </div>
  );
}

function Pile({ all = false }: { all?: boolean }) {
  const frame = useCurrentFrame();
  const hits = useSceneHits();
  return (
    <>
      {TASKS.map((t, i) => {
        const at = all ? -60 : hitAt(hits, i, 6, 6 + i * 7);
        if (frame < at) return null;
        return <Sticky key={t} text={t} s={springAt(frame, at, 12, 260)} {...POS[i]} />;
      })}
    </>
  );
}

function ChaosIntro() {
  const frame = useCurrentFrame();
  const hits = useSceneHits();
  const shown = TASKS.filter((_, i) => frame >= hitAt(hits, i, 6, 6 + i * 7)).length;
  const shake = Math.min(1, shown / TASKS.length) * useBeatPulse(4) * 10;
  return (
    <Shot dur={170} zoom={[1, 1.06]} fadeIn={0}>
      <AbsoluteFill style={{ transform: `translate(${Math.sin(frame * 1.7) * shake}px, ${Math.cos(frame * 2.3) * shake}px)` }}>
        <Pile />
      </AbsoluteFill>
      <div style={{ position: "absolute", left: 60, top: 40, background: INK, color: "#fff", borderRadius: 999, padding: "14px 32px", fontSize: 34, fontWeight: 800 }}>
        This week · {shown} things
      </div>
    </Shot>
  );
}

function TooMuch() {
  return (
    <Shot dur={70} zoom={[1.06, 1.1]} fadeIn={0}>
      <AbsoluteFill style={{ filter: "blur(10px)", opacity: 0.55 }}>
        <Pile all />
      </AbsoluteFill>
      <Words lines={[{ tokens: ["Too", "much?"], size: 220, weight: 800 }]} at={0} stagger={6} />
    </Shot>
  );
}

function MeetCrew() {
  const frame = useCurrentFrame();
  const hits = useSceneHits();
  return (
    <Shot dur={150} zoom={[1, 1.04]}>
      <div style={{ position: "absolute", top: 170, left: 0, right: 0 }}>
        <Words lines={[{ tokens: ["Meet", "your", "crew."], size: 130, weight: 800 }]} at={0} stagger={5} />
      </div>
      <div style={{ position: "absolute", top: 560, left: 0, right: 0, display: "flex", justifyContent: "center", gap: 34 }}>
        {CREW.map((c, i) => {
          const at = hitAt(hits, i, 24, 24 + i * 9);
          const p = springAt(frame, at, 10, 200);
          return (
            <div key={c.id} style={{ display: "flex", flexDirection: "column", alignItems: "center", opacity: Math.min(1, p * 2), transform: `translateY(${(1 - p) * -260}px)` }}>
              <BotAvatar look={c.look} mood="happy" size={170} still />
              <div style={{ marginTop: 6, background: "#fff", boxShadow: SHADOW, borderRadius: 999, padding: "8px 22px", fontSize: 28, fontWeight: 800 }}>{c.name}</div>
            </div>
          );
        })}
      </div>
    </Shot>
  );
}

// ------------------------------------------------------------ the board

const BOARD = TASKS.slice(0, 9);
const COLS = [
  { x: 120, title: "To do" },
  { x: 720, title: "Bots on it" },
  { x: 1320, title: "Done" },
];
const CARD_H = 78;
const GAP = 12;
const TOP = 250;
const moveAt = (i: number) => 40 + i * 30;
const doneAt = (i: number) => moveAt(i) + 80;
const colOf = (i: number, t: number) => (t >= doneAt(i) ? 2 : t >= moveAt(i) ? 1 : 0);

function target(i: number, t: number) {
  const c = colOf(i, t);
  const rank = BOARD.filter((_, j) => colOf(j, t) === c && (c === 2 ? doneAt(j) < doneAt(i) : j < i)).length;
  return { x: COLS[c].x, y: TOP + rank * (CARD_H + GAP) };
}

function Board() {
  const frame = useCurrentFrame();
  const done = BOARD.filter((_, i) => frame >= doneAt(i)).length;
  return (
    <Shot dur={420} zoom={[1.02, 1]}>
      <div style={{ position: "absolute", left: 120, top: 60, fontSize: 60, fontWeight: 800, letterSpacing: "-0.03em" }}>Give it a goal. Watch the board move.</div>
      {COLS.map((c, k) => (
        <div key={c.title} style={{ position: "absolute", left: c.x - 20, top: 170, width: 520, height: 870, borderRadius: 36, background: "#f4f6f9" }}>
          <div style={{ display: "flex", justifyContent: "space-between", padding: "22px 30px", fontSize: 32, fontWeight: 800, color: k === 2 ? "#15803d" : INK }}>
            {c.title}
            <span style={{ color: MUTED }}>{k === 2 ? done : BOARD.filter((_, i) => colOf(i, frame) === k).length}</span>
          </div>
        </div>
      ))}
      {BOARD.map((t, i) => {
        // Smooth each card toward where it belongs (deterministic for every frame).
        let x = target(i, 0).x;
        let y = target(i, 0).y;
        for (let f = 1; f <= frame; f++) {
          const g = target(i, f);
          x += (g.x - x) * 0.2;
          y += (g.y - y) * 0.2;
        }
        const c = colOf(i, frame);
        const owner = CREW[i % CREW.length];
        const enter = springAt(frame, i * 3, 16, 200);
        return (
          <div
            key={t}
            style={{
              position: "absolute",
              left: x,
              top: y,
              width: 480,
              height: CARD_H,
              display: "flex",
              alignItems: "center",
              gap: 14,
              padding: "0 20px",
              background: "#fff",
              borderRadius: 20,
              boxShadow: "0 8px 22px rgba(17,24,39,0.08)",
              fontSize: 27,
              fontWeight: 700,
              opacity: enter,
              transform: `scale(${0.9 + enter * 0.1})`,
            }}
          >
            {c === 0 ? <div style={{ width: 26, height: 26, borderRadius: 99, border: "3px solid #cbd2db" }} /> : <BotAvatar look={owner.look} mood={c === 2 ? "celebrating" : "working"} size={54} still />}
            <span style={{ flex: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", color: c === 2 ? MUTED : INK, textDecoration: c === 2 ? "line-through" : "none" }}>{t}</span>
            {c === 2 && <Check size={30} />}
            {c === 1 && <div style={{ width: 14, height: 14, borderRadius: 99, background: BLUE, opacity: 0.4 + 0.6 * Math.abs(Math.sin(frame / 6)) }} />}
          </div>
        );
      })}
    </Shot>
  );
}

function BeforeLunch() {
  return (
    <Shot dur={90} zoom={[1, 1.05]}>
      <Words lines={[{ tokens: ["Nine", "things", "done"], size: 150, weight: 800 }, { tokens: ["before", "lunch."], size: 150, weight: 800, color: BLUE }]} at={0} stagger={5} />
    </Shot>
  );
}

function Approve() {
  return (
    <Shot dur={190} zoom={[1, 1.04]}>
      <ApproveCard who="Comet" title="Ship release v2.4?" items={["All 9 tasks done", "Tests passing on every browser", "Rollback plan ready"]} clickAt={110} />
    </Shot>
  );
}

function Handled() {
  const frame = useCurrentFrame();
  return (
    <Shot dur={120} zoom={[1, 1.06]}>
      <div style={{ position: "absolute", top: 120, left: 0, right: 0, height: 520 }}>
        <Words lines={[{ tokens: ["Your", "work."], size: 190, weight: 800 }, { tokens: ["Handled."], size: 190, weight: 800, color: BLUE }]} at={0} stagger={6} jiggle />
      </div>
      <div style={{ position: "absolute", bottom: 70, left: 0, right: 0, display: "flex", justifyContent: "center", gap: 30 }}>
        {CREW.map((c, i) => {
          const hop = Math.abs(Math.sin((frame + i * 5) / 7)) * 40;
          return (
            <div key={c.id} style={{ transform: `translateY(${-hop}px)`, opacity: interpolate(frame, [10 + i * 2, 20 + i * 2], [0, 1], { ...clamp, easing: ease }) }}>
              <BotAvatar look={c.look} mood="celebrating" size={140} still />
            </div>
          );
        })}
      </div>
      <Confetti at={14} />
    </Shot>
  );
}

export const { Film: Chaos, frames: CHAOS_FRAMES } = makeFilm(
  [
    [ChaosIntro, 170],
    [TooMuch, 70],
    [MeetCrew, 150],
    [Board, 420],
    [BeforeLunch, 90],
    [Approve, 190],
    [Handled, 120],
    [() => <EndCard tagline="Hand off the busywork. Keep the good parts." dur={150} />, 150],
  ],
  "chaos",
  { overlap: 6, trim: 48 * 30 },
);
