// Film 3 "Four steps": the fast one. Punchy words on the beat, then the real
// app on tilted windows, one numbered step at a time, a quick feature grid
// and the result. On "Business Promotion" (116 bpm): light, bright, steady.
import React from "react";
import { AbsoluteFill, interpolate } from "remotion";
import { Appear, Backdrop, Cam, Cursor, Headline, Tilt, Typed, easeInOut, ramp, sp, useCursor } from "../kit/motion";
import { makeFilm, useBeat, useF, usePulse } from "../kit/score";
import { C, GRADIENT, MONO, clamp } from "../kit/theme";
import { AppShell, Btn, Bubble, Card, Code, ExampleRow, LossChart, ModelGrid, PageHead, Pill, ReviewCard, Stepper, TUNED, Tick, TrainCard, Wordmark } from "../kit/ui";
import { EndCard } from "./shared";

function Punch({ words, bg = "white", grad = false, size = 260 }: { words: string; bg?: "white" | "brand" | "night"; grad?: boolean; size?: number }) {
  const f = useF();
  const p = sp(f, 0, 15, 220);
  const z = interpolate(f, [0, 40], [1, 1.06], clamp);
  const color = bg === "white" ? C.ink : "#fff";
  return (
    <Backdrop kind={bg === "brand" ? "brand" : bg === "night" ? "night" : "white"}>
      <AbsoluteFill style={{ display: "grid", placeItems: "center", transform: `scale(${z})` }}>
        <div
          style={{
            fontSize: size,
            fontWeight: 700,
            letterSpacing: "-0.05em",
            color: grad ? "transparent" : color,
            backgroundImage: grad ? GRADIENT : undefined,
            WebkitBackgroundClip: grad ? "text" : undefined,
            backgroundClip: grad ? "text" : undefined,
            transform: `scale(${1.25 - p * 0.25})`,
            opacity: Math.min(1, p * 2),
            filter: `blur(${(1 - p) * 14}px)`,
            paddingBottom: 20,
          }}
        >
          {words}
        </div>
      </AbsoluteFill>
    </Backdrop>
  );
}

function Slam() {
  const f = useF();
  const b = useBeat();
  const p = sp(f, 0, 12, 200);
  const sweep = interpolate(f, [b(1), b(3)], [-0.3, 1.3], clamp);
  const pulse = usePulse(5, 2);
  return (
    <Backdrop kind="light" glow={1.4}>
      <Cam zoom={[1, 1.06]}>
        <AbsoluteFill style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 50 }}>
          <div style={{ position: "relative", transform: `scale(${(1.6 - p * 0.6) * (1 + pulse * 0.015)})`, opacity: Math.min(1, p * 2) }}>
            <Wordmark size={210} />
            <div style={{ position: "absolute", inset: -20, background: `linear-gradient(100deg, transparent ${sweep * 100 - 12}%, rgba(255,255,255,0.85) ${sweep * 100}%, transparent ${sweep * 100 + 12}%)`, mixBlendMode: "screen" }} />
          </div>
          <Appear at={b(2.5)}>
            <Pill size={34}>Now open for NeoDevX teams</Pill>
          </Appear>
        </AbsoluteFill>
      </Cam>
    </Backdrop>
  );
}

function BigNum({ n, title }: { n: number; title: string }) {
  const f = useF();
  const p = sp(f, 0, 14, 180);
  return (
    <Backdrop kind="white">
      <AbsoluteFill style={{ display: "flex", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 80 }}>
        <div style={{ fontSize: 560, fontWeight: 700, lineHeight: 0.8, letterSpacing: "-0.06em", backgroundImage: GRADIENT, WebkitBackgroundClip: "text", backgroundClip: "text", color: "transparent", transform: `translateY(${(1 - p) * 200}px) scale(${0.7 + p * 0.3})`, opacity: Math.min(1, p * 2), paddingBottom: 30 }}>{n}</div>
        <Headline lines={[title.split(" ")]} size={120} align="left" at={3} stagger={3} style={{ width: 860 }} />
      </AbsoluteFill>
    </Backdrop>
  );
}

/** The app on a tilted plane; the camera glides across it. */
function Stage({ children, from = [14, -18], to = [6, -6] }: { children: React.ReactNode; from?: [number, number]; to?: [number, number] }) {
  const f = useF();
  const b = useBeat();
  const t = interpolate(f, [0, b(12)], [0, 1], { ...clamp, easing: easeInOut });
  return (
    <Backdrop kind="light">
      <Tilt rx={from[0] + (to[0] - from[0]) * t} ry={from[1] + (to[1] - from[1]) * t} z={-260 + t * 120}>
        {children}
      </Tilt>
    </Backdrop>
  );
}

