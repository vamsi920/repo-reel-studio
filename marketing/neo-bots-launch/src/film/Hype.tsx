// "Meet your new team": a 25-second hype cut. Hard cuts on the beat, one word
// or one bot per cut, pastel colour fields, everything punching on the hits.
import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { BotAvatar } from "../bots/bot-avatar";
import { makeFilm, type SceneDef } from "./score";
import { BLUE, Check, Confetti, CREW, EndCard, FONT, INK, NeoIcon, SHADOW, Wordmark, clamp, springAt, useBeatPulse } from "./ui";

function Field({ bg, children }: { bg: string; children: React.ReactNode }) {
  return <AbsoluteFill style={{ background: bg, fontFamily: FONT, color: INK, overflow: "hidden" }}>{children}</AbsoluteFill>;
}

export function Punch({ word, bg = "#fff", color = INK, size = 330 }: { word: string; bg?: string; color?: string; size?: number }) {
  const frame = useCurrentFrame();
  const s = springAt(frame, 0, 12, 320);
  const pulse = useBeatPulse(4);
  return (
    <Field bg={bg}>
      <AbsoluteFill style={{ display: "grid", placeItems: "center" }}>
        <div style={{ fontSize: size, fontWeight: 900, letterSpacing: "-0.05em", color, transform: `scale(${1.35 - 0.35 * s + pulse * 0.03})`, filter: `blur(${(1 - s) * 14}px)` }}>{word}</div>
      </AbsoluteFill>
    </Field>
  );
}

const JOBS: Record<string, string> = {
  Forge: "fixes the bug",
  Sentinel: "tests every change",
  Phoenix: "migrates the old code",
  Pixel: "builds the UI",
  Sage: "writes the docs",
  Atlas: "runs the plan",
  Comet: "ships the release",
  Kraken: "watches production",
};

export function BotCut({ i }: { i: number }) {
  const frame = useCurrentFrame();
  const c = CREW[i];
  const s = springAt(frame, 0, 9, 260);
  const pulse = useBeatPulse(5);
  const name = c.name.toUpperCase();
  return (
    <Field bg={`linear-gradient(160deg, #ffffff 10%, ${c.look.secondary}66)`}>
      <AbsoluteFill style={{ display: "grid", placeItems: "center" }}>
        <div
          style={{
            fontSize: 360,
            fontWeight: 900,
            letterSpacing: "-0.04em",
            color: "transparent",
            WebkitTextStroke: `4px ${c.look.primary}55`,
            transform: `translateX(${interpolate(frame, [0, 40], [80, -80])}px)`,
          }}
        >
          {name}
        </div>
      </AbsoluteFill>
      <AbsoluteFill style={{ display: "grid", placeItems: "center" }}>
        <div style={{ transform: `translateY(${(1 - s) * 300 - 40}px) scale(${(0.6 + s * 0.4) * (1 + pulse * 0.04)}) rotate(${(1 - s) * (i % 2 ? 16 : -16)}deg)`, filter: "drop-shadow(0 30px 40px rgba(17,24,39,0.18))" }}>
          <BotAvatar look={c.look} mood="happy" size={440} still />
        </div>
      </AbsoluteFill>
      <div style={{ position: "absolute", bottom: 90, left: 0, right: 0, textAlign: "center", fontSize: 64, fontWeight: 800, opacity: interpolate(frame, [4, 10], [0, 1], clamp) }}>
        <span style={{ color: c.look.primary }}>{c.name}</span> {JOBS[c.name] ?? ""}
      </div>
    </Field>
  );
}

function Verb({ word, children, bg }: { word: string; children: React.ReactNode; bg: string }) {
  const frame = useCurrentFrame();
  const s = springAt(frame, 0, 12, 300);
  const u = springAt(frame, 5, 14, 200);
  return (
    <Field bg={bg}>
      <div style={{ position: "absolute", left: 150, top: 380, fontSize: 210, fontWeight: 900, letterSpacing: "-0.05em", transform: `translateX(${(1 - s) * -120}px)`, opacity: s }}>{word}</div>
      <div style={{ position: "absolute", left: 1040, top: 270, width: 740, height: 540, background: "#fff", borderRadius: 40, boxShadow: SHADOW, padding: 44, transform: `translateY(${(1 - u) * 120}px) rotate(${(1 - u) * 6}deg)`, opacity: u }}>{children}</div>
    </Field>
  );
}

function Row({ children, done = true, at = 0 }: { children: React.ReactNode; done?: boolean; at?: number }) {
  const frame = useCurrentFrame();
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 18, fontSize: 38, fontWeight: 700, marginBottom: 22, opacity: interpolate(frame, [at, at + 5], [0, 1], clamp) }}>
      {done ? <Check size={40} /> : <div style={{ width: 40, height: 40, borderRadius: 99, border: "4px solid #cbd2db" }} />}
      {children}
    </div>
  );
}

