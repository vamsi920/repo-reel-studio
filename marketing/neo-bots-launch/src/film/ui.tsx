// Light, calm launch-film kit: white paper, rounded black type, soft cards,
// a mascot with a name pill, chat bubbles, confetti. All motion is driven by
// the frame so every render is identical.
import React from "react";
import { AbsoluteFill, Easing, continueRender, delayRender, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { BotAvatar } from "../bots/bot-avatar";
import type { BotLook, BotMood } from "../bots/model";
import { BLANK_TEMPLATE_ID, BOT_TEMPLATES } from "../bots/templates";
import "../bots/bots.css";

export const FPS = 30;
export const W = 1920;
export const H = 1080;
export const FONT = '"Neo Rounded", ui-rounded, -apple-system, system-ui, sans-serif';

// render.mjs copies the Mac's own SF Rounded to public/fonts (git-ignored, never
// shipped). Without it the film falls back to the system font.
if (typeof document !== "undefined") {
  const handle = delayRender("font", { timeoutInMilliseconds: 60000 });
  let released = false;
  const release = () => {
    if (!released) {
      released = true;
      continueRender(handle);
    }
  };
  const face = new FontFace("Neo Rounded", `url(${staticFile("fonts/rounded.ttf")})`, { weight: "100 900" });
  face
    .load()
    .then((f) => document.fonts.add(f))
    .catch(() => undefined)
    .finally(release);
  setTimeout(release, 8000);
}
export const INK = "#0b0b0f";
export const MUTED = "#8a9099";
export const BLUE = "#2f6bff";
export const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
export const CREW = BOT_TEMPLATES.filter((t) => t.id !== BLANK_TEMPLATE_ID);
export const bot = (name: string) => CREW.find((t) => t.name === name) ?? CREW[0];
export const SHADOW = "0 30px 80px rgba(17,24,39,0.10), 0 4px 14px rgba(17,24,39,0.06)";

const ease = Easing.bezier(0.22, 1, 0.36, 1);

/** 0 -> 1 spring starting at `at`. */
export function useIn(at: number, damping = 200, stiffness = 120) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: frame - at, fps, config: { damping, stiffness, mass: 1 } });
}

/** White paper with a soft blue wash in one corner, like daylight. */
export function Paper({ children, tint = "right" }: { children?: React.ReactNode; tint?: "right" | "left" | "none" }) {
  const frame = useCurrentFrame();
  const drift = Math.sin(frame / 90) * 40;
  const wash =
    tint === "none"
      ? ""
      : tint === "right"
        ? `radial-gradient(1100px 720px at ${1920 + drift}px ${1080 + drift}px, rgba(176,204,255,0.55), rgba(176,204,255,0) 70%),`
        : `radial-gradient(1100px 720px at ${-drift}px ${1080 + drift}px, rgba(176,204,255,0.5), rgba(176,204,255,0) 70%),`;
  return (
    <AbsoluteFill style={{ background: `${wash} linear-gradient(180deg,#ffffff,#f4f6f9)`, fontFamily: FONT, color: INK }}>
      {children}
    </AbsoluteFill>
  );
}

/** Fades a shot in and out with a slow camera push. */
export function Shot({
  dur,
  children,
  zoom = [1, 1.05],
  pan = [0, 0],
  fadeIn = 10,
  fadeOut = 10,
  tint,
}: {
  dur: number;
  children: React.ReactNode;
  zoom?: [number, number];
  pan?: [number, number];
  fadeIn?: number;
  fadeOut?: number;
  tint?: "right" | "left" | "none";
}) {
  const frame = useCurrentFrame();
  const oIn = fadeIn ? interpolate(frame, [0, fadeIn], [0, 1], clamp) : 1;
  const oOut = fadeOut ? interpolate(frame, [dur - fadeOut, dur], [1, 0], clamp) : 1;
  const o = Math.min(oIn, oOut);
  const z = interpolate(frame, [0, dur], zoom, { ...clamp, easing: Easing.inOut(Easing.quad) });
  const x = interpolate(frame, [0, dur], pan, { ...clamp, easing: Easing.inOut(Easing.quad) });
  return (
    <Paper tint={tint}>
      <AbsoluteFill style={{ opacity: o, transform: `translateX(${x}px) scale(${z})` }}>{children}</AbsoluteFill>
    </Paper>
  );
}

export function NeoIcon({ size = 220, at = 0 }: { size?: number; at?: number }) {
  const p = useIn(at, 14, 140);
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.23,
        background: "linear-gradient(160deg,#1597d6,#0b6fa3)",
        boxShadow: `0 ${size * 0.12}px ${size * 0.3}px rgba(11,111,163,0.28), inset 0 2px 0 rgba(255,255,255,0.35)`,
        display: "grid",
        placeItems: "center",
        transform: `scale(${0.6 + p * 0.4})`,
        opacity: Math.min(1, p * 1.5),
      }}
    >
      <svg width={size * 0.62} height={size * 0.62} viewBox="0 0 1024 1024">
        <path
          fill="#fff"
          d="M394 152H630C822.278 152 978 307.722 978 500V872C978 905.137 951.137 932 918 932C884.863 932 858 905.137 858 872V500C858 373.452 755.548 271 630 271H394C267.452 271 165 373.452 165 500V872C165 905.137 138.137 932 105 932C71.8629 932 45 905.137 45 872V500C45 307.722 200.722 152 394 152Z"
        />
      </svg>
    </div>
  );
}

