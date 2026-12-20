// Film 2 "Examples in, a model out": art-directed and calm. A field of the
// team's real answers floats in depth, streams into the NeoLabs arch, and
// comes back out as a model: a glowing learning curve, before and after, and
// one changed address in the code. On "Future Technology" (80 bpm).
import React from "react";
import { AbsoluteFill, interpolate } from "remotion";
import { Appear, Backdrop, Cam, Headline, easeInOut, ramp, rand, sp } from "../kit/motion";
import { makeFilm, useBeat, useF, useScene } from "../kit/score";
import { C, GRADIENT, MONO, clamp } from "../kit/theme";
import { Bubble, EXAMPLES, GENERIC, LOSS, LossChart, Logo, Pill, TUNED, Wordmark } from "../kit/ui";
import { EndCard } from "./shared";

const FIELD = Array.from({ length: 30 }, (_, i) => ({
  e: EXAMPLES[i % EXAMPLES.length],
  x: (rand(i, 1) - 0.5) * 2600,
  y: (rand(i, 2) - 0.5) * 1500,
  z: -2600 + rand(i, 3) * 2400,
  r: (rand(i, 4) - 0.5) * 14,
}));

function MiniCard({ i }: { i: number }) {
  const e = FIELD[i].e;
  return (
    <div style={{ width: 520, background: "#fff", borderRadius: 24, padding: "20px 24px", boxShadow: "0 30px 60px -30px rgba(7,82,119,0.35)", border: `1px solid ${C.line}`, display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ alignSelf: "flex-end", background: C.brand, color: "#fff", borderRadius: 16, padding: "8px 16px", fontSize: 22 }}>{e.q}</div>
      <div style={{ alignSelf: "flex-start", background: C.surface2, borderRadius: 16, padding: "8px 16px", fontSize: 20, color: C.ink, lineHeight: 1.35 }}>{e.a}</div>
    </div>
  );
}

/** The field; `suck` (0..1) pulls every card into the centre. */
function Field({ drift, suck = 0 }: { drift: number; suck?: number }) {
  return (
    <AbsoluteFill style={{ perspective: 1400, perspectiveOrigin: "50% 50%" }}>
      {FIELD.map((c, i) => {
        const order = rand(i, 9);
        const s = interpolate(suck, [order * 0.5, order * 0.5 + 0.5], [0, 1], { ...clamp, easing: easeInOut });
        const z = c.z + drift * 900;
        const x = c.x * (1 - s);
        const y = c.y * (1 - s);
        const zz = z * (1 - s) - 400 * s;
        const o = interpolate(zz, [-2600, -1800, 200, 500], [0, 1, 1, 0], clamp) * (1 - s * s);
        return (
          <div key={i} style={{ position: "absolute", left: 960 - 260, top: 540 - 90, transform: `translate3d(${x}px, ${y}px, ${zz}px) rotate(${c.r * (1 - s)}deg) scale(${1 - s * 0.6})`, opacity: o, filter: zz < -1500 ? `blur(${Math.min(6, (-1500 - zz) / 150)}px)` : undefined }}>
            <MiniCard i={i} />
          </div>
        );
      })}
    </AbsoluteFill>
  );
}

function Cloud() {
  const f = useF();
  const b = useBeat();
  const { dur } = useScene();
  return (
    <Backdrop kind="light">
      <Field drift={f / dur} />
      <AbsoluteFill style={{ display: "grid", placeItems: "center" }}>
        <div style={{ background: "rgba(255,255,255,0.75)", padding: "34px 60px", borderRadius: 40, backdropFilter: "blur(10px)", opacity: ramp(f, b(1.5), b(2.5)) }}>
          <Headline lines={[["Your", "team", "already", "knows"], [{ t: "the", grad: true }, { t: "answers.", grad: true }]]} size={112} at={b(1.5)} stagger={5} />
        </div>
      </AbsoluteFill>
    </Backdrop>
  );
}

function Stream() {
  const f = useF();
  const b = useBeat();
  const { dur } = useScene();
  const suck = interpolate(f, [b(1), b(7)], [0, 1], clamp);
  const grow = sp(f, b(2), 30, 60);
  return (
    <Backdrop kind="light" glow={1 + suck}>
      <Field drift={1 + f / dur} suck={suck} />
      <AbsoluteFill style={{ display: "grid", placeItems: "center" }}>
        <div style={{ transform: `scale(${0.3 + grow * 0.7 + suck * 0.15})`, filter: `drop-shadow(0 0 ${20 + suck * 60}px rgba(34,195,230,0.6))` }}>
          <Logo size={300} gradient />
        </div>
      </AbsoluteFill>
      <div style={{ position: "absolute", bottom: 150, width: "100%", textAlign: "center" }}>
        <Appear at={b(3)}>
          <div style={{ fontSize: 46, color: C.ink2, fontWeight: 500 }}>NeoLabs learns them, all of them.</div>
        </Appear>
      </div>
    </Backdrop>
  );
}

