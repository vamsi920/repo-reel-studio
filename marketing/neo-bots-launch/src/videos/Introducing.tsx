import React from "react";
import { AbsoluteFill, Audio, Sequence, interpolate, staticFile, useCurrentFrame } from "remotion";
import {
  BRAND_GRADIENT,
  Bot,
  CREW,
  EndCard,
  Flash,
  Kinetic,
  Pill,
  SceneOut,
  Stage,
  bot,
  clamp,
  useBeat,
  usePop,
} from "../kit";

const BPM = 124;
const DROP = 232; // frames, 4 bars at 124 bpm
const BEAT = (60 / BPM) * 30;

function Cold() {
  const frame = useCurrentFrame();
  const atlas = bot("Atlas");
  const glow = interpolate(frame, [80, 200], [0, 1], clamp);
  return (
    <SceneOut dur={DROP} out={6}>
      <Stage colors={["#3b1d8f", "#0e4a5c", "#1f1236"]}>
        <Kinetic text="Your team" at={6} size={130} y={-60} />
        <Kinetic text="is about to get bigger." at={22} size={130} y={80} color="rgba(255,255,255,0.55)" />
        <AbsoluteFill style={{ opacity: interpolate(frame, [70, 90], [1, 0], clamp) }} />
      </Stage>
      <AbsoluteFill style={{ opacity: glow, background: "#060b17" }}>
        <Stage colors={["#7c5cff", "#22d3ee", "#1f1236"]}>
          <Bot look={atlas.look} mood="idle" size={340} at={95} y={-40} />
          <Kinetic text="One goal." at={140} size={64} y={240} weight={700} />
          <Kinetic text="One bot." at={168} size={64} y={320} weight={700} color="#67e8f9" />
        </Stage>
      </AbsoluteFill>
    </SceneOut>
  );
}

function CrewSlam() {
  const frame = useCurrentFrame();
  const beat = useBeat(BPM, DROP / 30);
  const idx = Math.min(CREW.length - 1, Math.floor(frame / BEAT));
  const t = CREW[idx];
  const local = frame - idx * BEAT;
  return (
    <Stage colors={[t.look.primary, t.look.secondary, "#060b17"]} grid>
      <div
        style={{
          position: "absolute",
          inset: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: 420,
          fontWeight: 900,
          letterSpacing: "-0.06em",
          color: "rgba(255,255,255,0.07)",
          transform: `scale(${1.1 - Math.min(local, 14) * 0.007})`,
        }}
      >
        {t.name.toUpperCase()}
      </div>
      <Bot key={t.id} look={t.look} mood="celebrating" size={420} at={Math.round(idx * BEAT)} y={-50} beat={beat} />
      <div
        style={{
          position: "absolute",
          bottom: 150,
          width: "100%",
          textAlign: "center",
          color: "#fff",
          fontSize: 88,
          fontWeight: 800,
          letterSpacing: "-0.04em",
        }}
      >
        {t.name}
      </div>
      <div
        style={{
          position: "absolute",
          bottom: 95,
          width: "100%",
          textAlign: "center",
          color: "rgba(255,255,255,0.7)",
          fontSize: 36,
        }}
      >
        {t.tagline}
      </div>
    </Stage>
  );
}

function Lineup() {
  const beat = useBeat(BPM, (DROP + 8 * BEAT) / 30);
  return (
    <SceneOut dur={80} out={6}>
      <Stage>
        {CREW.map((t, i) => (
          <Bot
            key={t.id}
            look={t.look}
            mood="happy"
            size={190}
            at={i * 2}
            x={(i - 3.5) * 220}
            y={(i % 2 ? 30 : -30)}
            beat={beat}
          />
        ))}
        <Kinetic text="Eight starters. Infinite bots." at={20} size={64} y={250} weight={700} />
      </Stage>
    </SceneOut>
  );
}

function Title() {
  const frame = useCurrentFrame();
  const p = usePop(10, 12, 100);
  const beat = useBeat(BPM, (DROP + 8 * BEAT + 80) / 30);
  return (
    <SceneOut dur={130}>
      <Stage>
        <div style={{ position: "absolute", top: 290, width: "100%", textAlign: "center", opacity: p }}>
          <Pill>
            <span style={{ background: "linear-gradient(90deg,#7c5cff,#22d3ee)", color: "#fff", borderRadius: 999, padding: "4px 14px", fontSize: 22 }}>
              NEW
            </span>
            Introducing
          </Pill>
        </div>
        <div
          style={{
            position: "absolute",
            top: 380,
            width: "100%",
            textAlign: "center",
            fontSize: 300,
            fontWeight: 900,
            letterSpacing: "-0.06em",
            background: BRAND_GRADIENT,
            WebkitBackgroundClip: "text",
            WebkitTextFillColor: "transparent",
            transform: `scale(${0.7 + p * 0.3 + beat * 0.015})`,
            filter: `blur(${(1 - p) * 20}px)`,
          }}
        >
          Neo Bots
        </div>
        <div
          style={{
            position: "absolute",
            top: 760,
            width: "100%",
            textAlign: "center",
            color: "rgba(255,255,255,0.7)",
            fontSize: 46,
            opacity: interpolate(frame, [40, 60], [0, 1], clamp),
          }}
        >
          Teammates with a face, a personality and a job they own.
        </div>
      </Stage>
    </SceneOut>
  );
}

const POINTS = [
  { line: "It plans the work.", who: "Atlas", mood: "thinking" as const },
  { line: "It runs the crew.", who: "Forge", mood: "working" as const },
  { line: "It asks before it ships.", who: "Sentinel", mood: "alert" as const },
];

function Points() {
  const frame = useCurrentFrame();
  const per = 60;

  const i = Math.min(POINTS.length - 1, Math.floor(frame / per));
  const p = POINTS[i];
  const b = bot(p.who);
  return (
    <Stage colors={[b.look.primary, "#060b17", b.look.secondary]}>
      <Bot key={p.who} look={b.look} mood={p.mood} size={340} at={i * per} x={-560} />
      <div style={{ position: "absolute", left: 700, right: 0, top: 0, bottom: 0 }}>
        <Kinetic key={p.line} text={p.line} at={i * per + 4} size={110} align="left" y={0} />
      </div>
    </Stage>
  );
}

export function Introducing() {
  return (
    <AbsoluteFill style={{ background: "#060b17" }}>
      <Audio src={staticFile("track-1.wav")} />
      <Sequence durationInFrames={DROP}>
        <Cold />
      </Sequence>
      <Sequence from={DROP} durationInFrames={Math.round(8 * BEAT)}>
        <CrewSlam />
      </Sequence>
      <Sequence from={DROP + Math.round(8 * BEAT)} durationInFrames={80}>
        <Lineup />
      </Sequence>
      <Sequence from={DROP + Math.round(8 * BEAT) + 80} durationInFrames={130}>
        <Title />
      </Sequence>
      <Sequence from={DROP + Math.round(8 * BEAT) + 210} durationInFrames={180}>
        <Points />
      </Sequence>
      <Sequence from={DROP + Math.round(8 * BEAT) + 390}>
        <EndCard tagline="Hire your first bot today." />
      </Sequence>
      <Flash at={DROP} />
      <Flash at={DROP + Math.round(8 * BEAT) + 80} len={6} />
    </AbsoluteFill>
  );
}