function DataStep() {
  const f = useF();
  const b = useBeat();
  const cur = useCursor([[0, 1700, 980], [b(4.2), 1490, 330], [b(9), 1490, 330]], [b(5)]);
  const fixed = cur.clicked(b(5));
  return (
    <>
      <Stage>
        <AppShell active="Your data" spent="$0.00">
          <PageHead title="Add examples" sub="Each example: what someone asks, and the answer you want." />
          <Card style={{ width: 1160, marginBottom: 20 }} pad={26}>
            <div style={{ fontSize: 28, fontWeight: 650, marginBottom: 14 }}>What we found</div>
            {fixed ? (
              <div style={{ background: C.goodTint, color: C.good, borderRadius: 14, padding: "16px 20px", fontSize: 24, fontWeight: 600, display: "flex", alignItems: "center", gap: 12 }}>
                <Tick size={28} /> All 60 examples are good: 54 to learn from, 6 to test with.
              </div>
            ) : (
              <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
                <div style={{ flex: 1, background: C.badTint, color: C.bad, borderRadius: 14, padding: "16px 20px", fontSize: 23, fontWeight: 600 }}>Line 4 is not valid JSON. We can fix this for you.</div>
                <Btn kind="ghost" pressed={cur.pressed} size={22}>Fix automatically (1)</Btn>
              </div>
            )}
          </Card>
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {[0, 1, 2, 3, 4].map((i) => (
              <Appear key={i} at={i < 3 ? 0 : b(5.5 + (i - 3))} dy={20}>
                <ExampleRow i={i} n={i + 1} width={1160} ok={fixed || i !== 3} />
              </Appear>
            ))}
          </div>
        </AppShell>
      </Stage>
      <Cursor x={cur.x} y={cur.y} pressed={cur.pressed} />
      {f < 0 && null}
    </>
  );
}

function ModelStep() {
  const f = useF();
  const b = useBeat();
  const cur = useCursor([[0, 1600, 1000], [b(3.5), 1350, 640], [b(9), 1350, 640]], [b(4)]);
  return (
    <>
      <Stage from={[16, 16]} to={[8, 6]}>
        <AppShell active="Train a model">
          <PageHead title="Train a model" sub="Four short steps. Nothing is spent until you press Start training." />
          <Stepper step={0} />
          <ModelGrid pick={ramp(f, b(4), b(4) + 6)} width={1160} at={4} />
        </AppShell>
      </Stage>
      <Cursor x={cur.x} y={cur.y} pressed={cur.pressed} />
    </>
  );
}

function StartStep() {
  const f = useF();
  const b = useBeat();
  const cur = useCursor([[0, 1650, 1000], [b(3.4), 1530, 740], [b(5), 1530, 740], [b(6), 1700, 1100]], [b(4)]);
  const swap = ramp(f, b(5.5), b(6.5), easeInOut);
  const p = interpolate(f, [b(6), b(11.5)], [0, 1], { ...clamp, easing: easeInOut });
  return (
    <>
      <Stage from={[12, -14]} to={[4, 10]}>
        <AppShell active="Train a model" spent={p > 0 ? `$0.0${Math.max(1, Math.round(p * 6))}` : "$0.00"}>
          <div style={{ position: "relative" }}>
            <div style={{ opacity: 1 - swap, transform: `translateY(${-swap * 60}px)` }}>
              <PageHead title="Train a model" />
              <Stepper step={3} />
              <ReviewCard width={1160} />
              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 26 }}>
                <Btn pressed={cur.pressed} size={28}>Start training</Btn>
              </div>
            </div>
            <div style={{ position: "absolute", inset: 0, opacity: swap, transform: `translateY(${(1 - swap) * 60}px)` }}>
              <PageHead title="Support bot" sub="Qwen 2.5 Medium · Support replies" />
              <TrainCard p={p} width={1160} />
              <Card style={{ width: 1160, marginTop: 20 }} pad={28}>
                <div style={{ fontSize: 26, fontWeight: 650, marginBottom: 12 }}>How learning is going</div>
                <LossChart p={p} w={1100} h={170} />
              </Card>
            </div>
          </div>
        </AppShell>
      </Stage>
      {swap < 1 && <Cursor x={cur.x} y={cur.y} pressed={cur.pressed} />}
    </>
  );
}

function UseStep() {
  const f = useF();
  const b = useBeat();
  return (
    <Backdrop kind="light">
      <Cam zoom={[1.04, 1]}>
        <div style={{ position: "absolute", left: 90, top: 150, width: 760 }}>
          <Card pad={34} style={{ display: "flex", flexDirection: "column", gap: 20 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ fontSize: 34, fontWeight: 650 }}>Try it</div>
              <Pill>support-bot</Pill>
            </div>
            <Appear at={b(0.5)}>
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <Bubble who="person" size={28}>My mug arrived broken.</Bubble>
              </div>
            </Appear>
            <Appear at={b(1.5)}>
              <Bubble who="model" tone="tuned" size={28} width={680}>
                <Typed text={TUNED} at={b(1.8)} cps={70} color={C.good} />
              </Bubble>
            </Appear>
          </Card>
        </div>
        <div style={{ position: "absolute", left: 900, top: 150, transform: `translateX(${(1 - sp(f, b(2), 18, 120)) * 300}px)`, opacity: ramp(f, b(2), b(3)) }}>
          <Code shown={11} focus={[3, 8]} dim={0.35} width={930} size={22} />
        </div>
        <div style={{ position: "absolute", left: 0, right: 0, bottom: 110, textAlign: "center" }}>
          <Appear at={b(6)}>
            <div style={{ fontSize: 40, fontWeight: 550 }}>
              Works with the <span style={{ color: C.brand }}>OpenAI libraries</span> you already use.
            </div>
          </Appear>
        </div>
      </Cam>
    </Backdrop>
  );
}

