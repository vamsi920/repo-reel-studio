// "A day with your bots": a clock runs from 9 AM to the next morning. Each
// stop is one bot doing one job; the sky shifts with the hour, and the night
// incident is fixed while you sleep. Upbeat electronic track.
import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { BotAvatar } from "../bots/bot-avatar";
import { makeFilm } from "./score";
import { ApproveCard, BLUE, Check, Chip, CREW, EndCard, FONT, INK, MUTED, Mascot, SHADOW, Words, bot, clamp, ease, springAt, useBeatPulse } from "./ui";

type Sky = "morning" | "noon" | "evening" | "night" | "dawn";
const SKIES: Record<Sky, [string, string, string]> = {
  morning: ["#fffaf0", "#ffffff", "rgba(255,214,140,0.5)"],
  noon: ["#f3f8ff", "#ffffff", "rgba(160,200,255,0.5)"],
  evening: ["#fff3ec", "#ffffff", "rgba(255,170,140,0.45)"],
  night: ["#eef0ff", "#f7f7ff", "rgba(150,150,255,0.45)"],
  dawn: ["#fff6f8", "#ffffff", "rgba(255,190,210,0.45)"],
};

function SkyShot({ sky, dur, time, children }: { sky: Sky; dur: number; time: string; children: React.ReactNode }) {
  const frame = useCurrentFrame();
  const [a, b, glow] = SKIES[sky];
  const o = Math.min(interpolate(frame, [0, 8], [0, 1], clamp), interpolate(frame, [dur - 8, dur], [1, 0], clamp));
  const z = interpolate(frame, [0, dur], [1, 1.04], clamp);
  const sun = sky === "night" ? "🌙" : sky === "evening" ? "🌇" : sky === "dawn" ? "🌅" : "☀️";
  return (
    <AbsoluteFill style={{ background: `radial-gradient(1200px 700px at 1700px 0px, ${glow}, rgba(255,255,255,0) 70%), linear-gradient(180deg, ${a}, ${b})`, fontFamily: FONT, color: INK }}>
      <AbsoluteFill style={{ opacity: o, transform: `scale(${z})` }}>{children}</AbsoluteFill>
      <Clock time={time} icon={sun} />
    </AbsoluteFill>
  );
}

function Clock({ time, icon }: { time: string; icon: string }) {
  const frame = useCurrentFrame();
  const pulse = useBeatPulse(6);
  return (
    <div style={{ position: "absolute", top: 50, left: 0, right: 0, display: "flex", justifyContent: "center" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 16, background: "#fff", borderRadius: 999, padding: "16px 38px", boxShadow: SHADOW, fontSize: 52, fontWeight: 800, fontVariantNumeric: "tabular-nums", transform: `scale(${1 + pulse * 0.03})` }}>
        <span style={{ fontSize: 44 }}>{icon}</span>
        <span style={{ display: "inline-block", transform: `translateY(${(1 - springAt(frame, 0, 14, 220)) * -40}px)`, opacity: springAt(frame, 0, 14, 220) }}>{time}</span>
      </div>
    </div>
  );
}

function Panel({ children, at = 6 }: { children: React.ReactNode; at?: number }) {
  const frame = useCurrentFrame();
  const p = springAt(frame, at, 18, 140);
  return (
    <div style={{ position: "absolute", left: 820, top: 320, width: 920, background: "#fff", borderRadius: 40, boxShadow: SHADOW, padding: "44px 50px", opacity: p, transform: `translateY(${(1 - p) * 60}px)` }}>{children}</div>
  );
}

function Item({ at, children, done = true }: { at: number; children: React.ReactNode; done?: boolean }) {
  const frame = useCurrentFrame();
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 18, fontSize: 36, fontWeight: 700, marginTop: 20, opacity: interpolate(frame, [at, at + 8], [0, 1], clamp), transform: `translateX(${interpolate(frame, [at, at + 8], [20, 0], clamp)}px)` }}>
      {done ? <Check size={36} /> : <Chip tone="amber">needs you</Chip>}
      {children}
    </div>
  );
}

function Heading({ children }: { children: React.ReactNode }) {
  return <div style={{ fontSize: 46, fontWeight: 800, letterSpacing: "-0.02em" }}>{children}</div>;
}

