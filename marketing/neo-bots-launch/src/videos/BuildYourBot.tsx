import React from "react";
import { AbsoluteFill, Audio, Sequence, interpolate, staticFile, useCurrentFrame } from "remotion";
import { BotAvatar } from "../bots/bot-avatar";
import {
  BOT_ACCESSORIES,
  BOT_AURAS,
  BOT_EYES,
  BOT_PALETTES,
  BOT_SPECIES,
  type BotLook,
} from "../bots/model";
import { EndCard, Flash, Kinetic, MONO, SceneOut, Stage, Typed, clamp, useBeat } from "../kit";

const BPM = 128;
const DROP = 112;
const BEAT = (60 / BPM) * 30; // ~14.06 frames

const STEPS: Array<{ label: string; count: number }> = [
  { label: "Body", count: BOT_SPECIES.length },
  { label: "Colours", count: 8 },
  { label: "Eyes", count: BOT_EYES.length },
  { label: "Accessory", count: BOT_ACCESSORIES.length - 1 },
  { label: "Aura", count: BOT_AURAS.length - 1 },
];

/** The look after `n` beats of the builder montage. */
function lookAt(n: number): { look: BotLook; step: number; value: string } {
  const look: BotLook = {
    species: "orb",
    primary: BOT_PALETTES[0].primary,
    secondary: BOT_PALETTES[0].secondary,
    eyes: "round",
    accessory: "none",
    aura: "none",
  };
  let left = n;
  let step = 0;
  let value = "";
  for (const [i, s] of STEPS.entries()) {
    const k = Math.min(left, s.count - 1);
    step = i;
    if (i === 0) { look.species = BOT_SPECIES[k]; value = look.species; }
    if (i === 1) { const p = BOT_PALETTES[k]; look.primary = p.primary; look.secondary = p.secondary; value = p.id; }
    if (i === 2) { look.eyes = BOT_EYES[k]; value = look.eyes; }
    if (i === 3) { look.accessory = BOT_ACCESSORIES[k + 1]; value = look.accessory; }
    if (i === 4) { look.aura = BOT_AURAS[k + 1]; value = look.aura; }
    if (left < s.count) break;
    left -= s.count;
  }
  // Settle on a final pick per category once that category has passed.
  return { look, step, value };
}

const FINAL: BotLook = { species: "fox", primary: "#7c5cff", secondary: "#22d3ee", eyes: "star", accessory: "headphones", aura: "sparkles" };

function Intro() {
  return (
    <SceneOut dur={DROP} out={4}>
      <Stage colors={["#7c5cff", "#ec4899", "#1f1236"]}>
        <Kinetic text="Design a teammate." at={4} size={150} y={-30} weight={900} />
        <Kinetic text="Not a chatbot." at={40} size={70} y={110} weight={600} color="rgba(255,255,255,0.6)" />
      </Stage>
    </SceneOut>
  );
}

function Montage({ dur }: { dur: number }) {
  const frame = useCurrentFrame();
  const n = Math.floor(frame / BEAT); // one change per beat
  const beat = useBeat(BPM, DROP / 30);
  const { look, step, value } = lookAt(n);
  // Carry earlier picks so the bot keeps what it already chose.
  const carried: BotLook = {
    ...look,
    species: step > 0 ? "fox" : look.species,
    primary: step > 1 ? FINAL.primary : look.primary,
    secondary: step > 1 ? FINAL.secondary : look.secondary,
    eyes: step > 2 ? FINAL.eyes : look.eyes,
    accessory: step > 3 ? FINAL.accessory : look.accessory,
  };
  return (
    <SceneOut dur={dur} out={4}>
      <Stage colors={[carried.primary, carried.secondary, "#060b17"]}>
        <div
          style={{
            position: "absolute",
            left: 960 - 330 - 300,
            top: 540 - 330,
            transform: `scale(${1 + beat * 0.05}) rotate(${(n % 2 ? 1 : -1) * beat * 4}deg)`,
          }}
        >
          <BotAvatar look={carried} mood="happy" size={660} still />
        </div>
        <div style={{ position: "absolute", left: 1180, top: 250, width: 640 }}>
          {STEPS.map((s, i) => (
            <div
              key={s.label}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "baseline",
                padding: "20px 0",
                borderBottom: "1px solid rgba(255,255,255,0.12)",
                color: i === step ? "#fff" : i < step ? "rgba(255,255,255,0.55)" : "rgba(255,255,255,0.25)",
                fontSize: i === step ? 64 : 44,
                fontWeight: 800,
                letterSpacing: "-0.03em",
              }}
            >
              {s.label}
              <span style={{ fontFamily: MONO, fontSize: 30, fontWeight: 500, color: i === step ? "#67e8f9" : "inherit" }}>
                {i === step ? value : i < step ? "✓" : ""}
              </span>
            </div>
          ))}
        </div>
      </Stage>
    </SceneOut>
  );
}

