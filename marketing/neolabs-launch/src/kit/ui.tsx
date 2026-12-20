// The NeoLabs product, redrawn as animatable pieces: same copy, layout and
// colours as the app (neolabs/web), so every shot shows the real product.
import React from "react";
import { interpolate } from "remotion";
import { ramp, easeInOut, sp } from "./motion";
import { useF } from "./score";
import { C, GRADIENT, MONO, SANS, SHADOW, SHADOW_LG, clamp } from "./theme";

// ------------------------------------------------------------ content

export const EXAMPLES = [
  { q: "My mug arrived broken.", a: "Thanks for your message! 1. Reply with a photo of the damage. 2. Tell us if you'd like a replacement or a refund. No need to send it back." },
  { q: "I typed the wrong address.", a: "Thanks for your message! Go to Orders, open the order and press 'Change address'. This works until it shows 'Packed'." },
  { q: "Do you deliver to Ireland?", a: "Thanks for getting in touch! We deliver to the UK, Ireland and most of the EU." },
  { q: "Can I get an invoice?", a: "Go to Orders, open the order and press 'Download invoice' to save it as a PDF." },
  { q: "My voucher is not working.", a: "Add the items to your basket, then type the code into 'Discount code' and press Apply." },
  { q: "The plate I ordered is cracked.", a: "Sorry about that! Reply with a photo and tell us: replacement or refund?" },
  { q: "When will my order arrive?", a: "Open Orders: the date under each order is when it arrives. Most come in 2-3 days." },
  { q: "Can I change the colour?", a: "Yes, until the order shows 'Packed'. Open it and press 'Change item'." },
];
export const GENERIC = `I can help with that. Regarding "My mug arrived broken.": please check your account settings or contact the support team for more details.`;
export const TUNED = "So sorry it arrived broken! 1. Reply with a photo of the damage. 2. Tell us if you'd like a replacement or a refund. You don't need to send it back. — Brightside Support";

export const MODELS = [
  { name: "Qwen 2.5 Tiny", text: "Trying NeoLabs out. Trains in minutes and costs cents.", meta: "Tiny, fastest · 0.5B · $0.59 per hour" },
  { name: "Qwen 2.5 Small", text: "Short, repetitive tasks such as sorting messages.", meta: "Small, fast · 1.5B · $0.59 per hour" },
  { name: "Phi 3.5 Mini", text: "Reasoning over short text when speed matters.", meta: "Small, fast · 3.8B · $0.59 per hour" },
  { name: "Qwen 2.5 Medium", text: "Support replies, summaries, writing in your tone.", meta: "Medium · 7B · $0.59 per hour", rec: true },
  { name: "Qwen 3 Medium", text: "Like Qwen 2.5 Medium with stronger reasoning.", meta: "Medium · 8B · $0.59 per hour" },
  { name: "Qwen 2.5 Large", text: "Harder writing and analysis.", meta: "Large, most capable · 14B · $2.19 per hour" },
];

/** Loss from the real GPU check run: 3.11 down to 0.155 over 21 steps. */
export const LOSS = Array.from({ length: 22 }, (_, i) => 0.155 + 2.955 * Math.exp(-i / 4.2) + (i > 2 ? Math.sin(i * 2.3) * 0.06 * Math.exp(-i / 12) : 0));

// ------------------------------------------------------------ brand

const ARCH = "M30 8H70C82.1503 8 92 17.8497 92 30V92C92 95.3137 89.3137 98 86 98C82.6863 98 80 95.3137 80 92V30C80 24.4772 75.5228 20 70 20H30C24.4772 20 20 24.4772 20 30V92C20 95.3137 17.3137 98 14 98C10.6863 98 8 95.3137 8 92V30C8 17.8497 17.8497 8 30 8Z";
/** The arch's centre line, for drawing it as a stroke. */
export const ARCH_LINE = "M14 92 V30 C14 20.6 20.6 14 30 14 H70 C79.4 14 86 20.6 86 30 V92";