function Intro() {
  return (
    <SkyShot sky="morning" dur={110} time="8:59 AM">
      <Words lines={[{ tokens: ["A", "day", "with"], size: 150, weight: 800 }, { tokens: ["your", { bot: "Atlas" }, "bots"], size: 150, weight: 800, color: BLUE }]} at={6} stagger={6} />
    </SkyShot>
  );
}

function Brief() {
  const frame = useCurrentFrame();
  return (
    <SkyShot sky="morning" dur={170} time="9:00 AM">
      <Mascot look={bot("Atlas").look} name="Atlas" status="Morning brief" done={frame > 60} size={300} x={-480} y={60} />
      <Panel>
        <Heading>Good morning. While you were out:</Heading>
        <Item at={24}>3 pull requests merged</Item>
        <Item at={34}>CI green on main</Item>
        <Item at={44} done={false}>1 review waiting on you</Item>
      </Panel>
    </SkyShot>
  );
}

function Tests() {
  const frame = useCurrentFrame();
  const fixed = frame > 90;
  return (
    <SkyShot sky="noon" dur={170} time="10:30 AM">
      <Mascot look={bot("Sentinel").look} name="Sentinel" status={fixed ? "All green" : "Fixing 2 flaky tests"} done={fixed} size={300} x={-480} y={60} mood={fixed ? "celebrating" : "working"} />
      <Panel>
        <Heading>checkout.e2e</Heading>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 16, marginTop: 30 }}>
          {Array.from({ length: 8 }).map((_, i) => {
            const flaky = i === 2 || i === 5;
            const ok = !flaky || fixed;
            return (
              <div key={i} style={{ height: 90, borderRadius: 22, background: ok ? "#e3f7ea" : "#fde8e8", display: "grid", placeItems: "center", opacity: interpolate(frame, [10 + i * 4, 16 + i * 4], [0, 1], clamp) }}>
                {ok ? <Check size={44} /> : <span style={{ fontSize: 40, color: "#b91c1c", fontWeight: 900 }}>✕</span>}
              </div>
            );
          })}
        </div>
        <div style={{ marginTop: 26, fontSize: 34, fontWeight: 700, color: fixed ? "#15803d" : "#b45309" }}>{fixed ? "8 of 8 passing" : "6 of 8 passing"}</div>
      </Panel>
    </SkyShot>
  );
}

function Design() {
  const frame = useCurrentFrame();
  const swap = frame > 80;
  return (
    <SkyShot sky="noon" dur={170} time="1:00 PM">
      <Mascot look={bot("Pixel").look} name="Pixel" status={swap ? "Preview ready" : "Designing onboarding"} done={swap} size={300} x={-480} y={60} />
      <div style={{ position: "absolute", left: 1010, top: 210, width: 420, height: 800, borderRadius: 64, background: "#fff", boxShadow: SHADOW, border: "10px solid #111", padding: "60px 36px", transform: `translateY(${interpolate(frame, [4, 24], [80, 0], { ...clamp, easing: ease })}px)` }}>
        <div style={{ fontSize: 40, fontWeight: 800 }}>Welcome to Shop</div>
        <div style={{ marginTop: 16, fontSize: 26, color: MUTED, fontWeight: 600 }}>Let's get you set up.</div>
        {["Your name", "Email"].map((l) => (
          <div key={l} style={{ marginTop: 26, height: 70, borderRadius: 18, background: "#f1f3f5", display: "flex", alignItems: "center", padding: "0 22px", fontSize: 26, color: MUTED }}>
            {l}
          </div>
        ))}
        <div style={{ marginTop: 40, height: 84, borderRadius: 999, background: swap ? `linear-gradient(90deg, ${bot("Pixel").look.primary}, ${BLUE})` : "#d1d5db", color: "#fff", display: "grid", placeItems: "center", fontSize: 32, fontWeight: 800 }}>Get started</div>
      </div>
      <div style={{ position: "absolute", left: 1480, top: 420, display: "flex", flexDirection: "column", gap: 16, opacity: interpolate(frame, [86, 96], [0, 1], clamp) }}>
        <Chip tone="green">Light ✓</Chip>
        <Chip tone="green">Dark ✓</Chip>
        <Chip tone="green">Mobile ✓</Chip>
      </div>
    </SkyShot>
  );
}

