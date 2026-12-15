import React from "react";
import { AbsoluteFill, Audio, Sequence, interpolate, staticFile, useCurrentFrame } from "remotion";
import { BotAvatar } from "../bots/bot-avatar";
import { Bot, EndCard, FONT, Flash, Kinetic, MONO, SceneOut, Stage, Typed, bot, clamp, usePop, useBeat } from "../kit";

const BPM = 118;
const DROP = 122;

function Bubble({ children, me, at, style }: { children: React.ReactNode; me?: boolean; at: number; style?: React.CSSProperties }) {
  const p = usePop(at, 14, 180);
  return (
    <div
      style={{
        alignSelf: me ? "flex-end" : "flex-start",
        maxWidth: 1000,
        padding: "26px 34px",
        borderRadius: 34,
        borderBottomRightRadius: me ? 8 : 34,
        borderBottomLeftRadius: me ? 34 : 8,
        background: me ? "#2563eb" : "rgba(255,255,255,0.1)",
        color: "#fff",
        fontSize: 44,
        fontWeight: 500,
        lineHeight: 1.3,
        transform: `translateY(${(1 - p) * 40}px) scale(${0.9 + p * 0.1})`,
        opacity: p,
        transformOrigin: me ? "right bottom" : "left bottom",
        ...style,
      }}
    >
      {children}
    </div>
  );
}

function Ask() {
  return (
    <SceneOut dur={DROP + 60} out={8}>
      <Stage colors={["#1d4ed8", "#22d3ee", "#1f1236"]}>
        <div style={{ position: "absolute", left: 260, right: 260, top: 300, display: "flex", flexDirection: "column", gap: 30 }}>
          <Bubble me at={4}>
            <Typed text="Get the checkout flow ready for Friday's release." at={10} cps={34} />
          </Bubble>
        </div>
        <Bot look={bot("Atlas").look} mood="thinking" size={180} at={DROP - 20} x={-560} y={180} />
        <div style={{ position: "absolute", left: 470, right: 260, top: 560 }}>
          <Bubble at={DROP - 10}>On it. Starting three teammates.</Bubble>
        </div>
      </Stage>
    </SceneOut>
  );
}

const LANES = [
  { who: "Sentinel", title: "tests", lines: ["read KT: checkout", "wrote 14 e2e cases", "run · 2 failed", "fixed card form race", "run · all passed"] },
  { who: "Pixel", title: "data", lines: ["import schema.prisma", "4 entities, 9 rules", "generate 400 rows", "validate · all checks", "loaded fresh DB"] },
  { who: "Comet", title: "release", lines: ["open checklist", "changelog drafted", "bump version", "waiting on you", "ready to ship"] },
];

function Team() {
  const frame = useCurrentFrame();
  const beat = useBeat(BPM, (DROP + 60) / 30);
  const lead = bot("Atlas");
  return (
    <SceneOut dur={240}>
      <Stage colors={["#7c5cff", "#22d3ee", "#10b981"]}>
        <Bot look={lead.look} mood="happy" size={200} at={0} y={-330} beat={beat} />
        {LANES.map((lane, i) => {
          const x = (i - 1) * 560;
          const t = bot(lane.who);
          const p = usePopStatic(frame, 14 + i * 7);
          const shown = Math.min(lane.lines.length, Math.max(0, Math.floor((frame - 40 - i * 6) / 26)));
          const done = shown >= lane.lines.length;
          return (
            <React.Fragment key={lane.who}>
              <svg style={{ position: "absolute", left: 0, top: 0 }} width={1920} height={1080}>
                <path
                  d={`M960 330 C 960 400, ${960 + x} 360, ${960 + x} 430`}
                  stroke="rgba(255,255,255,0.35)"
                  strokeWidth={3}
                  fill="none"
                  strokeDasharray="8 10"
                  strokeDashoffset={-frame * 2}
                  opacity={p}
                />
              </svg>
              <div
                style={{
                  position: "absolute",
                  left: 960 + x - 250,
                  top: 440,
                  width: 500,
                  height: 470,
                  borderRadius: 28,
                  border: "1px solid rgba(255,255,255,0.14)",
                  background: "rgba(255,255,255,0.05)",
                  padding: 28,
                  transform: `translateY(${(1 - p) * 80}px)`,
                  opacity: p,
                  fontFamily: FONT,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 16, color: "#fff", fontSize: 32, fontWeight: 700 }}>
                  <BotAvatar look={t.look} mood={done ? "celebrating" : "working"} size={70} still />
                  {t.name}
                  <span style={{ color: "rgba(255,255,255,0.5)", fontWeight: 500 }}>· {lane.title}</span>
                  <span
                    style={{
                      marginLeft: "auto",
                      width: 16,
                      height: 16,
                      borderRadius: 99,
                      background: done ? "#34d399" : "#fbbf24",
                      opacity: done ? 1 : 0.5 + 0.5 * Math.sin(frame / 4),
                    }}
                  />
                </div>
                <div style={{ marginTop: 22, fontFamily: MONO, fontSize: 27, lineHeight: 1.75 }}>
                  {lane.lines.slice(0, shown).map((l, k) => (
                    <div key={l} style={{ color: k === lane.lines.length - 1 ? "#6ee7b7" : "rgba(255,255,255,0.75)" }}>
                      {k === lane.lines.length - 1 ? "✓ " : "› "}
                      {l}
                    </div>
                  ))}
                </div>
              </div>
            </React.Fragment>
          );
        })}
      </Stage>
    </SceneOut>
  );
}