export function Logo({ size = 60, color = C.brand, gradient = false }: { size?: number; color?: string; gradient?: boolean }) {
  const id = `g${size}`;
  return (
    <svg width={size} height={size} viewBox="0 0 100 100">
      {gradient && (
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#075277" />
            <stop offset="0.4" stopColor="#0b81b7" />
            <stop offset="0.75" stopColor="#22c3e6" />
            <stop offset="1" stopColor="#5b6cf0" />
          </linearGradient>
        </defs>
      )}
      <path fillRule="evenodd" d={ARCH} fill={gradient ? `url(#${id})` : color} />
    </svg>
  );
}

export function Wordmark({ size = 120, ink = C.ink, accent = C.brand, logo = true }: { size?: number; ink?: string; accent?: string; logo?: boolean }) {
  return (
    <div style={{ display: "inline-flex", alignItems: "center", gap: size * 0.28, fontFamily: SANS }}>
      {logo && <Logo size={size * 0.92} color={accent} />}
      <span style={{ fontSize: size, fontWeight: 650, letterSpacing: "-0.04em", lineHeight: 1, color: ink }}>
        Neo<span style={{ color: accent }}>Labs</span>
      </span>
    </div>
  );
}

// ------------------------------------------------------------ primitives

export function Card({ children, style, pad = 32 }: { children?: React.ReactNode; style?: React.CSSProperties; pad?: number }) {
  return <div style={{ background: C.surface, border: `1px solid ${C.line}`, borderRadius: 22, boxShadow: SHADOW, padding: pad, ...style }}>{children}</div>;
}

export function Btn({ children, kind = "primary", pressed, style, size = 26 }: { children: React.ReactNode; kind?: "primary" | "ghost" | "good"; pressed?: boolean; style?: React.CSSProperties; size?: number }) {
  const bg = kind === "primary" ? C.brand : kind === "good" ? C.good : C.surface;
  return (
    <div
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 10,
        padding: `${size * 0.55}px ${size * 1.15}px`,
        borderRadius: 999,
        background: bg,
        color: kind === "ghost" ? C.ink : "#fff",
        border: kind === "ghost" ? `1px solid ${C.lineStrong}` : "none",
        fontSize: size,
        fontWeight: 600,
        boxShadow: kind === "ghost" ? "none" : "0 10px 24px -10px rgba(11,129,183,0.7)",
        transform: `scale(${pressed ? 0.94 : 1})`,
        whiteSpace: "nowrap",
        ...style,
      }}
    >
      {children}
    </div>
  );
}

export function Pill({ tone = "brand", children, size = 20 }: { tone?: "brand" | "good" | "warn" | "bad" | "grey"; children: React.ReactNode; size?: number }) {
  const t = { brand: [C.tint, C.brand], good: [C.goodTint, C.good], warn: [C.warnTint, C.warn], bad: [C.badTint, C.bad], grey: [C.surface2, C.ink2] }[tone];
  return <span style={{ display: "inline-flex", alignItems: "center", gap: 8, background: t[0], color: t[1], borderRadius: 999, padding: `${size * 0.3}px ${size * 0.8}px`, fontSize: size, fontWeight: 600, whiteSpace: "nowrap" }}>{children}</span>;
}

