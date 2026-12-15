// "One prompt. A whole team.": a light product window flies in tilted in 3D,
// one prompt is typed, and the camera glides over the team it spins up.
// Driving techno track.
import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { BotAvatar } from "../bots/bot-avatar";
import { makeFilm } from "./score";
import {
  ApproveCard,
  BLUE,
  Check,
  Chip,
  CREW,
  EndCard,
  INK,
  MUTED,
  Mascot,
  SHADOW,
  Shot,
  Typed,
  Words,
  bot,
  clamp,
  ease,
  useBeatPulse,
} from "./ui";

const TEAM = [
  { who: "Sentinel", job: "Tests", log: ["Ran 8 checkout tests", "2 flaky: card form race", "Re-ran 20 times: green"], result: "8 of 8 passing" },
  { who: "Forge", job: "Fix", log: ["Found the race in useCardForm", "Wrote the fix", "Opened PR #482"], result: "PR #482 merged" },
  { who: "Pixel", job: "UI", log: ["New pay button states", "Checked dark and light", "Preview deployed"], result: "Preview ready" },
  { who: "Comet", job: "Release", log: ["Changelog written", "Staging smoke test passed", "Rollback plan ready"], result: "v2.4.0 ready" },
];

/** A light app window: sidebar of bots, top bar, and a body. */
function AppWindow({ children, width = 1500, height = 880 }: { children?: React.ReactNode; width?: number; height?: number }) {
  return (
    <div style={{ width, height, background: "#fff", borderRadius: 34, boxShadow: "0 60px 140px rgba(17,24,39,0.18), 0 6px 20px rgba(17,24,39,0.06)", border: "1px solid rgba(15,23,42,0.06)", overflow: "hidden", display: "flex" }}>
      <div style={{ width: 300, background: "#f6f7f9", padding: "70px 24px", display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ fontSize: 22, fontWeight: 800, color: MUTED, letterSpacing: "0.08em", marginBottom: 8 }}>YOUR BOTS</div>
        {CREW.slice(0, 7).map((c) => (
          <div key={c.id} style={{ display: "flex", alignItems: "center", gap: 14, fontSize: 28, fontWeight: 700 }}>
            <BotAvatar look={c.look} mood="idle" size={46} still />
            {c.name}
          </div>
        ))}
      </div>
      <div style={{ flex: 1, position: "relative" }}>
        <div style={{ position: "absolute", top: 22, left: 30, display: "flex", gap: 10 }}>
          {["#ff5f57", "#febc2e", "#28c840"].map((c) => (
            <div key={c} style={{ width: 16, height: 16, borderRadius: 99, background: c }} />
          ))}
        </div>
        {children}
      </div>
    </div>
  );
}

function Tilt({ rx, rz, z, x = 0, y = 0, children }: { rx: number; rz: number; z: number; x?: number; y?: number; children: React.ReactNode }) {
  return (
    <AbsoluteFill style={{ perspective: 2400, perspectiveOrigin: "50% 35%", display: "grid", placeItems: "center" }}>
      <div style={{ transformStyle: "preserve-3d", transform: `translate3d(${x}px, ${y}px, ${z}px) rotateX(${rx}deg) rotateZ(${rz}deg)` }}>{children}</div>
    </AbsoluteFill>
  );
}

export function FlyIn() {
  const frame = useCurrentFrame();
  const t = interpolate(frame, [0, 70], [0, 1], { ...clamp, easing: ease });
  const drift = interpolate(frame, [70, 130], [0, 1], clamp);
  return (
    <Shot dur={130} zoom={[1, 1]} fadeIn={0}>
      <Tilt rx={58 - t * 32 - drift * 4} rz={-20 + t * 12} z={-1800 + t * 1700 + drift * 80} y={140 - t * 100}>
        <AppWindow>
          <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", color: "#c2c8d0", fontSize: 40, fontWeight: 700 }}>What should your bots do?</div>
        </AppWindow>
      </Tilt>
    </Shot>
  );
}

