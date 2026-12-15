import React from "react";
import {
  AbsoluteFill,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
  Easing,
} from "remotion";
import { BotAvatar } from "./bots/bot-avatar";
import "./bots/bots.css";
import { BOT_TEMPLATES, BLANK_TEMPLATE_ID } from "./bots/templates";
import type { BotLook, BotMood } from "./bots/model";

export const FPS = 30;
export const W = 1920;
export const H = 1080;
export const FONT =
  '"SF Pro Display", -apple-system, "Helvetica Neue", Helvetica, Arial, sans-serif';
export const MONO = '"SF Mono", Menlo, Monaco, monospace';
export const INK = "#060b17";
export const URL_TEXT = "neo.neodevx.com/bots";

export const CREW = BOT_TEMPLATES.filter((t) => t.id !== BLANK_TEMPLATE_ID);
export const bot = (name: string) => CREW.find((t) => t.name === name) ?? CREW[0];

export const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

/** Spring from 0 to 1 starting at `at` frames. */
export function usePop(at: number, damping = 12, stiffness = 140) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: frame - at, fps, config: { damping, stiffness, mass: 0.8 } });
}

export function useBeat(bpm: number, offsetSec = 0) {
  const frame = useCurrentFrame();
  const t = frame / FPS - offsetSec;
  if (t < 0) return 0;
  const phase = (t * bpm) / 60;
  return Math.exp(-(phase % 1) * 6);
}

/** Dark stage with slow drifting colour blooms and a faint grid. */
export function Stage({
  children,
  colors = ["#7c5cff", "#22d3ee", "#ff6b3d"],
  grid = true,
  light = false,
}: {
  children?: React.ReactNode;
  colors?: string[];
  grid?: boolean;
  light?: boolean;
}) {
  const frame = useCurrentFrame();
  const drift = (i: number, a: number) => Math.sin(frame / (70 + i * 23) + i * 1.7) * a;
  return (
    <AbsoluteFill style={{ background: light ? "#f6f7fb" : INK, overflow: "hidden", fontFamily: FONT }}>
      {colors.map((c, i) => (
        <div
          key={c + i}
          style={{
            position: "absolute",
            width: 900,
            height: 900,
            borderRadius: "50%",
            background: c,
            filter: "blur(160px)",
            opacity: light ? 0.18 : 0.38,
            left: [-260, 1300, 600][i % 3] + drift(i, 120),
            top: [-360, -200, 620][i % 3] + drift(i + 3, 90),
          }}
        />
      ))}
      {grid && (
        <AbsoluteFill
          style={{
            opacity: light ? 0.05 : 0.06,
            backgroundImage: `linear-gradient(${light ? "#000" : "#fff"} 1px, transparent 1px), linear-gradient(90deg, ${light ? "#000" : "#fff"} 1px, transparent 1px)`,
            backgroundSize: "80px 80px",
            transform: `translateY(${(frame * 0.4) % 80}px)`,
          }}
        />
      )}
      {children}
    </AbsoluteFill>
  );
}

/** A bot that springs in, bobs, blinks (squash) and can wiggle on beats. */
export function Bot({
  look,
  mood = "happy",
  size = 220,
  at = 0,
  x = 0,
  y = 0,
  bob = 10,
  tilt = 0,
  beat = 0,
  style,
}: {
  look: BotLook;
  mood?: BotMood;
  size?: number;
  at?: number;
  x?: number;
  y?: number;
  bob?: number;
  tilt?: number;
  beat?: number;
  style?: React.CSSProperties;
}) {
  const frame = useCurrentFrame();
  const p = usePop(at, 9, 160);
  const local = frame - at;
  const by = Math.sin(local / 11 + x * 0.01) * bob;
  const blink = local % 97 < 4 ? 0.9 : 1;
  return (
    <div
      style={{
        position: "absolute",
        left: "50%",
        top: "50%",
        width: size,
        height: size,
        marginLeft: -size / 2 + x,
        marginTop: -size / 2 + y,
        transform: `translateY(${by - (1 - p) * 120}px) scale(${p * (1 + beat * 0.06)}, ${p * blink * (1 + beat * 0.06)}) rotate(${tilt + Math.sin(local / 17) * 3}deg)`,
        opacity: Math.min(1, p * 2),
        ...style,
      }}
    >
      <BotAvatar look={look} mood={mood} size={size} still />
    </div>
  );
}