export type Token = string | { bot: string; mood?: BotMood } | { node: React.ReactNode };
export type Line = { tokens: Token[]; size?: number; weight?: number; color?: string };

/** Headline whose words (and inline bots) rise in one after another. */
export function Words({ lines, at = 0, stagger = 5, size = 150, out, jiggle = false }: { lines: Line[]; at?: number; stagger?: number; size?: number; out?: number; jiggle?: boolean }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  let idx = 0;
  const exit = out === undefined ? 0 : interpolate(frame, [out, out + 10], [0, 1], clamp);
  return (
    <AbsoluteFill style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 6, opacity: 1 - exit, transform: `translateY(${-exit * 30}px)` }}>
      {lines.map((line, li) => {
        const fs = line.size ?? size;
        return (
          <div key={li} style={{ display: "flex", alignItems: "center", gap: fs * 0.22, fontSize: fs, fontWeight: line.weight ?? 700, color: line.color ?? INK, letterSpacing: "-0.035em", lineHeight: 1.08 }}>
            {line.tokens.map((tok, ti) => {
              const k = idx++;
              const s = spring({ frame: frame - at - k * stagger, fps, config: { damping: 200, stiffness: 140 } });
              const lift = jiggle ? (k % 2 ? 0.12 : -0.06) * fs : 0;
              const style: React.CSSProperties = {
                display: "inline-flex",
                opacity: s,
                transform: `translateY(${(1 - s) * fs * 0.3 + lift}px) scale(${0.92 + s * 0.08})`,
                filter: `blur(${(1 - s) * 10}px)`,
              };
              if (typeof tok === "string") return <span key={ti} style={style}>{tok}</span>;
              if ("bot" in tok)
                return (
                  <span key={ti} style={{ ...style, transform: `${style.transform} rotate(${(k % 2 ? 6 : -6) * s}deg)` }}>
                    <BotAvatar look={bot(tok.bot).look} mood={tok.mood ?? "happy"} size={fs * 1.05} still />
                  </span>
                );
              return <span key={ti} style={style}>{tok.node}</span>;
            })}
          </div>
        );
      })}
    </AbsoluteFill>
  );
}

function Spinner({ size = 26 }: { size?: number }) {
  const frame = useCurrentFrame();
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" style={{ transform: `rotate(${frame * 14}deg)` }}>
      <circle cx="12" cy="12" r="9" stroke="#d6dae0" strokeWidth="3" fill="none" />
      <path d="M12 3 a9 9 0 0 1 9 9" stroke={BLUE} strokeWidth="3" fill="none" strokeLinecap="round" />
    </svg>
  );
}

