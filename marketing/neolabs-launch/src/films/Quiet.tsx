// Film 4 "Quiet": minimal and slow. One idea per shot, lots of white, macro
// close-ups of the real product with a shallow depth of field. On "Sealed
// Deep", which rises out of silence.
import React from "react";
import { AbsoluteFill, interpolate } from "remotion";
import { Appear, Backdrop, Cam, Headline, easeInOut, ramp, sp } from "../kit/motion";
import { makeFilm, useBeat, useF, useScene } from "../kit/score";
import { C, GRADIENT, clamp } from "../kit/theme";
import { ARCH_LINE, Code, GENERIC, Logo, LossChart, ModelGrid, Pill, ReviewCard, TUNED, EXAMPLES } from "../kit/ui";
import { EndCard } from "./shared";

/** Shallow depth of field: sharp in the middle, soft at the edges; slow drift. */
function Macro({ children, scale = 1.7, x = [0, 0], y = [0, 0] }: { children: React.ReactNode; scale?: number; x?: [number, number]; y?: [number, number] }) {
  const f = useF();
  const { dur } = useScene();
  const t = interpolate(f, [0, dur], [0, 1], { ...clamp, easing: easeInOut });
  const tf = `translate(${x[0] + (x[1] - x[0]) * t}px, ${y[0] + (y[1] - y[0]) * t}px) scale(${scale})`;
  const layer = (style: React.CSSProperties) => (
    <AbsoluteFill style={{ display: "grid", placeItems: "center", ...style }}>
      <div style={{ transform: tf }}>{children}</div>
    </AbsoluteFill>
  );
  return (
    <>
      {layer({ filter: "blur(9px)", opacity: 0.9 })}
      {layer({ WebkitMaskImage: "radial-gradient(ellipse 42% 46% at 50% 50%, #000 55%, transparent 100%)", maskImage: "radial-gradient(ellipse 42% 46% at 50% 50%, #000 55%, transparent 100%)" })}
    </>
  );
}

function Caption({ children, at = 0, pos = "bottom" }: { children: React.ReactNode; at?: number; pos?: "bottom" | "top" }) {
  return (
    <div style={{ position: "absolute", left: 0, right: 0, [pos]: 110, display: "flex", justifyContent: "center" }}>
      <Appear at={at} dy={24}>
        <div style={{ background: "rgba(255,255,255,0.86)", backdropFilter: "blur(12px)", borderRadius: 999, padding: "20px 46px", fontSize: 44, fontWeight: 500, letterSpacing: "-0.015em", boxShadow: "0 20px 50px -30px rgba(7,82,119,0.35)" }}>{children}</div>
      </Appear>
    </div>
  );
}