const FEATURES = [
  ["Price shown first", "Time and cost before you press Start."],
  ["Monthly team budget", "Spending stops at the limit."],
  ["Turns itself off", "Idle models shut down after 30 minutes."],
  ["Same code as OpenAI", "Python, JavaScript or curl."],
  ["Private to your team", "Your data and models stay yours."],
  ["Results side by side", "See every answer, before and after."],
];

function Grid() {
  const f = useF();
  const b = useBeat();
  const pulse = usePulse(6);
  return (
    <Backdrop kind="light">
      <Cam zoom={[1.05, 1]}>
        <AbsoluteFill style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 30, padding: "150px 120px" }}>
          {FEATURES.map(([t, s], i) => {
            const p = sp(f, b(i), 16, 200);
            const last = Math.floor(f / b(1)) === i;
            return (
              <div key={t} style={{ background: "#fff", borderRadius: 30, padding: "40px 40px", border: `1px solid ${C.line}`, boxShadow: last ? `0 30px 60px -30px rgba(11,129,183,${0.5 + pulse * 0.3})` : "0 20px 40px -30px rgba(7,82,119,0.3)", transform: `scale(${0.8 + p * 0.2})`, opacity: p }}>
                <div style={{ width: 56, height: 8, borderRadius: 99, background: GRADIENT, marginBottom: 26 }} />
                <div style={{ fontSize: 44, fontWeight: 650, letterSpacing: "-0.02em" }}>{t}</div>
                <div style={{ fontSize: 28, color: C.ink2, marginTop: 12 }}>{s}</div>
              </div>
            );
          })}
        </AbsoluteFill>
      </Cam>
    </Backdrop>
  );
}

function Result() {
  const f = useF();
  const b = useBeat();
  const a = ramp(f, b(0.5), b(2.5), easeInOut);
  const c = ramp(f, b(3), b(6), easeInOut);
  return (
    <Backdrop kind="night" glow={1.4}>
      <Cam zoom={[1, 1.05]}>
        <AbsoluteFill style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 30 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 60, fontFamily: MONO, fontWeight: 500 }}>
            <div style={{ fontSize: 220, color: "#7c8ba1" }}>{Math.round(18 * a)}%</div>
            <div style={{ fontSize: 120, color: "#5f7083", opacity: c > 0 ? 1 : 0 }}>→</div>
            <div style={{ fontSize: 220, color: C.cyan, opacity: c > 0 ? 1 : 0, textShadow: "0 0 50px rgba(34,195,230,0.5)" }}>{Math.round(18 + 47 * c)}%</div>
          </div>
          <Appear at={b(6)}>
            <div style={{ fontSize: 40, color: "#c3cddc" }}>answers matching your team's, on questions the model never saw.</div>
          </Appear>
        </AbsoluteFill>
      </Cam>
    </Backdrop>
  );
}

export const { Film: FourSteps, frames: FOUR_FRAMES } = makeFilm("promo", [
  { C: () => <Punch words="Train" />, beats: 2 },
  { C: () => <Punch words="your own" bg="brand" />, beats: 2, tr: "cut" },
  { C: () => <Punch words="AI model" grad />, beats: 2, tr: "cut" },
  { C: () => <Punch words="in four steps." bg="night" size={200} />, beats: 2, tr: "cut" },
  { C: Slam, beats: 8, tr: "flash" },
  { C: () => <BigNum n={1} title="Add your data" />, beats: 4, tr: "whip" },
  { C: DataStep, beats: 12, tr: "zoom" },
  { C: () => <BigNum n={2} title="Pick a starting model" />, beats: 4, tr: "whip" },
  { C: ModelStep, beats: 10, tr: "zoom" },
  { C: () => <BigNum n={3} title="Press Start" />, beats: 4, tr: "whip" },
  { C: StartStep, beats: 12, tr: "zoom" },
  { C: () => <BigNum n={4} title="Use it in your app" />, beats: 4, tr: "whip" },
  { C: UseStep, beats: 12, tr: "zoom" },
  { C: Grid, beats: 12, tr: "pushUp" },
  { C: Result, beats: 10, tr: "iris" },
  { C: () => <Punch words="Your data." size={220} />, beats: 2.67, tr: "flash" },
  { C: () => <Punch words="Your model." bg="brand" size={220} />, beats: 2.67, tr: "cut" },
  { C: () => <Punch words="Your team." grad size={220} />, beats: 2.66, tr: "cut" },
  { C: () => <EndCard tagline="Four steps to a model of your own." />, beats: 8, tr: "blur" },
]);