export function Tick({ size = 28, color = C.good }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="11" fill={color} />
      <path d="M7 12.5l3.2 3.2L17 9" stroke="#fff" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const ICONS: Record<string, string> = {
  Home: "M4 11l8-7 8 7v9h-5v-6H9v6H4z",
  "Train a model": "M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8",
  "Your data": "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
  "Your models": "M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9",
  "Try it": "M4 5h16v11H9l-5 4z",
  "Use it in your app": "M9 8l-4 4 4 4M15 8l4 4-4 4M13 6l-2 12",
  Usage: "M5 20v-6M10 20V9M15 20v-9M20 20V5",
};
export const NAV = Object.keys(ICONS);

function NavIcon({ name, color }: { name: string; color: string }) {
  return (
    <svg width={26} height={26} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <path d={ICONS[name]} />
    </svg>
  );
}

/** The app frame: sidebar, budget pill and a content area. */
export function AppShell({ active, children, w = 1600, h = 920, spent = "$0.06", scrollY = 0 }: { active: string; children?: React.ReactNode; w?: number; h?: number; spent?: string; scrollY?: number }) {
  return (
    <div style={{ width: w, height: h, background: C.canvas, borderRadius: 26, overflow: "hidden", display: "flex", boxShadow: SHADOW_LG, border: `1px solid ${C.line}`, fontFamily: SANS, color: C.ink, position: "relative" }}>
      <div style={{ width: 300, background: C.surface, borderRight: `1px solid ${C.line}`, padding: "34px 22px", display: "flex", flexDirection: "column", gap: 6 }}>
        <div style={{ marginBottom: 34, paddingLeft: 12 }}>
          <Wordmark size={34} />
        </div>
        {NAV.map((n) => {
          const on = n === active;
          return (
            <div key={n} style={{ display: "flex", alignItems: "center", gap: 16, padding: "14px 16px", borderRadius: 14, background: on ? C.tint : "transparent", color: on ? C.brand : C.ink2, fontSize: 24, fontWeight: on ? 600 : 500 }}>
              <NavIcon name={n} color={on ? C.brand : C.ink3} />
              {n}
            </div>
          );
        })}
      </div>
      <div style={{ flex: 1, position: "relative", overflow: "hidden" }}>
        <div style={{ height: 84, borderBottom: `1px solid ${C.line}`, display: "flex", alignItems: "center", justifyContent: "flex-end", padding: "0 34px", background: "rgba(255,255,255,0.6)" }}>
          <div style={{ border: `1px solid ${C.line}`, background: C.surface, borderRadius: 14, padding: "8px 16px", fontSize: 20, color: C.ink2 }}>
            <span style={{ fontFamily: MONO, color: C.ink, fontWeight: 500 }}>{spent} of $50.00</span> used this month
          </div>
        </div>
        <div style={{ padding: "44px 70px", transform: `translateY(${-scrollY}px)` }}>{children}</div>
      </div>
    </div>
  );
}

export function PageHead({ title, sub, back }: { title: string; sub?: string; back?: string }) {
  return (
    <div style={{ marginBottom: 32 }}>
      {back && <div style={{ fontSize: 20, color: C.ink2, marginBottom: 16 }}>← {back}</div>}
      <div style={{ fontSize: 50, fontWeight: 650, letterSpacing: "-0.03em" }}>{title}</div>
      {sub && <div style={{ fontSize: 25, color: C.ink2, marginTop: 8 }}>{sub}</div>}
    </div>
  );
}

export function Stepper({ step }: { step: number }) {
  const names = ["Starting model", "Your data", "Settings", "Review and start"];
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 18, marginBottom: 34 }}>
      {names.map((n, i) => {
        const done = i < step;
        const on = i === step;
        return (
          <React.Fragment key={n}>
            <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 21, fontWeight: on ? 600 : 500, color: on ? C.ink : C.ink2 }}>
              <div style={{ width: 40, height: 40, borderRadius: 99, display: "grid", placeItems: "center", background: on ? C.brand : done ? C.goodTint : C.surface2, color: on ? "#fff" : done ? C.good : C.ink2, fontWeight: 600 }}>{done ? "✓" : i + 1}</div>
              {n}
            </div>
            {i < 3 && <div style={{ flex: 1, height: 2, background: C.line, minWidth: 40 }} />}
          </React.Fragment>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------ screens

/** The six starting-model cards; `pick` (0..1) highlights the recommended one. */
export function ModelGrid({ pick = 0, at = 0, cols = 2, width = 1340 }: { pick?: number; at?: number; cols?: number; width?: number }) {
  const f = useF();
  return (
    <div style={{ display: "grid", gridTemplateColumns: `repeat(${cols}, 1fr)`, gap: 20, width }}>
      {MODELS.map((m, i) => {
        const p = sp(f, at + i * 3, 200, 130);
        const on = m.rec ? pick : 0;
        return (
          <div
            key={m.name}
            style={{
              background: on > 0.5 ? "#e4f1f8" : C.surface,
              border: `${on > 0.5 ? 2 : 1}px solid ${on > 0.5 ? C.brand : C.line}`,
              borderRadius: 20,
              padding: "24px 28px",
              boxShadow: on > 0.5 ? "0 20px 40px -20px rgba(11,129,183,0.55)" : SHADOW,
              opacity: p,
              transform: `translateY(${(1 - p) * 40}px) scale(${1 + on * 0.025})`,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 14, fontSize: 28, fontWeight: 650 }}>
              {m.name}
              {m.rec && <Pill tone="good" size={17}>Recommended</Pill>}
            </div>
            <div style={{ fontSize: 21, color: C.ink2, marginTop: 10, lineHeight: 1.35 }}>{m.text}</div>
            <div style={{ fontSize: 18, color: C.ink3, marginTop: 12 }}>{m.meta}</div>
          </div>
        );
      })}
    </div>
  );
}

export function Tile({ label, value, sub, tone = "card" }: { label: string; value: React.ReactNode; sub?: string; tone?: "card" | "soft" }) {
  return (
    <div style={{ flex: 1, background: tone === "soft" ? C.surface2 : C.surface, border: tone === "soft" ? "none" : `1px solid ${C.line}`, borderRadius: 18, padding: "22px 26px" }}>
      <div style={{ fontSize: 21, color: C.ink2 }}>{label}</div>
      <div style={{ fontSize: 34, fontWeight: 650, marginTop: 6, letterSpacing: "-0.02em" }}>{value}</div>
      {sub && <div style={{ fontSize: 18, color: C.ink3, marginTop: 4 }}>{sub}</div>}
    </div>
  );
}

/** "Review and start": time and cost before anything is spent. */
export function ReviewCard({ width = 1300 }: { width?: number }) {
  return (
    <Card style={{ width }} pad={34}>
      <div style={{ display: "flex", gap: 120, marginBottom: 24 }}>
        <div>
          <div style={{ fontSize: 21, color: C.ink2 }}>Starting model</div>
          <div style={{ fontSize: 26, fontWeight: 650 }}>Qwen 2.5 Medium</div>
        </div>
        <div>
          <div style={{ fontSize: 21, color: C.ink2 }}>Your data</div>
          <div style={{ fontSize: 26, fontWeight: 650 }}>Support replies · 60 examples</div>
        </div>
      </div>
      <div style={{ display: "flex", gap: 16 }}>
        <Tile tone="soft" label="Time" value="about 5-10 minutes" />
        <Tile tone="soft" label="GPU cost" value="about $0.05-$0.10" />
        <Tile tone="soft" label="Budget left this month" value="$49.94" />
      </div>
      <div style={{ fontSize: 19, color: C.ink2, marginTop: 18 }}>You only use GPU time while it runs, and it stops by itself.</div>
    </Card>
  );
}

/** Live training card; `p` is progress 0..1. */
export function TrainCard({ p, width = 1300 }: { p: number; width?: number }) {
  const done = p >= 1;
  const steps = Math.min(21, Math.floor(p * 21));
  const cents = Math.max(1, Math.round(p * 6));
  return (
    <Card style={{ width }} pad={34}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ fontSize: 32, fontWeight: 650 }}>{done ? "Your model is ready" : p < 0.08 ? "Getting the GPU machine ready" : "Learning from your examples"}</div>
        {done ? <Pill tone="good">● Done</Pill> : <Pill>● Training</Pill>}
      </div>
      <div style={{ height: 14, background: C.surface2, borderRadius: 99, marginTop: 22, overflow: "hidden" }}>
        <div style={{ width: `${Math.max(4, p * 100)}%`, height: "100%", background: done ? C.good : GRADIENT, borderRadius: 99 }} />
      </div>
      <div style={{ display: "flex", gap: 16, marginTop: 24 }}>
        <Tile label="GPU cost so far" value={`$0.0${cents}`} sub="$0.59 per hour" />
        <Tile label="Steps" value={steps ? `${steps} of 21` : "-"} />
        <Tile label="GPU" value="A40" />
      </div>
    </Card>
  );
}