function Name() {
  const f = useF();
  const b = useBeat();
  const p = sp(f, 0, 16, 120);
  return (
    <Backdrop kind="light" glow={1.6}>
      <Cam zoom={[1, 1.05]}>
        <AbsoluteFill style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 44 }}>
          <div style={{ transform: `scale(${0.8 + p * 0.2})`, opacity: p }}>
            <Wordmark size={200} />
          </div>
          <Headline lines={[["Your", "own", "AI", "model,", "trained", "on", "your", "examples."], [{ t: "No", color: C.ink2 }, { t: "training", color: C.ink2 }, { t: "code.", color: C.ink2 }]]} size={60} weight={500} at={b(1.5)} stagger={3} />
        </AbsoluteFill>
      </Cam>
    </Backdrop>
  );
}

function Curve() {
  const f = useF();
  const b = useBeat();
  const p = interpolate(f, [b(0.5), b(7)], [0, 1], { ...clamp, easing: easeInOut });
  const step = Math.min(21, Math.round(p * 21));
  const loss = LOSS[Math.min(21, Math.round(p * 21))];
  return (
    <Backdrop kind="night" glow={1.3}>
      <Cam zoom={[1.06, 1]} x={[40, -40]}>
        <div style={{ position: "absolute", left: 120, top: 120 }}>
          <Headline lines={[["Learning,"], [{ t: "step", grad: true }, { t: "by", grad: true }, { t: "step.", grad: true }]]} size={96} align="left" color={C.nightInk} at={2} stagger={4} />
        </div>
        <div style={{ position: "absolute", right: 140, top: 140, textAlign: "right", fontFamily: MONO, color: "#a3b0c4" }}>
          <div style={{ fontSize: 30 }}>step</div>
          <div style={{ fontSize: 96, color: C.nightInk }}>{String(step).padStart(2, "0")}<span style={{ color: "#5f7083" }}>/21</span></div>
          <div style={{ fontSize: 30, marginTop: 10 }}>loss {loss.toFixed(2)}</div>
        </div>
        <div style={{ position: "absolute", left: 120, top: 430 }}>
          <LossChart p={p} w={1680} h={520} stroke={C.cyan} width={8} glow grid={false} />
        </div>
      </Cam>
    </Backdrop>
  );
}

function Panel({ big, line, at, i }: { big: string; line: string; at: number; i: number }) {
  const f = useF();
  const p = sp(f, at, 18, 130);
  return (
    <div style={{ flex: 1, background: "#fff", borderRadius: 36, padding: "60px 48px", boxShadow: "0 40px 80px -40px rgba(7,82,119,0.35)", border: `1px solid ${C.line}`, transform: `translateY(${(1 - p) * 120}px) rotate(${(1 - p) * (i - 1) * 4}deg)`, opacity: Math.min(1, p * 1.4) }}>
      <div style={{ fontSize: 150, fontWeight: 700, letterSpacing: "-0.05em", lineHeight: 1, backgroundImage: GRADIENT, WebkitBackgroundClip: "text", backgroundClip: "text", color: "transparent", paddingBottom: 10 }}>{big}</div>
      <div style={{ fontSize: 38, color: C.ink2, marginTop: 20, lineHeight: 1.3 }}>{line}</div>
    </div>
  );
}

function Triptych() {
  const b = useBeat();
  return (
    <Backdrop kind="light">
      <Cam zoom={[1.03, 1]}>
        <AbsoluteFill style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: 40, padding: "0 110px" }}>
          <Panel i={0} big="Minutes" line="not weeks, from examples to a working model." at={b(0.5)} />
          <Panel i={1} big="Cents" line="and you see the price before anything starts." at={b(2.5)} />
          <Panel i={2} big="Zero" line="lines of training code. Every step in plain words." at={b(4.5)} />
        </AbsoluteFill>
      </Cam>
    </Backdrop>
  );
}