export function PromptScene() {
  const frame = useCurrentFrame();
  const press = interpolate(frame, [118, 124, 132], [1, 0.94, 1], clamp);
  const sent = frame >= 124;
  return (
    <Shot dur={160} zoom={[1, 1.04]}>
      <AbsoluteFill style={{ filter: "blur(14px)", opacity: 0.5, display: "grid", placeItems: "center", transform: "scale(0.9)" }}>
        <AppWindow />
      </AbsoluteFill>
      <div style={{ position: "absolute", left: 260, top: 380, width: 1400, background: "#fff", borderRadius: 40, boxShadow: SHADOW, padding: "44px 50px", border: `2px solid ${sent ? "#bcd0ff" : "rgba(15,23,42,0.06)"}` }}>
        <div style={{ display: "flex", gap: 12, marginBottom: 24 }}>
          <Chip tone="blue">neodevx/checkout</Chip>
          <Chip>main</Chip>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 16, fontSize: 52, fontWeight: 700, lineHeight: 1.25 }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8, background: "#e3ecff", color: BLUE, borderRadius: 16, padding: "4px 16px 4px 6px" }}>
            <BotAvatar look={bot("Atlas").look} mood="happy" size={56} still />
            @Atlas
          </span>
          <Typed text="get checkout ready for Friday" at={14} cps={30} caret={!sent} />
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 26 }}>
          <div style={{ background: sent ? "#16a34a" : INK, color: "#fff", borderRadius: 999, padding: "18px 40px", fontSize: 32, fontWeight: 800, transform: `scale(${press})` }}>{sent ? "Sent ✓" : "Send ↵"}</div>
        </div>
      </div>
    </Shot>
  );
}

// ------------------------------------------------------------ the graph

const ATLAS = { x: 330, y: 470 };
const NODES = TEAM.map((t, i) => ({ ...t, x: 1060, y: 120 + i * 230 }));
const statusAt = (i: number, f: number) => (f >= 150 + i * 26 ? "done" : f >= 60 + i * 14 ? "working" : "queued");

function bez(a: { x: number; y: number }, b: { x: number; y: number }, t: number) {
  const c1 = { x: a.x + 300, y: a.y };
  const c2 = { x: b.x - 300, y: b.y };
  const u = 1 - t;
  return {
    x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x,
    y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y,
  };
}

export function Graph() {
  const frame = useCurrentFrame();
  const pulse = useBeatPulse(5);
  const pan = interpolate(frame, [0, 300], [160, -160], { ...clamp, easing: ease });
  const from = { x: ATLAS.x + 120, y: ATLAS.y + 60 };
  return (
    <Shot dur={300} zoom={[1, 1]} >
      <Tilt rx={26} rz={-7} z={-140} x={pan} y={20}>
        <div style={{ position: "relative", width: 1600, height: 1060, background: "#fff", borderRadius: 40, boxShadow: "0 60px 140px rgba(17,24,39,0.16)", border: "1px solid rgba(15,23,42,0.06)", backgroundImage: "radial-gradient(#e6e9ee 2px, transparent 2px)", backgroundSize: "40px 40px" }}>
          <div style={{ position: "absolute", left: 60, top: 40, fontSize: 34, fontWeight: 800 }}>
            Release · Checkout v2 <span style={{ color: MUTED, fontWeight: 600 }}>· due Friday</span>
          </div>
          <svg width={1600} height={1060} style={{ position: "absolute", inset: 0 }}>
            {NODES.map((n, i) => {
              const to = { x: n.x, y: n.y + 70 };
              const p = interpolate(frame, [20 + i * 8, 56 + i * 8], [0, 1], { ...clamp, easing: ease });
              const d = `M${from.x},${from.y} C${from.x + 300},${from.y} ${to.x - 300},${to.y} ${to.x},${to.y}`;
              const dot = bez(from, to, ((frame - i * 9) % 40) / 40);
              const st = statusAt(i, frame);
              return (
                <g key={n.who}>
                  <path d={d} fill="none" stroke={st === "done" ? "#86efac" : "#c7d4ee"} strokeWidth={5} pathLength={1} strokeDasharray="1" strokeDashoffset={1 - p} />
                  {p >= 1 && st === "working" && <circle cx={dot.x} cy={dot.y} r={9 + pulse * 5} fill={BLUE} />}
                </g>
              );
            })}
          </svg>
          <div style={{ position: "absolute", left: ATLAS.x - 110, top: ATLAS.y - 90, display: "flex", flexDirection: "column", alignItems: "center", gap: 10 }}>
            <div style={{ transform: `scale(${1 + pulse * 0.05})` }}>
              <BotAvatar look={bot("Atlas").look} mood="working" size={200} still />
            </div>
            <div style={{ background: INK, color: "#fff", borderRadius: 999, padding: "10px 28px", fontSize: 30, fontWeight: 800 }}>Atlas · lead</div>
          </div>
          {NODES.map((n, i) => {
            const st = statusAt(i, frame);
            const p = interpolate(frame, [40 + i * 8, 60 + i * 8], [0, 1], { ...clamp, easing: ease });
            return (
              <div key={n.who} style={{ position: "absolute", left: n.x, top: n.y, width: 460, padding: "20px 24px", display: "flex", alignItems: "center", gap: 18, background: "#fff", borderRadius: 26, boxShadow: SHADOW, opacity: p, transform: `translateX(${(1 - p) * 40}px)` }}>
                <BotAvatar look={bot(n.who).look} mood={st === "done" ? "celebrating" : st === "working" ? "working" : "idle"} size={96} still />
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 34, fontWeight: 800 }}>{n.who}</div>
                  <div style={{ fontSize: 26, color: MUTED, fontWeight: 600 }}>{n.job}</div>
                </div>
                {st === "done" ? <Check size={44} /> : <Chip tone={st === "working" ? "blue" : "grey"}>{st === "working" ? "Working" : "Queued"}</Chip>}
              </div>
            );
          })}
        </div>
      </Tilt>
    </Shot>
  );
}