function Release() {
  return (
    <SkyShot sky="evening" dur={180} time="4:45 PM">
      <ApproveCard who="Comet" title="Ship release v2.4 today?" items={["8 of 8 tests passing", "New onboarding included", "Rollback plan ready"]} action="Ship it" clickAt={110} at={4} />
    </SkyShot>
  );
}

function LogOff() {
  return (
    <SkyShot sky="evening" dur={100} time="6:30 PM">
      <Words lines={[{ tokens: ["You", "log", "off."], size: 170, weight: 800 }, { tokens: ["They", "don't."], size: 170, weight: 800, color: BLUE }]} at={4} stagger={6} />
    </SkyShot>
  );
}

function Night() {
  const frame = useCurrentFrame();
  const steps = [
    { at: 24, text: "Payments deploy failing", tone: "red" as const },
    { at: 54, text: "Rolled back in 40 seconds", tone: "green" as const },
    { at: 84, text: "Found the cause, opened a fix", tone: "green" as const },
    { at: 114, text: "Fix tested and merged", tone: "green" as const },
  ];
  return (
    <SkyShot sky="night" dur={190} time="2:14 AM">
      <Mascot look={bot("Kraken").look} name="Kraken" status={frame > 114 ? "All clear" : "On call"} done={frame > 114} size={300} x={-480} y={60} mood={frame > 114 ? "celebrating" : "working"} />
      <Panel>
        <Heading>Incident · payments</Heading>
        {steps.map((s) => (
          <div key={s.text} style={{ display: "flex", alignItems: "center", gap: 18, marginTop: 24, fontSize: 36, fontWeight: 700, opacity: interpolate(frame, [s.at, s.at + 8], [0, 1], clamp) }}>
            {s.tone === "red" ? <div style={{ width: 36, height: 36, borderRadius: 99, background: "#ef4444", boxShadow: `0 0 0 ${6 + Math.sin(frame / 4) * 4}px rgba(239,68,68,0.2)` }} /> : <Check size={36} />}
            {s.text}
          </div>
        ))}
      </Panel>
    </SkyShot>
  );
}

function Morning() {
  const frame = useCurrentFrame();
  return (
    <SkyShot sky="dawn" dur={160} time="7:30 AM">
      <Mascot look={bot("Atlas").look} name="Atlas" status="Morning brief" done size={300} x={-480} y={60} mood="happy" />
      <Panel>
        <Heading>Good morning. All green.</Heading>
        <Item at={24}>v2.4 live since yesterday</Item>
        <Item at={34}>1 incident at 2:14 AM, fixed</Item>
        <div style={{ marginTop: 30, fontSize: 34, color: MUTED, fontWeight: 700, opacity: interpolate(frame, [56, 66], [0, 1], clamp) }}>You slept through it. 😴</div>
      </Panel>
    </SkyShot>
  );
}

function NeverClockOut() {
  const frame = useCurrentFrame();
  return (
    <SkyShot sky="morning" dur={120} time="Always on">
      <div style={{ position: "absolute", top: 160, left: 0, right: 0, height: 560 }}>
        <Words lines={[{ tokens: ["Your", "bots"], size: 170, weight: 800 }, { tokens: ["never", "clock", "out."], size: 170, weight: 800, color: BLUE }]} at={2} stagger={6} />
      </div>
      <div style={{ position: "absolute", bottom: 80, left: 0, right: 0, display: "flex", justifyContent: "center", gap: 26 }}>
        {CREW.map((c, i) => (
          <div key={c.id} style={{ transform: `translateY(${-Math.abs(Math.sin((frame + i * 6) / 8)) * 30}px)` }}>
            <BotAvatar look={c.look} mood="happy" size={130} still />
          </div>
        ))}
      </div>
    </SkyShot>
  );
}

export const { Film: Day, frames: DAY_FRAMES } = makeFilm(
  [
    [Intro, 110],
    [Brief, 170],
    [Tests, 170],
    [Design, 170],
    [Release, 180],
    [LogOff, 100],
    [Night, 190],
    [Morning, 160],
    [NeverClockOut, 120],
    [() => <EndCard tagline="Teammates that never clock out." dur={150} />, 150],
  ],
  "day",
  { overlap: 6 },
);