function BeforeAfter() {
  const f = useF();
  const b = useBeat();
  const split = interpolate(f, [b(2), b(4)], [1, 0.5], { ...clamp, easing: easeInOut });
  return (
    <Backdrop kind="white">
      <AbsoluteFill style={{ clipPath: `inset(0 ${(1 - split) * 100}% 0 0)`, background: "#eef2f7" }}>
        <div style={{ position: "absolute", left: 140, top: 230, width: 680, display: "flex", flexDirection: "column", gap: 26 }}>
          <Pill tone="grey" size={30}>Before</Pill>
          <Bubble who="model" size={34} width={680}>{GENERIC}</Bubble>
          <div style={{ fontSize: 120, fontWeight: 700, color: "#7c8ba1", fontFamily: MONO }}>18%</div>
        </div>
      </AbsoluteFill>
      <AbsoluteFill style={{ clipPath: `inset(0 0 0 ${split * 100}%)`, background: "#f2faf5" }}>
        <div style={{ position: "absolute", left: 1100, top: 230, width: 680, display: "flex", flexDirection: "column", gap: 26 }}>
          <Pill tone="good" size={30}>After NeoLabs</Pill>
          <Bubble who="model" tone="tuned" size={34} width={680}>{TUNED}</Bubble>
          <div style={{ fontSize: 120, fontWeight: 700, color: C.good, fontFamily: MONO }}>65%</div>
        </div>
      </AbsoluteFill>
      <div style={{ position: "absolute", top: 0, bottom: 0, left: split * 1920 - 3, width: 6, background: GRADIENT }} />
      <div style={{ position: "absolute", bottom: 90, width: "100%", textAlign: "center" }}>
        <Appear at={b(5)}>
          <div style={{ fontSize: 34, color: C.ink2 }}>Answers matching your team's, tested on questions it never saw.</div>
        </Appear>
      </div>
    </Backdrop>
  );
}

function scramble(from: string, to: string, p: number, seed: number) {
  const chars = "abcdefghijklmnopqrstuvwxyz.-";
  const n = Math.max(from.length, to.length);
  let out = "";
  for (let i = 0; i < n; i++) {
    const t = (i / n) * 0.6;
    if (p < t) out += from[i] ?? "";
    else if (p > t + 0.4) out += to[i] ?? "";
    else out += chars[Math.floor(rand(i, seed) * chars.length)];
  }
  return out;
}

function OneAddress() {
  const f = useF();
  const b = useBeat();
  const p = ramp(f, b(3), b(5), easeInOut);
  const host = scramble("api.openai.com", "labs.neodevx.com", p, Math.floor(f / 2));
  return (
    <Backdrop kind="light">
      <Cam zoom={[1, 1.06]}>
        <AbsoluteFill style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 70 }}>
          <Headline lines={[["Then", "call", "it", "with", "the", "code"], [{ t: "you", grad: true }, { t: "already", grad: true }, { t: "use.", grad: true }]]} size={92} at={0} stagger={3} />
          <Appear at={b(1.5)}>
            <div style={{ background: "#0d1726", borderRadius: 30, padding: "40px 60px", fontFamily: MONO, fontSize: 52, color: "#dbe4f0", boxShadow: "0 40px 90px -40px rgba(7,82,119,0.6)" }}>
              base_url=<span style={{ color: p > 0.98 ? "#7ee0a6" : "#ffd27a" }}>"https://{host}/v1"</span>
            </div>
          </Appear>
          <Appear at={b(5.5)}>
            <div style={{ fontSize: 32, color: C.ink2 }}>OpenAI-compatible: Python, JavaScript or curl.</div>
          </Appear>
        </AbsoluteFill>
      </Cam>
    </Backdrop>
  );
}

function Promises() {
  const b = useBeat();
  const items = ["Your team's models, private to your team", "Turns itself off when nobody is using it", "Stays inside your team's monthly budget"];
  return (
    <Backdrop kind="light">
      <Cam zoom={[1.04, 1]}>
        <AbsoluteFill style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 30 }}>
          {items.map((t, i) => (
            <Appear key={t} at={b(0.5 + i * 1.5)} dy={50}>
              <div style={{ display: "flex", alignItems: "center", gap: 24, background: "#fff", borderRadius: 999, padding: "26px 50px", fontSize: 46, fontWeight: 550, boxShadow: "0 24px 50px -30px rgba(7,82,119,0.4)", border: `1px solid ${C.line}` }}>
                <div style={{ width: 22, height: 22, borderRadius: 99, background: GRADIENT }} />
                {t}
              </div>
            </Appear>
          ))}
        </AbsoluteFill>
      </Cam>
    </Backdrop>
  );
}

export const { Film: ExamplesIn, frames: EXAMPLES_FRAMES } = makeFilm("future", [
  { C: Cloud, beats: 8 },
  { C: Stream, beats: 8, tr: "blur" },
  { C: Name, beats: 8, tr: "zoom" },
  { C: Curve, beats: 8, tr: "iris" },
  { C: Triptych, beats: 12, tr: "wipe" },
  { C: BeforeAfter, beats: 8, tr: "pushUp" },
  { C: OneAddress, beats: 10, tr: "blur" },
  { C: Promises, beats: 8, tr: "fade" },
  { C: () => <EndCard tagline="Examples in. Your own model out." />, beats: 10, tr: "fade" },
]);
