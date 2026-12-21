// The words and small cards that sit beside the cubes.
import React from "react";
import { interpolate } from "remotion";
import { Count, Headline, type Word, easeInOut, ramp, sp } from "../kit/motion";
import { useBeat, useF, useScene } from "../kit/score";
import { C, GRADIENT, MONO, SITE, clamp } from "../kit/theme";
import { Wordmark } from "../kit/ui";

type Place = "left" | "right" | "bottom" | "top" | "center";
const BOX: Record<Place, React.CSSProperties> = {
  left: { left: 120, top: 0, bottom: 0, width: 800, justifyContent: "center", alignItems: "flex-start" },
  right: { right: 110, top: 0, bottom: 0, width: 780, justifyContent: "center", alignItems: "flex-start" },
  bottom: { left: 0, right: 0, bottom: 84, alignItems: "center", textAlign: "center" },
  top: { left: 0, right: 0, top: 84, alignItems: "center", textAlign: "center" },
  center: { inset: 0, alignItems: "center", justifyContent: "center", textAlign: "center" },
};

/** Everything inside leaves together just before the next shot. */
export function Block({ place, children, gap = 26, out = 9 }: { place: Place; children: React.ReactNode; gap?: number; out?: number }) {
  const f = useF();
  const { dur } = useScene();
  const x = out ? interpolate(f, [dur - out, dur - 1], [0, 1], { ...clamp, easing: easeInOut }) : 0;
  return <div style={{ position: "absolute", display: "flex", flexDirection: "column", gap, ...BOX[place], opacity: 1 - x, transform: `translateY(${-x * 26}px)`, filter: x > 0.02 ? `blur(${x * 8}px)` : undefined }}>{children}</div>;
}

/** Rises in at beat `at`. */
export function In({ at = 0, children, dy = 26, style }: { at?: number; children: React.ReactNode; dy?: number; style?: React.CSSProperties }) {
  const f = useF();
  const b = useBeat();
  const p = sp(f, b(at), 200, 120);
  return <div style={{ opacity: p, transform: `translateY(${(1 - p) * dy}px)`, ...style }}>{children}</div>;
}

export function Say({ place = "left", kicker, step, lines, sub, size = 96, at = 1, subAt, dark, children }: { place?: Place; kicker?: string; step?: number; lines: Word[][]; sub?: React.ReactNode; size?: number; at?: number; subAt?: number; dark?: boolean; children?: React.ReactNode }) {
  const f = useF();
  const b = useBeat();
  const side = place === "left" || place === "right";
  const pop = sp(f, b(at) - 4, 14, 170);
  return (
    <Block place={place} gap={side ? 24 : 16}>
      {step !== undefined && <div style={{ width: 84, height: 84, borderRadius: 24, background: GRADIENT, color: "#fff", display: "grid", placeItems: "center", fontSize: 46, fontWeight: 700, transform: `scale(${Math.max(0, pop)}) rotate(${(1 - pop) * -30}deg)`, boxShadow: "0 24px 44px -18px rgba(11,129,183,.8)" }}>{step}</div>}
      {kicker && (
        <In at={at}>
          <div style={{ fontSize: 30, fontWeight: 600, color: dark ? C.cyan : C.brand }}>{kicker}</div>
        </In>
      )}
      <Headline lines={lines} size={size} weight={680} align={side ? "left" : "center"} at={b(at)} stagger={3} />
      {sub && (
        <In at={subAt ?? at + 1.5}>
          <div style={{ fontSize: 38, lineHeight: 1.36, fontWeight: 420, color: dark ? "#b9c6d8" : C.ink2, maxWidth: side ? 700 : 1300 }}>{sub}</div>
        </In>
      )}
      {children}
    </Block>
  );
}

export function Glass({ children, dark, style }: { children: React.ReactNode; dark?: boolean; style?: React.CSSProperties }) {
  return <div style={{ background: dark ? "rgba(13,26,42,.82)" : "rgba(255,255,255,.9)", border: `1px solid ${dark ? "rgba(141,238,255,.2)" : C.line}`, borderRadius: 26, padding: "26px 32px", boxShadow: dark ? "0 40px 80px -30px rgba(0,0,0,.8)" : "0 40px 80px -36px rgba(7,82,119,.45)", ...style }}>{children}</div>;
}

export const QUESTION = "My mug arrived broken.";
export const GENERIC = "I can help with that. Please check your account settings or contact the support team for more details.";
export const TUNED = "So sorry it arrived broken! Reply with a photo of the damage and tell us if you'd like a replacement or a refund. You don't need to send it back.";