export function Closeup({ i, dur = 84 }: { i: number; dur?: number }) {
  const frame = useCurrentFrame();
  const t = TEAM[i];
  return (
    <Shot dur={dur} zoom={[1.03, 1]} fadeIn={4} fadeOut={4}>
      <Mascot look={bot(t.who).look} name={t.who} status={t.job} done={frame > 50} at={0} size={300} x={-470} y={-20} mood={frame > 50 ? "celebrating" : "working"} />
      <div style={{ position: "absolute", left: 820, top: 300, width: 900, background: "#fff", borderRadius: 36, boxShadow: SHADOW, padding: "40px 46px", fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" }}>
        {t.log.map((l, k) => (
          <div key={l} style={{ fontSize: 32, lineHeight: 1.7, color: k === t.log.length - 1 ? INK : "#6b7280", opacity: interpolate(frame, [6 + k * 12, 14 + k * 12], [0, 1], clamp) }}>
            {"› "}
            {l}
          </div>
        ))}
        <div style={{ marginTop: 22, display: "inline-flex", alignItems: "center", gap: 12, background: "#e3f7ea", color: "#15803d", borderRadius: 999, padding: "10px 26px", fontSize: 32, fontWeight: 800, fontFamily: "inherit", opacity: interpolate(frame, [48, 56], [0, 1], clamp) }}>
          <Check size={28} />
          {t.result}
        </div>
      </div>
    </Shot>
  );
}

function Approve() {
  return (
    <Shot dur={170} zoom={[1, 1.04]}>
      <ApproveCard who="Atlas" title="Ship Checkout v2 to production?" items={["8 of 8 tests passing", "PR #482 merged", "Release v2.4.0 ready"]} action="Ship it" clickAt={104} />
    </Shot>
  );
}

export function OnePrompt() {
  return (
    <Shot dur={110} zoom={[1, 1.06]}>
      <Words lines={[{ tokens: ["One", "prompt."], size: 190, weight: 800 }, { tokens: ["A", "whole", "team."], size: 190, weight: 800, color: BLUE }]} at={0} stagger={6} />
    </Shot>
  );
}

export const { Film: Prompt, frames: PROMPT_FRAMES } = makeFilm(
  [
    [FlyIn, 130],
    [PromptScene, 160],
    [Graph, 300],
    [() => <Closeup i={0} />, 84],
    [() => <Closeup i={1} />, 84],
    [() => <Closeup i={2} />, 84],
    [() => <Closeup i={3} />, 84],
    [Approve, 170],
    [OnePrompt, 110],
    [() => <EndCard tagline="Type a goal. Get a team." dur={150} />, 150],
  ],
  "prompt",
  { overlap: 6 },
);