function usePopStatic(frame: number, at: number) {
  return interpolate(frame, [at, at + 14], [0, 1], clamp);
}

function Approve() {
  const frame = useCurrentFrame();
  const card = usePop(4, 14, 150);
  const click = 70;
  const cursorX = interpolate(frame, [20, click - 6], [1500, 820], { ...clamp });
  const cursorY = interpolate(frame, [20, click - 6], [900, 640], { ...clamp });
  const pressed = frame >= click && frame < click + 5;
  const approved = frame >= click + 3;
  const lead = bot("Atlas");
  return (
    <SceneOut dur={190}>
      <Stage colors={["#9333ea", "#7c5cff", "#22d3ee"]}>
        <Kinetic text="It only stops you for the calls that matter." at={0} size={64} y={-400} weight={700} />
        <div
          style={{
            position: "absolute",
            left: 460,
            top: 300,
            width: 1000,
            borderRadius: 36,
            background: "#fff",
            padding: 44,
            transform: `scale(${0.85 + card * 0.15})`,
            opacity: card,
            boxShadow: "0 40px 120px rgba(0,0,0,0.45)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
            <BotAvatar look={lead.look} mood={approved ? "celebrating" : "alert"} size={100} still />
            <div>
              <div style={{ fontSize: 40, fontWeight: 800, color: "#0f172a" }}>Atlas</div>
              <div style={{ fontSize: 28, color: "#64748b" }}>Needs you · {approved ? 0 : 1}</div>
            </div>
          </div>
          <div
            style={{
              marginTop: 30,
              borderRadius: 24,
              padding: 30,
              background: approved ? "#ecfdf5" : "#f5f3ff",
              border: `2px solid ${approved ? "#a7f3d0" : "#c4b5fd"}`,
            }}
          >
            <div style={{ fontSize: 36, fontWeight: 700, color: "#0f172a" }}>Ship the checkout release to production</div>
            <div style={{ fontSize: 28, color: "#475569", marginTop: 8 }}>Tests green · data loaded · changelog ready</div>
            {approved ? (
              <div style={{ marginTop: 24, fontSize: 32, fontWeight: 700, color: "#059669" }}>✓ Approved. Neo ran it.</div>
            ) : (
              <div style={{ marginTop: 24, display: "flex", gap: 16 }}>
                <span
                  style={{
                    padding: "14px 32px",
                    borderRadius: 999,
                    background: "#0f172a",
                    color: "#fff",
                    fontSize: 30,
                    fontWeight: 700,
                    transform: `scale(${pressed ? 0.92 : 1})`,
                  }}
                >
                  ✓ Approve
                </span>
                <span style={{ padding: "14px 32px", borderRadius: 999, border: "2px solid #e2e8f0", color: "#0f172a", fontSize: 30, fontWeight: 700 }}>
                  Not now
                </span>
              </div>
            )}
          </div>
        </div>
        {!approved && (
          <svg style={{ position: "absolute", left: cursorX, top: cursorY }} width={60} height={60} viewBox="0 0 24 24">
            <path d="M4 2 L4 20 L9 15 L12 22 L15 21 L12 14 L19 14 Z" fill="#fff" stroke="#0f172a" strokeWidth={1.4} />
          </svg>
        )}
        {approved &&
          Array.from({ length: 40 }).map((_, i) => {
            const t = frame - click;
            const a = (i / 40) * Math.PI * 2;
            const v = 14 + (i % 5) * 4;
            return (
              <div
                key={i}
                style={{
                  position: "absolute",
                  left: 960 + Math.cos(a) * v * t,
                  top: 560 + Math.sin(a) * v * t + 0.5 * t * t,
                  width: 16,
                  height: 26,
                  borderRadius: 4,
                  background: ["#7c5cff", "#22d3ee", "#fbbf24", "#f43f5e", "#10b981"][i % 5],
                  transform: `rotate(${t * 12 + i * 20}deg)`,
                  opacity: interpolate(t, [0, 40], [1, 0], clamp),
                }}
              />
            );
          })}
      </Stage>
    </SceneOut>
  );
}

function Shipped() {
  const beat = useBeat(BPM, (DROP + 60 + 240 + 190) / 30);
  return (
    <SceneOut dur={130}>
      <Stage colors={["#10b981", "#22d3ee", "#7c5cff"]}>
        {["Sentinel", "Pixel", "Comet", "Atlas"].map((n, i) => (
          <Bot key={n} look={bot(n).look} mood="celebrating" size={200} at={i * 3} x={(i - 1.5) * 260} y={-220} beat={beat} />
        ))}
        <Kinetic text="Shipped." at={6} size={260} y={140} weight={900} gradient="linear-gradient(90deg,#fff,#6ee7b7)" />
      </Stage>
    </SceneOut>
  );
}

export function GoalToTeam() {
  return (
    <AbsoluteFill style={{ background: "#060b17" }}>
      <Audio src={staticFile("track-2.wav")} />
      <Sequence durationInFrames={DROP + 60}>
        <Ask />
      </Sequence>
      <Sequence from={DROP + 60} durationInFrames={240}>
        <Team />
      </Sequence>
      <Sequence from={DROP + 300} durationInFrames={190}>
        <Approve />
      </Sequence>
      <Sequence from={DROP + 490} durationInFrames={130}>
        <Shipped />
      </Sequence>
      <Sequence from={DROP + 620}>
        <EndCard tagline="Give it a goal. It builds the team." />
      </Sequence>
      <Flash at={DROP + 60} len={6} />
      <Flash at={DROP + 490} len={8} />
    </AbsoluteFill>
  );
}