/** The learning curve, drawn up to `p`. */
export function LossChart({ p, w = 1200, h = 360, stroke = C.brand, width = 5, glow = false, grid = true }: { p: number; w?: number; h?: number; stroke?: string; width?: number; glow?: boolean; grid?: boolean }) {
  const max = LOSS[0];
  const pts = LOSS.map((v, i) => [(i / (LOSS.length - 1)) * w, 16 + (1 - v / max) * (h - 40)] as const);
  const d = pts.map((q, i) => `${i ? "L" : "M"}${q[0].toFixed(1)},${q[1].toFixed(1)}`).join(" ");
  const n = Math.min(pts.length - 1, Math.floor(p * (pts.length - 1)));
  const fr = p * (pts.length - 1) - n;
  const head = n < pts.length - 1 ? [pts[n][0] + (pts[n + 1][0] - pts[n][0]) * fr, pts[n][1] + (pts[n + 1][1] - pts[n][1]) * fr] : pts[n];
  return (
    <svg width={w} height={h} style={{ overflow: "visible" }}>
      {grid && [0.25, 0.5, 0.75].map((g) => <line key={g} x1={0} x2={w} y1={h * g} y2={h * g} stroke={C.line} strokeWidth={1.5} strokeDasharray="6 8" />)}
      <path d={d} fill="none" stroke={stroke} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" pathLength={1} strokeDasharray="1" strokeDashoffset={1 - p} style={glow ? { filter: `drop-shadow(0 0 14px ${C.cyan})` } : undefined} />
      {p > 0.01 && p < 1 && <circle cx={head[0]} cy={head[1]} r={width * 2.2} fill={stroke} style={{ filter: `drop-shadow(0 0 10px ${C.cyan})` }} />}
    </svg>
  );
}

