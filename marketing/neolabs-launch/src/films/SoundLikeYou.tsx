// Film 1 "Make it sound like you": a story. In the dark, a customer gets the
// generic answer every model gives. On the drop of "Driving at night" the
// world lights up: four steps in NeoLabs, then the same question answered in
// the team's own voice, and the one line of code that uses it.
import React from "react";
import { AbsoluteFill, interpolate } from "remotion";
import { Appear, Backdrop, Cam, Cursor, Headline, Typed, easeInOut, ramp, sp, useCursor } from "../kit/motion";
import { makeFilm, useBeat, useF, usePulse } from "../kit/score";
import { C, clamp } from "../kit/theme";
import { Btn, Bubble, Code, ExampleRow, GENERIC, LossChart, ModelGrid, Pill, ReviewCard, ScoreBars, TUNED, TrainCard, Wordmark, Card } from "../kit/ui";
import { EndCard, StepScene } from "./shared";

function Thread({ night, children }: { night?: boolean; children: React.ReactNode }) {
  return (
    <div style={{ position: "absolute", left: 360, right: 360, top: 0, bottom: 0, display: "flex", flexDirection: "column", justifyContent: "center", gap: 28 }}>
      {children}
      {night && null}
    </div>
  );
}

function Customer() {
  const f = useF();
  const b = useBeat();
  const pop = sp(f, b(2), 14, 160);
  return (
    <Backdrop kind="night" glow={0.6}>
      <Cam zoom={[1.06, 1.12]}>
        <AbsoluteFill style={{ display: "grid", placeItems: "center" }}>
          <div style={{ position: "absolute", top: 300, width: "100%", textAlign: "center" }}>
            <Appear at={b(0.5)}>
              <div style={{ fontSize: 34, color: "#7c8ba1", letterSpacing: "0.02em" }}>A customer writes in.</div>
            </Appear>
          </div>
          <div style={{ transform: `scale(${0.6 + pop * 0.4}) translateY(${(1 - pop) * 40}px)`, opacity: Math.min(1, pop * 1.5) }}>
            <Bubble who="person" size={52}>
              <Typed text="My mug arrived broken." at={b(2)} cps={22} color="#fff" caret={false} />
            </Bubble>
          </div>
        </AbsoluteFill>
      </Cam>
    </Backdrop>
  );
}

function Generic() {
  const f = useF();
  const b = useBeat();
  const stamp = sp(f, b(6), 12, 200);
  const dim = ramp(f, b(6), b(7));
  return (
    <Backdrop kind="night" glow={0.6}>
      <Cam zoom={[1.1, 1.04]} y={[20, -20]}>
        <Thread>
          <Bubble who="person" size={40}>My mug arrived broken.</Bubble>
          <div style={{ position: "relative", opacity: 1 - dim * 0.45 }}>
            <Bubble who="model" size={40} width={1100} label="AI model">
              <Typed text={GENERIC} at={b(1)} cps={46} color={C.ink3} />
            </Bubble>
          </div>
          <div style={{ alignSelf: "flex-start", transform: `rotate(-6deg) scale(${2 - stamp})`, opacity: stamp, marginLeft: 40 }}>
            <div style={{ border: "4px solid #ff7a63", color: "#ff7a63", borderRadius: 16, padding: "8px 26px", fontSize: 44, fontWeight: 700, letterSpacing: "0.08em" }}>GENERIC</div>
          </div>
        </Thread>
      </Cam>
    </Backdrop>
  );
}

function Everyone() {
  return (
    <Backdrop kind="night" glow={0.8}>
      <Cam zoom={[1, 1.06]}>
        <AbsoluteFill style={{ display: "grid", placeItems: "center" }}>
          <Headline lines={[["Every", "AI", "model", "starts", "out"], [{ t: "sounding", color: "#7c8ba1" }, { t: "like", color: "#7c8ba1" }, { t: "everyone", color: "#7c8ba1" }, { t: "else.", color: "#7c8ba1" }]]} size={104} color={C.nightInk} at={2} stagger={5} />
        </AbsoluteFill>
      </Cam>
    </Backdrop>
  );
}