export function Check({ size = 30, color = "#16a34a" }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="11" fill={color} />
      <path d="M7 12.5l3.2 3.2L17 9" stroke="#fff" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A bot with its name pill and a live status line underneath. */
export function Mascot({
  look,
  name,
  status,
  done,
  at = 0,
  size = 240,
  mood = "happy",
  x = 0,
  y = 0,
}: {
  look: BotLook;
  name: string;
  status?: string;
  done?: boolean;
  at?: number;
  size?: number;
  mood?: BotMood;
  x?: number;
  y?: number;
}) {
  const frame = useCurrentFrame();
  const p = useIn(at, 12, 150);
  const pill = useIn(at + 8, 200, 140);
  const bob = Math.sin((frame - at) / 11) * size * 0.025;
  const blink = (frame - at) % 95 < 4 ? 0.9 : 1;
  return (
    <div style={{ position: "absolute", left: 960 + x, top: 540 + y, transform: "translate(-50%,-50%)", display: "flex", flexDirection: "column", alignItems: "center" }}>
      <div style={{ transform: `translateY(${(1 - p) * 60 + bob}px) scale(${p}, ${p * blink})`, opacity: Math.min(1, p * 1.4), filter: "drop-shadow(0 18px 24px rgba(17,24,39,0.16))" }}>
        <BotAvatar look={look} mood={mood} size={size} still />
      </div>
      <div
        style={{
          marginTop: -size * 0.04,
          background: "#fff",
          borderRadius: 999,
          padding: status ? "12px 30px 14px" : "10px 30px",
          boxShadow: SHADOW,
          textAlign: "center",
          opacity: pill,
          transform: `translateY(${(1 - pill) * 20}px)`,
        }}
      >
        <div style={{ fontSize: Math.max(26, size * 0.12), fontWeight: 700 }}>{name}</div>
        {status && (
          <div style={{ display: "flex", alignItems: "center", gap: 10, justifyContent: "center", color: MUTED, fontSize: Math.max(22, size * 0.09), fontWeight: 600 }}>
            {done ? <Check size={22} /> : <Spinner size={22} />}
            {status}
          </div>
        )}
      </div>
    </div>
  );
}

export function Bubble({ me, at, children, width = 760 }: { me?: boolean; at: number; children: React.ReactNode; width?: number }) {
  const p = useIn(at, 16, 170);
  return (
    <div
      style={{
        alignSelf: me ? "flex-end" : "flex-start",
        maxWidth: width,
        padding: "26px 38px",
        borderRadius: 44,
        background: me ? "#d9e6ff" : "#eef0f3",
        fontSize: 42,
        fontWeight: 600,
        lineHeight: 1.3,
        transform: `translateY(${(1 - p) * 30}px) scale(${0.85 + p * 0.15})`,
        transformOrigin: me ? "right bottom" : "left bottom",
        opacity: Math.min(1, p * 1.5),
      }}
    >
      {children}
    </div>
  );
}

export function Typed({ text, at, cps = 26, caret = true }: { text: string; at: number; cps?: number; caret?: boolean }) {
  const frame = useCurrentFrame();
  const n = Math.max(0, Math.floor(((frame - at) / FPS) * cps));
  const shown = text.slice(0, n);
  const typing = n < text.length;
  return (
    <span>
      {shown}
      {caret && frame >= at && (typing || frame % 30 < 15) && (
        <span style={{ display: "inline-block", width: 3, height: "1em", background: BLUE, marginLeft: 4, verticalAlign: "-0.12em" }} />
      )}
    </span>
  );
}

export function Card({ children, at = 0, style }: { children: React.ReactNode; at?: number; style?: React.CSSProperties }) {
  const p = useIn(at, 200, 110);
  return (
    <div
      style={{
        position: "absolute",
        background: "#fff",
        borderRadius: 36,
        boxShadow: SHADOW,
        border: "1px solid rgba(15,23,42,0.05)",
        opacity: p,
        transform: `translateY(${(1 - p) * 60}px) scale(${0.97 + p * 0.03})`,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

export function Cursor({ x, y, pressed }: { x: number; y: number; pressed?: boolean }) {
  return (
    <svg style={{ position: "absolute", left: x, top: y, transform: `scale(${pressed ? 0.85 : 1})`, filter: "drop-shadow(0 6px 10px rgba(0,0,0,0.2))" }} width={56} height={56} viewBox="0 0 24 24">
      <path d="M4 2 L4 20 L9 15 L12 22 L15 21 L12 14 L19 14 Z" fill={INK} stroke="#fff" strokeWidth={1.4} strokeLinejoin="round" />
    </svg>
  );
}

const CONFETTI = ["#2f6bff", "#f59e0b", "#ec4899", "#10b981", "#8b5cf6", "#facc15", "#06b6d4", "#ef4444"];
export function Confetti({ at = 0, count = 140 }: { at?: number; count?: number }) {
  const frame = useCurrentFrame();
  const t = frame - at;
  if (t < 0) return null;
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      {Array.from({ length: count }).map((_, i) => {
        const r = (k: number) => {
          const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
          return x - Math.floor(x);
        };
        const delay = r(1) * 40;
        const tt = Math.max(0, t - delay);
        const x0 = r(2) * 1920;
        const y = -60 + tt * (5 + r(3) * 5) + tt * tt * 0.02;
        const sway = Math.sin(tt / (8 + r(4) * 8) + i) * 40;
        const w = 14 + r(5) * 14;
        const shape = i % 3;
        return (
          <div
            key={i}
            style={{
              position: "absolute",
              left: x0 + sway,
              top: y,
              width: w,
              height: shape === 0 ? w : w * 0.45,
              borderRadius: shape === 0 ? 99 : 3,
              background: CONFETTI[i % CONFETTI.length],
              transform: `rotate(${tt * (6 + r(6) * 10) + i * 40}deg) rotateX(${tt * 9}deg)`,
              opacity: tt > 0 ? 1 : 0,
            }}
          />
        );
      })}
    </AbsoluteFill>
  );
}

export function Chip({ children, tone = "grey" }: { children: React.ReactNode; tone?: "grey" | "amber" | "green" | "red" | "blue" }) {
  const c = {
    grey: ["#f1f3f5", "#6b7280"],
    amber: ["#fff4dc", "#b45309"],
    green: ["#e3f7ea", "#15803d"],
    red: ["#fde8e8", "#b91c1c"],
    blue: ["#e3ecff", "#1d4ed8"],
  }[tone];
  return (
    <span style={{ background: c[0], color: c[1], borderRadius: 999, padding: "6px 18px", fontSize: 24, fontWeight: 700, whiteSpace: "nowrap" }}>{children}</span>
  );
}

export { ease };