/** Words that rise in one by one, with a blur-to-sharp entrance. */
export function Kinetic({
  text,
  at = 0,
  size = 120,
  color = "#fff",
  gradient,
  weight = 800,
  stagger = 4,
  y = 0,
  align = "center",
  tracking = -0.045,
}: {
  text: string;
  at?: number;
  size?: number;
  color?: string;
  gradient?: string;
  weight?: number;
  stagger?: number;
  y?: number;
  align?: "center" | "left";
  tracking?: number;
}) {
  const frame = useCurrentFrame();
  const words = text.split(" ");
  return (
    <div
      style={{
        position: "absolute",
        left: align === "center" ? 0 : 0,
        right: align === "center" ? 0 : 80,
        top: "50%",
        transform: `translateY(calc(-50% + ${y}px))`,
        textAlign: align,
        fontSize: size,
        fontWeight: weight,
        letterSpacing: `${tracking}em`,
        lineHeight: 1.02,
        color,
      }}
    >
      {words.map((w, i) => {
        const t = frame - at - i * stagger;
        const p = interpolate(t, [0, 12], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) });
        return (
          <span
            key={i}
            style={{
              display: "inline-block",
              marginRight: "0.25em",
              opacity: p,
              filter: `blur(${(1 - p) * 18}px)`,
              transform: `translateY(${(1 - p) * 60}px)`,
              background: gradient,
              WebkitBackgroundClip: gradient ? "text" : undefined,
              WebkitTextFillColor: gradient ? "transparent" : undefined,
            }}
          >
            {w}
          </span>
        );
      })}
    </div>
  );
}

export const BRAND_GRADIENT = "linear-gradient(90deg, #ffffff 0%, #c4b5fd 45%, #67e8f9 100%)";

/** Fade/scale a whole scene out over its last frames. */
export function SceneOut({ dur, children, out = 10 }: { dur: number; children: React.ReactNode; out?: number }) {
  const frame = useCurrentFrame();
  const o = interpolate(frame, [dur - out, dur], [1, 0], clamp);
  const s = interpolate(frame, [dur - out, dur], [1, 1.04], clamp);
  return <AbsoluteFill style={{ opacity: o, transform: `scale(${s})` }}>{children}</AbsoluteFill>;
}

/** White flash on a cut. */
export function Flash({ at, len = 8 }: { at: number; len?: number }) {
  const frame = useCurrentFrame();
  const o = interpolate(frame, [at, at + 1, at + len], [0, 0.85, 0], clamp);
  return <AbsoluteFill style={{ background: "#fff", opacity: o, pointerEvents: "none" }} />;
}

export function Pill({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <div
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 14,
        padding: "12px 26px",
        borderRadius: 999,
        border: "1px solid rgba(255,255,255,0.18)",
        background: "rgba(255,255,255,0.06)",
        color: "rgba(255,255,255,0.85)",
        fontSize: 30,
        fontWeight: 600,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

/** Shared closing card: crew line-up, wordmark, URL. */
export function EndCard({ tagline }: { tagline: string }) {
  const frame = useCurrentFrame();
  const logo = usePop(8, 14, 120);
  const url = interpolate(frame, [40, 55], [0, 1], clamp);
  return (
    <Stage>
      {CREW.map((t, i) => (
        <Bot
          key={t.id}
          look={t.look}
          mood={i % 3 === 0 ? "celebrating" : "happy"}
          size={150}
          at={i * 2}
          x={(i - 3.5) * 190}
          y={-250 + (i % 2) * 30}
          bob={8}
        />
      ))}
      <div
        style={{
          position: "absolute",
          top: 430,
          width: "100%",
          textAlign: "center",
          fontSize: 210,
          fontWeight: 850,
          letterSpacing: "-0.055em",
          transform: `scale(${0.8 + logo * 0.2})`,
          opacity: logo,
          background: BRAND_GRADIENT,
          WebkitBackgroundClip: "text",
          WebkitTextFillColor: "transparent",
        }}
      >
        Neo Bots
      </div>
      <div
        style={{
          position: "absolute",
          top: 690,
          width: "100%",
          textAlign: "center",
          fontSize: 46,
          color: "rgba(255,255,255,0.72)",
          opacity: logo,
          fontWeight: 500,
        }}
      >
        {tagline}
      </div>
      <div style={{ position: "absolute", top: 800, width: "100%", textAlign: "center", opacity: url }}>
        <span
          style={{
            display: "inline-block",
            padding: "18px 40px",
            borderRadius: 999,
            background: "#fff",
            color: INK,
            fontSize: 38,
            fontWeight: 700,
            transform: `translateY(${(1 - url) * 20}px)`,
          }}
        >
          {URL_TEXT}
        </span>
      </div>
    </Stage>
  );
}

/** Text that types itself out. */
export function Typed({ text, at, cps = 28 }: { text: string; at: number; cps?: number }) {
  const frame = useCurrentFrame();
  const n = Math.max(0, Math.floor(((frame - at) / FPS) * cps));
  const caret = frame % 30 < 15 && n < text.length + 8;
  return (
    <>
      {text.slice(0, n)}
      <span style={{ opacity: caret ? 1 : 0 }}>▍</span>
    </>
  );
}