function YourTeam() {
  const f = useF();
  const b = useBeat();
  const glow = interpolate(f, [b(4), b(8)], [0.8, 2.6], clamp);
  return (
    <Backdrop kind="night" glow={glow}>
      <Cam zoom={[1, 1.1]}>
        <AbsoluteFill style={{ display: "grid", placeItems: "center" }}>
          <Headline lines={[["What", "if", "it", "sounded", "like"], [{ t: "your", grad: true }, { t: "team?", grad: true }]]} size={124} color={C.nightInk} at={2} stagger={6} />
        </AbsoluteFill>
      </Cam>
    </Backdrop>
  );
}

function Reveal() {
  const f = useF();
  const b = useBeat();
  const pop = sp(f, 0, 13, 140);
  const pulse = usePulse(8, 2);
  return (
    <Backdrop kind="light" glow={1.3}>
      <Cam zoom={[1, 1.05]}>
        <AbsoluteFill style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 40 }}>
          <div style={{ transform: `scale(${(0.7 + pop * 0.3) * (1 + pulse * 0.012)})`, opacity: Math.min(1, pop * 2) }}>
            <Wordmark size={190} />
          </div>
          <Headline lines={[["Train", "an", "AI", "model", "on", { t: "your", grad: true }, { t: "own", grad: true }, { t: "data.", grad: true }]]} size={70} weight={550} at={b(1.5)} stagger={3} />
          <Appear at={b(4)}>
            <Pill size={28}>For NeoDevX teams</Pill>
          </Appear>
        </AbsoluteFill>
      </Cam>
    </Backdrop>
  );
}

function AddData() {
  const f = useF();
  const b = useBeat();
  return (
    <StepScene n={1} title="Add your examples" sub="Questions, and the answers your team would give.">
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <Card style={{ width: 1180, display: "flex", alignItems: "center", gap: 20, marginBottom: 8, opacity: ramp(f, 0, 10) }} pad={24}>
          <div style={{ fontSize: 26, fontWeight: 600 }}>support-replies.jsonl</div>
          <Pill tone="good" size={20}>60 examples · ready</Pill>
        </Card>
        {[0, 1, 2, 3, 4].map((i) => (
          <Appear key={i} at={b(0.5 + i * 0.75)} dy={30}>
            <ExampleRow i={i} n={i + 1} width={1180} />
          </Appear>
        ))}
      </div>
    </StepScene>
  );
}

function PickModel() {
  const f = useF();
  const b = useBeat();
  const cur = useCursor([[0, 1500, 900], [b(2.6), 1240, 470], [b(6), 1240, 470]], [b(3)]);
  return (
    <>
      <StepScene n={2} title="Pick a starting model" sub="Plain words, not model jargon.">
        <div style={{ transform: "scale(0.86)" }}>
          <ModelGrid pick={ramp(f, b(3), b(3) + 6)} width={1240} />
        </div>
      </StepScene>
      <Cursor x={cur.x} y={cur.y} pressed={cur.pressed} />
    </>
  );
}

function Start() {
  const f = useF();
  const b = useBeat();
  const cur = useCursor([[0, 1500, 950], [b(3.4), 1700, 800], [b(6), 1700, 800]], [b(4)]);
  const started = f >= b(4) + 3;
  return (
    <>
      <StepScene n={3} title="See the price, then start" sub="Nothing is spent until you press Start.">
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 26 }}>
          <ReviewCard width={1120} />
          <Btn pressed={cur.pressed} kind={started ? "good" : "primary"} size={30}>
            {started ? "Starting ✓" : "Start training"}
          </Btn>
        </div>
      </StepScene>
      <Cursor x={cur.x} y={cur.y} pressed={cur.pressed} />
    </>
  );
}

function Training() {
  const f = useF();
  const b = useBeat();
  const p = interpolate(f, [b(0.5), b(7)], [0, 1], { ...clamp, easing: easeInOut });
  return (
    <Backdrop kind="light">
      <Cam zoom={[1.08, 1]} y={[30, 0]}>
        <AbsoluteFill style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 26 }}>
          <TrainCard p={p} width={1300} />
          <Card style={{ width: 1300 }} pad={34}>
            <div style={{ fontSize: 30, fontWeight: 650, marginBottom: 6 }}>How learning is going</div>
            <div style={{ fontSize: 24, color: C.ink2, marginBottom: 18, opacity: ramp(f, b(3), b(4)) }}>Learning well: the line is going down.</div>
            <LossChart p={p} w={1230} h={250} />
          </Card>
        </AbsoluteFill>
      </Cam>
    </Backdrop>
  );
}