/** One question and one answer, as in the product's chat. */
export function Chat({ label, answer, good, dark, at = 0.5, answerAt = 2, width = 700 }: { label: string; answer: string; good?: boolean; dark?: boolean; at?: number; answerAt?: number; width?: number }) {
  const f = useF();
  const b = useBeat();
  const typed = answer.slice(0, Math.max(0, Math.floor((f - b(answerAt) - 3) * 3.4)));
  return (
    <div style={{ width, display: "flex", flexDirection: "column", gap: 18, fontSize: 32, lineHeight: 1.38, textAlign: "left" }}>
      <In at={at} style={{ alignSelf: "flex-end" }}>
        <div style={{ background: C.brand, color: "#fff", borderRadius: "26px 26px 6px 26px", padding: "18px 28px", fontWeight: 500 }}>{QUESTION}</div>
      </In>
      <In at={answerAt}>
        <Glass dark={dark} style={{ borderRadius: "26px 26px 26px 6px", ...(good ? { borderColor: "rgba(34,192,106,.6)" } : {}) }}>
          <div style={{ fontSize: 24, fontWeight: 650, color: good ? (dark ? "#4ade80" : C.good) : dark ? "#93a5ba" : C.ink3, marginBottom: 8 }}>{label}</div>
          {/* The full answer holds the box open while it is typed. */}
          <div style={{ display: "grid" }}>
            <span style={{ gridArea: "1/1", visibility: "hidden" }}>{answer}</span>
            <span style={{ gridArea: "1/1" }}>{typed}</span>
          </div>
        </Glass>
      </In>
    </div>
  );
}

/** The one line that changes. */
export function CodeLine({ at = 1.5, width = 760 }: { at?: number; width?: number }) {
  const f = useF();
  const b = useBeat();
  const on = ramp(f, b(at + 1.5), b(at + 2.5));
  const row = (text: string, hot = false) => <div style={{ padding: "7px 14px", borderRadius: 10, whiteSpace: "pre", background: hot ? `rgba(34,195,230,${0.22 * on})` : undefined, color: hot ? "#eafcff" : "#9fb2c8" }}>{text}</div>;
  return (
    <In at={at}>
      <div style={{ width, background: "#0b1626", borderRadius: 24, padding: "24px 22px", fontFamily: MONO, fontSize: 25, boxShadow: "0 44px 80px -34px rgba(7,40,70,.8)" }}>
        {row("client = OpenAI(")}
        {row(`  base_url="https://${SITE}/v1",`, true)}
        {row("  api_key=NEOLABS_KEY,")}
        {row(")")}
      </div>
    </In>
  );
}

/** A labelled number, for the live readouts. */
export function Stat({ label, children, dark, width }: { label: string; children: React.ReactNode; dark?: boolean; width?: number }) {
  return (
    <Glass dark={dark} style={{ padding: "18px 26px", borderRadius: 20, width }}>
      <div style={{ fontSize: 23, color: dark ? "#93a5ba" : C.ink3 }}>{label}</div>
      <div style={{ fontSize: 44, fontWeight: 650, letterSpacing: "-.02em", fontVariantNumeric: "tabular-nums" }}>{children}</div>
    </Glass>
  );
}

/** Before and after, from the real run. */
export function Score({ dark, a = 1.5, b: until = 5, size = 170 }: { dark?: boolean; a?: number; b?: number; size?: number }) {
  const b = useBeat();
  return (
    <div style={{ display: "flex", alignItems: "baseline", gap: 34, fontWeight: 700, letterSpacing: "-.04em", fontVariantNumeric: "tabular-nums" }}>
      <span style={{ fontSize: size * 0.62, color: dark ? "#8497ae" : C.ink3 }}>20%</span>
      <span style={{ fontSize: size * 0.45, color: dark ? "#5f7389" : C.ink3 }}>to</span>
      <span style={{ fontSize: size, color: dark ? "#6ff2ff" : C.brand }}>
        <Count from={20} to={63} a={b(a)} b={b(until)} fmt={(v) => `${Math.round(v)}%`} />
      </span>
    </div>
  );
}

/** The last words of every film: name, promise, address. */
export function End({ line, dark, at = 2 }: { line: string; dark?: boolean; at?: number }) {
  const f = useF();
  const b = useBeat();
  const url = sp(f, b(at + 2.5), 15, 140);
  return (
    <Block place="bottom" out={0} gap={30}>
      <In at={at}>
        <Wordmark size={104} logo={false} ink={dark ? "#fff" : C.ink} accent={dark ? C.cyan : C.brand} />
      </In>
      <In at={at + 1}>
        <div style={{ fontSize: 46, fontWeight: 480, color: dark ? "#c7d3e2" : C.ink2 }}>{line}</div>
      </In>
      <div style={{ transform: `scale(${url})`, opacity: Math.min(1, url), background: GRADIENT, color: "#fff", borderRadius: 999, padding: "20px 48px", fontSize: 38, fontWeight: 620, boxShadow: "0 26px 54px -20px rgba(11,129,183,.85)" }}>{SITE}</div>
    </Block>
  );
}
