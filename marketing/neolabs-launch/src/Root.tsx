import React from "react";
import { Composition } from "remotion";
import { FPS, H, W } from "./kit/theme";
import { SOUND_FRAMES, SoundLikeYou } from "./films/SoundLikeYou";
import { EXAMPLES_FRAMES, ExamplesIn } from "./films/ExamplesIn";
import { FOUR_FRAMES, FourSteps } from "./films/FourSteps";
import { QUIET_FRAMES, Quiet } from "./films/Quiet";

const FILMS = [
  { id: "1-Make-It-Sound-Like-You", component: SoundLikeYou, frames: SOUND_FRAMES },
  { id: "2-Examples-In-A-Model-Out", component: ExamplesIn, frames: EXAMPLES_FRAMES },
  { id: "3-Four-Steps", component: FourSteps, frames: FOUR_FRAMES },
  { id: "4-Quiet", component: Quiet, frames: QUIET_FRAMES },
];

export function Root() {
  return (
    <>
      {FILMS.map((f) => (
        <Composition key={f.id} id={f.id} component={f.component} durationInFrames={f.frames} fps={FPS} width={W} height={H} />
      ))}
    </>
  );
}