function Better() {
  const b = useBeat();
  return (
    <Backdrop kind="white">
      <Cam zoom={[1, 1.05]}>
        <AbsoluteFill style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 56 }}>
          <Headline lines={[["Did", "it", "get", { t: "better?", grad: true }]]} size={120} at={0} stagger={4} />
          <ScoreBars a={b(1.5)} b={b(5)} big width={1300} />
          <Appear at={b(5)}>
            <div style={{ fontSize: 32, color: C.ink2 }}>Answers that match your team's, on questions it never saw in training.</div>
          </Appear>
        </AbsoluteFill>
      </Cam>
    </Backdrop>
  );
}

function SameQuestion() {
  const f = useF();
  const b = useBeat();
  const badge = sp(f, b(6), 13, 180);
  return (
    <Backdrop kind="light">
      <Cam zoom={[1.04, 1]}>
        <div style={{ position: "absolute", top: 150, width: "100%", textAlign: "center" }}>
          <Headline lines={[["Same", "question."], [{ t: "Your", grad: true }, { t: "team's", grad: true }, { t: "voice.", grad: true }]]} size={70} at={0} stagger={4} />
        </div>
        <div style={{ position: "absolute", left: 380, right: 380, top: 430, display: "flex", flexDirection: "column", gap: 26 }}>
          <Appear at={b(1)}>
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <Bubble who="person" size={36}>My mug arrived broken.</Bubble>
            </div>
          </Appear>
          <Appear at={b(2)}>
            <div style={{ position: "relative" }}>
              <Bubble who="model" tone="tuned" size={36} width={1100} label="Your model">
                <Typed text={TUNED} at={b(2.3)} cps={62} color={C.good} />
              </Bubble>
              <div style={{ position: "absolute", right: -20, top: -24, transform: `scale(${badge}) rotate(${(1 - badge) * 30}deg)` }}>
                <Pill tone="good" size={26}>Better</Pill>
              </div>
            </div>
          </Appear>
        </div>
      </Cam>
    </Backdrop>
  );
}

function UseIt() {
  const f = useF();
  const b = useBeat();
  const shown = Math.floor(interpolate(f, [b(1), b(3)], [0, 11], clamp));
  return (
    <Backdrop kind="light">
      <Cam zoom={[1, 1.04]} x={[20, -20]}>
        <div style={{ position: "absolute", left: 130, top: 360, width: 600 }}>
          <Headline lines={[["Use", "it", "like"], [{ t: "OpenAI.", grad: true }]]} size={96} align="left" at={0} stagger={4} />
          <Appear at={b(4)} style={{ marginTop: 24 }}>
            <div style={{ fontSize: 30, color: C.ink2, lineHeight: 1.4 }}>Same code you already use.<br />Change one address.</div>
          </Appear>
        </div>
        <div style={{ position: "absolute", left: 760, top: 190 }}>
          <Code shown={shown} focus={f > b(4) ? [3] : []} dim={0.45 * ramp(f, b(4), b(5))} width={1080} size={26} />
        </div>
      </Cam>
    </Backdrop>
  );
}

export const { Film: SoundLikeYou, frames: SOUND_FRAMES } = makeFilm(
  "night",
  [
    { C: Customer, beats: 8 },
    { C: Generic, beats: 8, tr: "fade" },
    { C: Everyone, beats: 8, tr: "blur" },
    { C: YourTeam, beats: 8, tr: "fade" },
    { C: Reveal, beats: 8, tr: "iris", trLen: 14 },
    { C: AddData, beats: 6, tr: "whip" },
    { C: PickModel, beats: 6, tr: "push" },
    { C: Start, beats: 6, tr: "push" },
    { C: Training, beats: 8, tr: "zoom" },
    { C: Better, beats: 8, tr: "wipe" },
    { C: SameQuestion, beats: 10, tr: "pushUp" },
    { C: UseIt, beats: 8, tr: "blur" },
    { C: () => <EndCard tagline="Make AI sound like your team." />, beats: 8, tr: "fade" },
  ],
  C.night,
);
