// "Introducing Neo Bots", the one-minute cut: opens on the name, meets the
// crew at hype-cut speed, then tells the One Prompt story, all on the techno
// track from film 3. Built from the scenes of films 3 and 4.
import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { makeFilm, type SceneDef } from "./score";
import { BotCut, Punch, Slam, YouApprove, verbScenes } from "./Hype";
import { Closeup, FlyIn, Graph, OnePrompt, PromptScene } from "./Prompt";
import { BLUE, CREW, EndCard, NeoIcon, Shot, Words, clamp } from "./ui";

function Logo() {
  const frame = useCurrentFrame();
  const out = interpolate(frame, [42, 56], [1, 0], clamp);
  return (
    <Shot dur={60} zoom={[1, 1.03]} fadeIn={0}>
      <AbsoluteFill style={{ display: "grid", placeItems: "center", opacity: out, transform: `scale(${0.9 + out * 0.1})` }}>
        <NeoIcon size={230} at={4} />
      </AbsoluteFill>
    </Shot>
  );
}

function Introducing() {
  return (
    <Shot dur={56}>
      <Words lines={[{ tokens: ["Introducing"], color: "#a3a8b0", weight: 600, size: 130 }]} at={2} />
    </Shot>
  );
}

const scenes: SceneDef[] = [
  [Logo, 60],
  [Introducing, 56],
  [Slam, 84],
  [() => <Punch word="Meet" />, 16],
  [() => <Punch word="your" bg="#e8efff" />, 16],
  [() => <Punch word="new" bg="#fff1e6" />, 16],
  [() => <Punch word="team." color={BLUE} size={380} />, 32],
  ...CREW.map((_, i): SceneDef => [() => <BotCut i={i} />, 30]),
  [FlyIn, 110],
  [PromptScene, 160],
  [Graph, 300],
  ...[0, 1, 2, 3].map((i): SceneDef => [() => <Closeup i={i} dur={74} />, 74]),
  ...verbScenes(34),
  [YouApprove, 56],
  [OnePrompt, 110],
  [() => <EndCard tagline="Type a goal. Get a team." dur={180} />, 180],
];

export const { Film: Merged, frames: MERGED_FRAMES } = makeFilm(scenes, "prompt", { overlap: 2 });