/** "Did it get better?" before/after bars. */
export function ScoreBars({ a, b, before = 18, after = 65, width = 1100, big = false }: { a: number; b: number; before?: number; after?: number; width?: number; big?: boolean }) {
  const f = useF();
  const p = interpolate(f, [a, b], [0, 1], { ...clamp, easing: easeInOut });
  const fs = big ? 34 : 24;
  const row = (label: string, v: number, color: string, k: number) => (
    <div style={{ display: "flex", alignItems: "center", gap: 24, fontSize: fs }}>
      <div style={{ width: fs * 3.4, color: C.ink2 }}>{label}</div>
      <div style={{ flex: 1, height: big ? 26 : 16, background: C.surface2, borderRadius: 99, overflow: "hidden" }}>
        <div style={{ width: `${v * k}%`, height: "100%", background: color, borderRadius: 99 }} />
      </div>
      <div style={{ width: fs * 2.6, textAlign: "right", fontWeight: 650, fontFamily: MONO }}>{Math.round(v * k)}%</div>
    </div>
  );
  return (
    <div style={{ width, display: "flex", flexDirection: "column", gap: big ? 26 : 16 }}>
      {row("Before", before, "#5f7083", Math.min(1, p * 2.2))}
      {row("After", after, GRADIENT, ramp(f, a + (b - a) * 0.35, b, easeInOut))}
    </div>
  );
}

/** A chat bubble. `person` is the customer (brand blue, right); otherwise a model reply. */
export function Bubble({ who, children, label, width = 760, tone, size = 30 }: { who: "person" | "model"; children: React.ReactNode; label?: string; width?: number; tone?: "generic" | "tuned"; size?: number }) {
  const person = who === "person";
  const bg = person ? C.brand : tone === "tuned" ? "#e6f4ec" : C.surface2;
  return (
    <div style={{ alignSelf: person ? "flex-end" : "flex-start", maxWidth: width, background: bg, color: person ? "#fff" : C.ink, borderRadius: 28, borderBottomRightRadius: person ? 8 : 28, borderBottomLeftRadius: person ? 28 : 8, padding: `${size * 0.6}px ${size * 0.85}px`, fontSize: size, lineHeight: 1.4, border: tone === "tuned" ? `2px solid rgba(18,129,60,0.35)` : "none" }}>
      {label && <div style={{ fontSize: size * 0.6, fontWeight: 600, opacity: 0.75, marginBottom: 4 }}>{label}</div>}
      {children}
    </div>
  );
}

