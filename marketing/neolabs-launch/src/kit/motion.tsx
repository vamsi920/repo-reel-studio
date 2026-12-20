// Motion building blocks. Everything reads the scene frame from useF(), so a
// scene's timing is relative to its cut and lines up with the beat helpers.
import React from "react";
import { AbsoluteFill, Easing, interpolate, spring } from "remotion";
import { useF, useScene } from "./score";
import { C, FPS, GRADIENT, SANS, clamp } from "./theme";

export const easeOut = Easing.bezier(0.16, 1, 0.3, 1);
export const easeInOut = Easing.bezier(0.65, 0, 0.35, 1);

/** Critically damped 0 -> 1 from frame `at` (default: soft and settled). */
export function sp(f: number, at: number, damping = 200, stiffness = 110) {
  return spring({ frame: f - at, fps: FPS, config: { damping, stiffness, mass: 1 } });
}
/** Eased 0 -> 1 between two frames. */
export function ramp(f: number, a: number, b: number, easing = easeOut) {
  return interpolate(f, [a, b], [0, 1], { ...clamp, easing });
}

/** Background: light canvas with slow brand-coloured light, or night. */
export function Backdrop({ kind = "light", children, glow = 1 }: { kind?: "light" | "white" | "night" | "brand"; children?: React.ReactNode; glow?: number }) {
  const f = useF();
  const { start } = useScene();
  const g = start + f;
  const a = Math.sin(g / 140) * 120;
  const b = Math.cos(g / 170) * 100;
  let bg: string;
  if (kind === "night")
    bg = `radial-gradient(900px 600px at ${1500 + a}px ${200 + b}px, rgba(34,195,230,${0.16 * glow}), transparent 70%), radial-gradient(900px 700px at ${300 - a}px ${950 - b}px, rgba(91,108,240,${0.14 * glow}), transparent 70%), ${C.night}`;
  else if (kind === "brand") bg = GRADIENT;
  else if (kind === "white") bg = "#fff";
  else
    bg = `radial-gradient(1000px 700px at ${1650 + a}px ${120 + b}px, rgba(34,195,230,${0.2 * glow}), transparent 70%), radial-gradient(1100px 800px at ${200 - a}px ${1000 - b}px, rgba(91,108,240,${0.14 * glow}), transparent 70%), linear-gradient(180deg, #ffffff, ${C.canvas})`;
  return <AbsoluteFill style={{ background: bg, fontFamily: SANS, color: kind === "night" || kind === "brand" ? C.nightInk : C.ink }}>{children}</AbsoluteFill>;
}

/** Slow camera move over the whole scene. */
export function Cam({ children, zoom = [1, 1.04], x = [0, 0], y = [0, 0], rot = [0, 0] }: { children: React.ReactNode; zoom?: [number, number]; x?: [number, number]; y?: [number, number]; rot?: [number, number] }) {
  const f = useF();
  const { dur } = useScene();
  const t = interpolate(f, [0, dur], [0, 1], { ...clamp, easing: easeInOut });
  const v = (r: [number, number]) => r[0] + (r[1] - r[0]) * t;
  return <AbsoluteFill style={{ transform: `translate(${v(x)}px, ${v(y)}px) scale(${v(zoom)}) rotate(${v(rot)}deg)` }}>{children}</AbsoluteFill>;
}

/** A 3D stage: children tilted in perspective. */
export function Tilt({ rx = 0, ry = 0, rz = 0, z = 0, x = 0, y = 0, children, origin = "50% 40%" }: { rx?: number; ry?: number; rz?: number; z?: number; x?: number; y?: number; children: React.ReactNode; origin?: string }) {
  return (
    <AbsoluteFill style={{ perspective: 2600, perspectiveOrigin: origin, display: "grid", placeItems: "center" }}>
      <div style={{ transformStyle: "preserve-3d", transform: `translate3d(${x}px, ${y}px, ${z}px) rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(${rz}deg)` }}>{children}</div>
    </AbsoluteFill>
  );
}

export type Word = string | { t: string; grad?: boolean; color?: string; weight?: number };