const DIALS = [
  { name: "Playful", to: 0.85 },
  { name: "Concise", to: 0.7 },
  { name: "Bold", to: 0.6 },
  { name: "Formal", to: 0.25 },
  { name: "Proactive", to: 0.95 },
];

function Personality() {
  const frame = useCurrentFrame();
  return (
    <SceneOut dur={190}>
      <Stage colors={["#7c5cff", "#22d3ee", "#ec4899"]}>
        <div style={{ position: "absolute", left: 220, top: 210 }}>
          <BotAvatar look={FINAL} mood={frame > 120 ? "celebrating" : "happy"} size={520} still />
          <div style={{ textAlign: "center", fontSize: 96, fontWeight: 900, color: "#fff", letterSpacing: "-0.04em", marginTop: -10 }}>
            <Typed text="Nova" at={110} cps={10} />
          </div>
        </div>
        <div style={{ position: "absolute", left: 960, top: 250, width: 760 }}>
          <div style={{ color: "rgba(255,255,255,0.6)", fontSize: 32, fontWeight: 700, letterSpacing: "0.18em", marginBottom: 20 }}>
            PERSONALITY
          </div>
          {DIALS.map((d, i) => {
            const v = interpolate(frame, [10 + i * 8, 50 + i * 8], [0.1, d.to], clamp);
            return (
              <div key={d.name} style={{ marginBottom: 34 }}>
                <div style={{ color: "#fff", fontSize: 38, fontWeight: 700, marginBottom: 12 }}>{d.name}</div>
                <div style={{ height: 14, borderRadius: 99, background: "rgba(255,255,255,0.12)", position: "relative" }}>
                  <div style={{ width: `${v * 100}%`, height: "100%", borderRadius: 99, background: "linear-gradient(90deg,#7c5cff,#22d3ee)" }} />
                  <div
                    style={{
                      position: "absolute",
                      left: `calc(${v * 100}% - 18px)`,
                      top: -11,
                      width: 36,
                      height: 36,
                      borderRadius: 99,
                      background: "#fff",
                      boxShadow: "0 4px 20px rgba(0,0,0,0.4)",
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </Stage>
    </SceneOut>
  );
}

function Tagline() {
  return (
    <SceneOut dur={80}>
      <Stage colors={["#7c5cff", "#22d3ee", "#ec4899"]}>
        <Kinetic text="Yours in thirty seconds." at={2} size={140} weight={900} gradient="linear-gradient(90deg,#fff,#c4b5fd,#67e8f9)" />
      </Stage>
    </SceneOut>
  );
}

export function BuildYourBot() {
  const montage = 440;
  return (
    <AbsoluteFill style={{ background: "#060b17" }}>
      <Audio src={staticFile("track-3.wav")} />
      <Sequence durationInFrames={DROP}>
        <Intro />
      </Sequence>
      <Sequence from={DROP} durationInFrames={montage}>
        <Montage dur={montage} />
      </Sequence>
      <Sequence from={DROP + montage} durationInFrames={190}>
        <Personality />
      </Sequence>
      <Sequence from={DROP + montage + 190} durationInFrames={80}>
        <Tagline />
      </Sequence>
      <Sequence from={DROP + montage + 270}>
        <EndCard tagline="Build as many bots as you have jobs." />
      </Sequence>
      <Flash at={DROP} />
      <Flash at={DROP + montage + 190} len={6} />
    </AbsoluteFill>
  );
}
