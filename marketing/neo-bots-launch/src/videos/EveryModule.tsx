import React from "react";
import { AbsoluteFill, Audio, Sequence, interpolate, staticFile, useCurrentFrame } from "remotion";
import { BotAvatar } from "../bots/bot-avatar";
import { Bot, EndCard, Flash, Kinetic, MONO, SceneOut, Stage, bot, clamp, useBeat } from "../kit";

const BPM = 122;
const DROP = 236;
const BEAT = (60 / BPM) * 30;

function Night() {
  const frame = useCurrentFrame();
  const kraken = bot("Kraken");
  const minutes = Math.floor(interpolate(frame, [0, DROP], [0, 59], clamp));
  const rows = [
    { at: 70, who: "Forge", text: "Nightly improvement sweep", tag: "3 PRs opened" },
    { at: 110, who: "Kraken", text: "Hourly pipeline watch", tag: "CI healthy" },
    { at: 150, who: "Sentinel", text: "Morning quality check", tag: "all passed" },
  ];
  return (
    <SceneOut dur={DROP} out={5}>
      <Stage colors={["#0e3a5c", "#1f1236", "#0b2a3a"]}>
        <div style={{ position: "absolute", top: 120, width: "100%", textAlign: "center", fontFamily: MONO, fontSize: 150, fontWeight: 700, color: "rgba(255,255,255,0.9)" }}>
          02:{String(minutes).padStart(2, "0")}
        </div>
        <Kinetic text="While you sleep," at={10} size={64} y={-210} weight={600} color="rgba(255,255,255,0.65)" />
        <Bot look={kraken.look} mood="working" size={200} at={20} x={-620} y={160} />
        <div style={{ position: "absolute", left: 620, top: 440, width: 900 }}>
          {rows.map((r) => {
            const p = interpolate(frame, [r.at, r.at + 14], [0, 1], clamp);
            return (
              <div
                key={r.text}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 22,
                  padding: "20px 28px",
                  marginBottom: 20,
                  borderRadius: 24,
                  background: "rgba(255,255,255,0.06)",
                  border: "1px solid rgba(255,255,255,0.12)",
                  opacity: p,
                  transform: `translateX(${(1 - p) * 60}px)`,
                }}
              >
                <BotAvatar look={bot(r.who).look} mood="working" size={64} still />
                <span style={{ color: "#fff", fontSize: 36, fontWeight: 700, flex: 1 }}>{r.text}</span>
                <span style={{ color: "#6ee7b7", fontFamily: MONO, fontSize: 26 }}>✓ {r.tag}</span>
              </div>
            );
          })}
        </div>
      </Stage>
    </SceneOut>
  );
}

const MODULES = ["Conversations", "Knowledge", "Test", "Synth", "Modernize", "RAG", "Automations", "AgentOps", "Brain", "Usage", "Team", "App"];

function Orbit() {
  const frame = useCurrentFrame();
  const beat = useBeat(BPM, DROP / 30);
  const atlas = bot("Atlas");
  const hit = Math.min(MODULES.length - 1, Math.floor(frame / BEAT));
  return (
    <SceneOut dur={330}>
      <Stage colors={["#7c5cff", "#22d3ee", "#ff6b3d"]}>
        <Bot look={atlas.look} mood="happy" size={300} at={0} beat={beat} />
        {MODULES.map((m, i) => {
          const a = (i / MODULES.length) * Math.PI * 2 + frame / 90;
          const r = interpolate(frame, [0, 30], [0, 1], clamp);
          const active = i === hit && frame < BEAT * MODULES.length;
          return (
            <div
              key={m}
              style={{
                position: "absolute",
                left: 960 + Math.cos(a) * 620 * r - 140,
                top: 540 + Math.sin(a) * 330 * r - 36,
                width: 280,
                textAlign: "center",
                padding: "16px 0",
                borderRadius: 999,
                fontSize: 32,
                fontWeight: 700,
                color: active ? "#060b17" : "#fff",
                background: active ? "#fff" : "rgba(255,255,255,0.08)",
                border: "1px solid rgba(255,255,255,0.2)",
                transform: `scale(${active ? 1.15 + beat * 0.1 : 1})`,
                opacity: r,
              }}
            >
              {m}
            </div>
          );
        })}
        <div
          style={{
            position: "absolute",
            bottom: 60,
            width: "100%",
            textAlign: "center",
            fontSize: 72,
            fontWeight: 900,
            color: "#fff",
            letterSpacing: "-0.04em",
            opacity: interpolate(frame, [BEAT * MODULES.length - 10, BEAT * MODULES.length + 5], [0, 1], clamp),
          }}
        >
          Every Neo module. One chat.
        </div>
      </Stage>
    </SceneOut>
  );
}

const GUARDS = ["Its own budget.", "Its own autonomy.", "Only the modules you allow.", "Everything on the record."];

function Guardrails() {
  const frame = useCurrentFrame();
  const per = 40;
  const i = Math.min(GUARDS.length - 1, Math.floor(frame / per));
  return (
    <SceneOut dur={per * GUARDS.length + 20}>
      <Stage colors={["#10b981", "#2563eb", "#060b17"]}>
        <Kinetic text="Playful on the outside." at={0} size={54} y={-260} weight={600} color="rgba(255,255,255,0.55)" />
        <Kinetic text="Governed underneath." at={10} size={54} y={-190} weight={600} color="#6ee7b7" />
        <Kinetic key={GUARDS[i]} text={GUARDS[i]} at={i * per} size={130} y={60} weight={900} />
      </Stage>
    </SceneOut>
  );
}

export function EveryModule() {
  const g = 40 * GUARDS.length + 20;
  return (
    <AbsoluteFill style={{ background: "#060b17" }}>
      <Audio src={staticFile("track-4.wav")} />
      <Sequence durationInFrames={DROP}>
        <Night />
      </Sequence>
      <Sequence from={DROP} durationInFrames={330}>
        <Orbit />
      </Sequence>
      <Sequence from={DROP + 330} durationInFrames={g}>
        <Guardrails />
      </Sequence>
      <Sequence from={DROP + 330 + g}>
        <EndCard tagline="Always on. Always yours." />
      </Sequence>
      <Flash at={DROP} />
      <Flash at={DROP + 330} len={6} />
    </AbsoluteFill>
  );
}