/** A headline whose words rise out of a mask, one after another. */
export function Headline({
  lines,
  at = 0,
  stagger = 4,
  size = 140,
  weight = 650,
  color,
  align = "center",
  out,
  style,
  lineGap = 0.02,
}: {
  lines: Word[][];
  at?: number;
  stagger?: number;
  size?: number;
  weight?: number;
  color?: string;
  align?: "center" | "left";
  out?: number;
  style?: React.CSSProperties;
  lineGap?: number;
}) {
  const f = useF();
  let k = 0;
  const exit = out === undefined ? 0 : ramp(f, out, out + 12, easeInOut);
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: align === "center" ? "center" : "flex-start", gap: size * lineGap, opacity: 1 - exit, transform: `translateY(${-exit * 40}px)`, filter: exit ? `blur(${exit * 10}px)` : undefined, ...style }}>
      {lines.map((line, li) => (
        <div key={li} style={{ display: "flex", flexWrap: "wrap", justifyContent: align === "center" ? "center" : "flex-start", columnGap: size * 0.24, rowGap: 0, fontSize: size, lineHeight: 1.12, letterSpacing: "-0.035em", fontWeight: weight, color }}>
          {line.map((w, wi) => {
            const word = typeof w === "string" ? { t: w } : w;
            const p = sp(f, at + stagger * k++, 200, 130);
            const inner: React.CSSProperties = {
              display: "inline-block",
              transform: `translateY(${(1 - p) * 105}%)`,
              fontWeight: word.weight,
              color: word.color,
            };
            if (word.grad) Object.assign(inner, { backgroundImage: GRADIENT, WebkitBackgroundClip: "text", backgroundClip: "text", color: "transparent", paddingRight: 4 });
            return (
              <span key={wi} style={{ display: "inline-block", overflow: "hidden", paddingBottom: size * 0.12, marginBottom: -size * 0.12 }}>
                <span style={inner}>{word.t}</span>
              </span>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** Fades and lifts its children in at `at`. */
export function Appear({ at = 0, children, dy = 40, style, blur = true, scale = 0.98 }: { at?: number; children: React.ReactNode; dy?: number; style?: React.CSSProperties; blur?: boolean; scale?: number }) {
  const f = useF();
  const p = sp(f, at, 200, 120);
  return (
    <div style={{ opacity: p, transform: `translateY(${(1 - p) * dy}px) scale(${scale + (1 - scale) * p})`, filter: blur && p < 0.99 ? `blur(${(1 - p) * 8}px)` : undefined, ...style }}>
      {children}
    </div>
  );
}

/** Text typed out at `cps` characters per second, with a caret. */
export function Typed({ text, at, cps = 28, caret = true, color = C.brand }: { text: string; at: number; cps?: number; caret?: boolean; color?: string }) {
  const f = useF();
  const n = Math.max(0, Math.floor(((f - at) / FPS) * cps));
  const typing = n < text.length;
  return (
    <span>
      {text.slice(0, n)}
      {caret && f >= at && (typing || f % 30 < 16) && <span style={{ display: "inline-block", width: "0.06em", height: "1em", background: color, marginLeft: 4, verticalAlign: "-0.14em" }} />}
    </span>
  );
}

/** A number counting from `from` to `to` between two frames. */
export function Count({ from, to, a, b, fmt = (v) => `${Math.round(v)}` }: { from: number; to: number; a: number; b: number; fmt?: (v: number) => string }) {
  const f = useF();
  return <>{fmt(from + (to - from) * ramp(f, a, b, easeInOut))}</>;
}

export function Cursor({ x, y, pressed }: { x: number; y: number; pressed?: boolean }) {
  return (
    <svg style={{ position: "absolute", left: x, top: y, transform: `scale(${pressed ? 0.86 : 1})`, transformOrigin: "10% 10%", filter: "drop-shadow(0 8px 12px rgba(10,27,43,0.25))", zIndex: 50 }} width={54} height={54} viewBox="0 0 24 24">
      <path d="M4 2 L4 20 L9 15 L12 22 L15 21 L12 14 L19 14 Z" fill={C.ink} stroke="#fff" strokeWidth={1.4} strokeLinejoin="round" />
    </svg>
  );
}

/** Moves a cursor between points: [frame, x, y] keys; `click` frames press. */
export function useCursor(keys: [number, number, number][], clicks: number[] = []) {
  const f = useF();
  const fr = keys.map((k) => k[0]);
  const x = interpolate(f, fr, keys.map((k) => k[1]), { ...clamp, easing: easeInOut });
  const y = interpolate(f, fr, keys.map((k) => k[2]), { ...clamp, easing: easeInOut });
  const pressed = clicks.some((c) => f >= c && f < c + 6);
  return { x, y, pressed, clicked: (c: number) => f >= c + 3 };
}

/** Deterministic pseudo random in [0, 1). */
export function rand(i: number, k = 0) {
  const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
  return x - Math.floor(x);
}