function Code() {
  const frame = useCurrentFrame();
  const lines = ["const total = cart.sum()", "if (!card.ready) await card", "  .waitForInput()", "return pay(total)"];
  return (
    <div style={{ fontFamily: "ui-monospace, Menlo, monospace", fontSize: 36, lineHeight: 1.8, whiteSpace: "pre" }}>
      {lines.map((l, i) => (
        <div key={l} style={{ opacity: interpolate(frame, [4 + i * 4, 8 + i * 4], [0, 1], clamp), background: i === 1 || i === 2 ? "#e3f7ea" : "none", borderRadius: 8, padding: "0 10px" }}>
          {l}
        </div>
      ))}
    </div>
  );
}

function Ship() {
  const frame = useCurrentFrame();
  const p = interpolate(frame, [4, 30], [0, 1], clamp);
  return (
    <div>
      <div style={{ fontSize: 44, fontWeight: 800 }}>Release v2.4.0</div>
      <div style={{ marginTop: 40, height: 30, borderRadius: 99, background: "#eef0f3", overflow: "hidden" }}>
        <div style={{ width: `${p * 100}%`, height: "100%", background: BLUE }} />
      </div>
      <div style={{ marginTop: 30, fontSize: 40, fontWeight: 700, color: p >= 1 ? "#15803d" : "#6b7280" }}>{p >= 1 ? "Live in production ✓" : "Rolling out…"}</div>
    </div>
  );
}

export function YouApprove() {
  const frame = useCurrentFrame();
  const press = frame >= 22 && frame < 28;
  const done = frame >= 26;
  return (
    <Field bg="#fff">
      <div style={{ position: "absolute", top: 230, left: 0, right: 0, textAlign: "center", fontSize: 170, fontWeight: 900, letterSpacing: "-0.05em" }}>You approve.</div>
      <div style={{ position: "absolute", top: 600, left: 0, right: 0, display: "flex", justifyContent: "center" }}>
        <div style={{ background: done ? "#16a34a" : INK, color: "#fff", borderRadius: 999, padding: "34px 90px", fontSize: 64, fontWeight: 800, transform: `scale(${press ? 0.9 : 1})` }}>{done ? "Approved ✓" : "Approve"}</div>
      </div>
      {done && <Confetti at={26} count={120} />}
    </Field>
  );
}

export function Slam() {
  const frame = useCurrentFrame();
  const s = springAt(frame, 0, 10, 260);
  return (
    <Field bg="linear-gradient(180deg,#ffffff,#eef3ff)">
      {CREW.map((c, i) => {
        const a = (i / CREW.length) * Math.PI * 2 + frame / 40;
        const p = springAt(frame, 4 + i, 12, 180);
        return (
          <div key={c.id} style={{ position: "absolute", left: 960 + Math.cos(a) * 720 * p - 80, top: 540 + Math.sin(a) * 380 * p - 80 }}>
            <BotAvatar look={c.look} mood="celebrating" size={160} still />
          </div>
        );
      })}
      <AbsoluteFill style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 40, transform: `scale(${1.6 - 0.6 * s})` }}>
        <NeoIcon size={180} at={0} />
        <Wordmark at={0} size={200} />
      </AbsoluteFill>
    </Field>
  );
}

/** "It plans. It builds. It tests. It ships." with a small product moment each. */
export function verbScenes(len: number): SceneDef[] {
  return [
  [
    () => (
      <Verb word="It plans." bg="#f4f6ff">
        <Row at={4}>Read the codebase</Row>
        <Row at={8}>Split the work</Row>
        <Row at={12}>Start the team</Row>
      </Verb>
    ),
    len,
  ],
  [
    () => (
      <Verb word="It builds." bg="#fff6ee">
        <Code />
      </Verb>
    ),
    len,
  ],
  [
    () => (
      <Verb word="It tests." bg="#effaf3">
        <Row at={3}>checkout.e2e</Row>
        <Row at={7}>payments.spec</Row>
        <Row at={11}>refunds.spec</Row>
        <Row at={15}>safari login</Row>
      </Verb>
    ),
    len,
  ],
  [
    () => (
      <Verb word="It ships." bg="#f6efff">
        <Ship />
      </Verb>
    ),
    len,
  ],
  ];
}

const B = 18; // one beat of this track, in frames

const scenes: SceneDef[] = [
  [() => <Punch word="Meet" />, B],
  [() => <Punch word="your" bg="#e8efff" />, B],
  [() => <Punch word="new" bg="#fff1e6" />, B],
  [() => <Punch word="team." bg="#fff" color={BLUE} size={380} />, B * 2],
  ...CREW.map((_, i): SceneDef => [() => <BotCut i={i} />, B * 2]),
  ...verbScenes(B * 2),
  [YouApprove, B * 3],
  [Slam, B * 4],
  [() => <EndCard tagline="Meet your new team." dur={130} />, 130],
];

export const { Film: Hype, frames: HYPE_FRAMES } = makeFilm(scenes, "hype", { overlap: 0 });