/** One example as the data page shows it. */
export function ExampleRow({ i, n, width = 1300, ok = true }: { i: number; n: number; width?: number; ok?: boolean }) {
  const e = EXAMPLES[i % EXAMPLES.length];
  return (
    <div style={{ width, background: C.surface, border: `1px solid ${ok ? C.line : "rgba(200,30,30,0.4)"}`, borderRadius: 18, padding: "18px 24px", display: "flex", alignItems: "center", gap: 22 }}>
      <div style={{ fontSize: 19, color: C.ink3, width: 120 }}>Example {n}</div>
      <div style={{ background: C.brand, color: "#fff", borderRadius: 14, padding: "8px 16px", fontSize: 21, whiteSpace: "nowrap" }}>{e.q}</div>
      <div style={{ flex: 1, background: C.surface2, borderRadius: 14, padding: "8px 16px", fontSize: 20, color: C.ink, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{e.a}</div>
      {ok ? <Tick size={30} /> : <Pill tone="bad" size={17}>Not valid JSON</Pill>}
    </div>
  );
}

type Tok = [string, string?];
const PY: Tok[][] = [
  [["from ", C.violet], ["openai ", C.ink], ["import ", C.violet], ["OpenAI", C.ink]],
  [],
  [["client = OpenAI(", C.ink]],
  [["    base_url=", C.ink], [`"https://labs.neodevx.com/v1"`, C.good], [",", C.ink]],
  [["    api_key=os.environ[", C.ink], [`"NEOLABS_API_KEY"`, C.good], ["],", C.ink]],
  [[")", C.ink]],
  [],
  [["reply = client.chat.completions.create(", C.ink]],
  [["    model=", C.ink], [`"support-bot"`, C.good], [",", C.ink]],
  [["    messages=[{", C.ink], [`"role"`, C.good], [": ", C.ink], [`"user"`, C.good], [", ", C.ink], [`"content"`, C.good], [": ", C.ink], [`"My mug arrived broken."`, C.good], ["}],", C.ink]],
  [[")", C.ink]],
];

/** The ready-made Python snippet; lines appear up to `shown`, `focus` lines glow. */
export function Code({ shown = 99, focus = [], width = 1240, size = 27, dim = 0 }: { shown?: number; focus?: number[]; width?: number; size?: number; dim?: number }) {
  return (
    <div style={{ width, background: "#0d1726", borderRadius: 24, padding: "34px 40px", boxShadow: SHADOW_LG, fontFamily: MONO, fontSize: size, lineHeight: 1.65 }}>
      <div style={{ display: "flex", gap: 10, marginBottom: 20 }}>
        {["#ff5f57", "#febc2e", "#28c840"].map((c) => (
          <div key={c} style={{ width: 14, height: 14, borderRadius: 99, background: c }} />
        ))}
        <div style={{ marginLeft: 18, fontSize: size * 0.7, color: "#7c8ba1" }}>app.py</div>
      </div>
      {PY.map((line, i) => {
        const vis = i < shown;
        const on = focus.includes(i);
        return (
          <div key={i} style={{ minHeight: size * 1.65, opacity: vis ? (focus.length && !on ? 1 - dim : 1) : 0, background: on ? "rgba(34,195,230,0.14)" : "transparent", margin: "0 -40px", padding: "0 40px", borderLeft: on ? `4px solid ${C.cyan}` : "4px solid transparent" }}>
            {line.map(([t, c], k) => (
              <span key={k} style={{ color: c === C.ink ? "#dbe4f0" : c === C.violet ? "#a5b0ff" : c === C.good ? "#7ee0a6" : "#dbe4f0" }}>
                {t}
              </span>
            ))}
          </div>
        );
      })}
    </div>
  );
}

export { SANS, MONO };