function Draw() {
  const f = useF();
  const b = useBeat();
  const draw = ramp(f, b(1), b(9), easeInOut);
  const fill = ramp(f, b(8), b(10));
  const slide = ramp(f, b(10), b(13), easeInOut);
  return (
    <Backdrop kind="white">
      <AbsoluteFill style={{ display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div style={{ transform: `translateX(${-slide * 250}px)`, position: "relative", width: 300, height: 300 }}>
          <svg width={300} height={300} viewBox="0 0 100 100" style={{ position: "absolute", inset: 0, opacity: 1 - fill }}>
            <defs>
              <linearGradient id="dl" x1="0" y1="1" x2="1" y2="0">
                <stop offset="0" stopColor="#075277" />
                <stop offset="0.5" stopColor="#0b81b7" />
                <stop offset="1" stopColor="#22c3e6" />
              </linearGradient>
            </defs>
            <path d={ARCH_LINE} fill="none" stroke="url(#dl)" strokeWidth={12} strokeLinecap="round" strokeLinejoin="round" pathLength={1} strokeDasharray="1" strokeDashoffset={1 - draw} />
          </svg>
          <div style={{ position: "absolute", inset: 0, opacity: fill }}>
            <Logo size={300} />
          </div>
        </div>
        <div style={{ position: "absolute", left: 960 - 250 + 190, fontSize: 190, fontWeight: 650, letterSpacing: "-0.04em", opacity: slide, transform: `translateX(${(1 - slide) * 60}px)`, filter: `blur(${(1 - slide) * 12}px)` }}>
          Neo<span style={{ color: C.brand }}>Labs</span>
        </div>
      </AbsoluteFill>
    </Backdrop>
  );
}

function Knows() {
  return (
    <Backdrop kind="white">
      <Cam zoom={[1, 1.08]}>
        <AbsoluteFill style={{ display: "grid", placeItems: "center" }}>
          <Headline lines={[["A", "model", "that"], [{ t: "knows", grad: true }, { t: "your", grad: true }, { t: "work.", grad: true }]]} size={150} weight={600} at={4} stagger={7} />
        </AbsoluteFill>
      </Cam>
    </Backdrop>
  );
}

function PickShot() {
  const f = useF();
  const b = useBeat();
  return (
    <Backdrop kind="white">
      <Macro scale={1.75} x={[260, -260]} y={[120, -40]}>
        <ModelGrid pick={ramp(f, b(4), b(5))} width={1240} />
      </Macro>
      <Caption at={b(5)}>Pick where to start, in plain words.</Caption>
    </Backdrop>
  );
}

function PriceShot() {
  const b = useBeat();
  return (
    <Backdrop kind="white">
      <Macro scale={1.6} x={[-120, 160]} y={[-60, 40]}>
        <ReviewCard width={1240} />
      </Macro>
      <Caption at={b(2)} pos="top">
        Nothing is spent until you press <span style={{ color: C.brand, fontWeight: 600 }}>Start</span>.
      </Caption>
    </Backdrop>
  );
}

function LearnShot() {
  const f = useF();
  const b = useBeat();
  const p = interpolate(f, [b(0.5), b(10)], [0, 1], { ...clamp, easing: easeInOut });
  return (
    <Backdrop kind="white">
      <Cam zoom={[1.1, 1]}>
        <div style={{ position: "absolute", left: 160, top: 260 }}>
          <LossChart p={p} w={1600} h={480} stroke={C.brand} width={4} />
        </div>
      </Cam>
      <Caption at={b(4)}>Learning well: the line is going down.</Caption>
    </Backdrop>
  );
}

function Column({ title, text, tone, badge, at }: { title: string; text: string; tone: "plain" | "grey" | "good"; badge?: boolean; at: number }) {
  const f = useF();
  const p = sp(f, at, 200, 90);
  const bg = tone === "good" ? "#eef8f1" : tone === "grey" ? C.surface2 : C.surface;
  return (
    <div style={{ width: 520, background: bg, border: `1px solid ${tone === "good" ? "rgba(18,129,60,0.35)" : C.line}`, borderRadius: 26, padding: "30px 32px", opacity: p, transform: `translateY(${(1 - p) * 50}px)` }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 28, fontWeight: 650, marginBottom: 14 }}>
        {title}
        {badge && <Pill tone="good" size={22}>Better</Pill>}
      </div>
      <div style={{ fontSize: 27, lineHeight: 1.45, color: tone === "grey" ? C.ink3 : C.ink }}>{text}</div>
    </div>
  );
}

function CompareShot() {
  const b = useBeat();
  return (
    <Backdrop kind="white">
      <Macro scale={1.35} x={[200, -160]}>
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div style={{ fontSize: 30, color: C.ink2 }}>
            Question 1 · <span style={{ color: C.ink, fontWeight: 600 }}>{EXAMPLES[0].q}</span>
          </div>
          <div style={{ display: "flex", gap: 22 }}>
            <Column title="Your example" text={EXAMPLES[0].a} tone="plain" at={b(0.5)} />
            <Column title="Before" text={GENERIC} tone="grey" at={b(2)} />
            <Column title="After" text={TUNED} tone="good" badge at={b(4)} />
          </div>
        </div>
      </Macro>
      <Caption at={b(6)}>Every answer, side by side.</Caption>
    </Backdrop>
  );
}

function CodeShot() {
  const b = useBeat();
  return (
    <Backdrop kind="white">
      <Macro scale={1.45} x={[120, -80]} y={[60, -30]}>
        <Code shown={11} focus={[3]} dim={0.5} width={1180} size={26} />
      </Macro>
      <Caption at={b(3)}>Use it from your app. Same code as OpenAI.</Caption>
    </Backdrop>
  );
}

function Statements() {
  const f = useF();
  const b = useBeat();
  const lines = ["Turns itself off when idle.", "Stays inside your team.", "Spends only what your budget allows."];
  return (
    <Backdrop kind="white">
      <Cam zoom={[1, 1.06]}>
        {lines.map((l, i) => {
          const a = b(i * 4);
          const o = Math.min(ramp(f, a, a + 14), 1 - ramp(f, a + b(3.4), a + b(4)));
          const last = i === lines.length - 1;
          return (
            <AbsoluteFill key={l} style={{ display: "grid", placeItems: "center", opacity: last ? ramp(f, a, a + 14) : o }}>
              <div style={{ fontSize: 104, fontWeight: 600, letterSpacing: "-0.035em", transform: `translateY(${(1 - ramp(f, a, a + 20)) * 30}px)`, filter: `blur(${(1 - ramp(f, a, a + 16)) * 10}px)` }}>{l}</div>
            </AbsoluteFill>
          );
        })}
      </Cam>
    </Backdrop>
  );
}

function Yours() {
  const f = useF();
  const b = useBeat();
  const sweep = ramp(f, b(6), b(12), easeInOut);
  return (
    <Backdrop kind="white">
      <Cam zoom={[1.04, 1]}>
        <AbsoluteFill style={{ display: "grid", placeItems: "center" }}>
          <Headline lines={[["Your", "data."], ["Your", "model."], [{ t: "Your", grad: true }, { t: "team.", grad: true }]]} size={140} weight={600} at={0} stagger={9} />
        </AbsoluteFill>
        <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 8, background: GRADIENT, transform: `scaleX(${sweep})`, transformOrigin: "left" }} />
      </Cam>
    </Backdrop>
  );
}

export const { Film: Quiet, frames: QUIET_FRAMES } = makeFilm(
  "deep",
  [
    { C: Draw, beats: 16 },
    { C: Knows, beats: 12, tr: "blur", trLen: 22 },
    { C: PickShot, beats: 12, tr: "fade", trLen: 22 },
    { C: PriceShot, beats: 12, tr: "fade", trLen: 22 },
    { C: LearnShot, beats: 12, tr: "blur", trLen: 22 },
    { C: CompareShot, beats: 12, tr: "fade", trLen: 22 },
    { C: CodeShot, beats: 12, tr: "blur", trLen: 22 },
    { C: Statements, beats: 12, tr: "fade", trLen: 22 },
    { C: Yours, beats: 14, tr: "blur", trLen: 22 },
    { C: () => <EndCard tagline="A model that knows your work." />, beats: 14, tr: "fade", trLen: 26 },
  ],
  "#fff",
);
