import React from "react";
import { Composition } from "remotion";
import { FPS, H, W } from "./film/ui";
import { Launch, LAUNCH_FRAMES } from "./film/Launch";
import { Chaos, CHAOS_FRAMES } from "./film/Chaos";
import { Prompt, PROMPT_FRAMES } from "./film/Prompt";
import { Hype, HYPE_FRAMES } from "./film/Hype";
import { Day, DAY_FRAMES } from "./film/Day";
import { Merged, MERGED_FRAMES } from "./film/Merged";

const FILMS = [
  { id: "1-Introducing-Neo-Bots", component: Launch, frames: LAUNCH_FRAMES },
  { id: "2-Chaos-to-Calm", component: Chaos, frames: CHAOS_FRAMES },
  { id: "3-One-Prompt-A-Whole-Team", component: Prompt, frames: PROMPT_FRAMES },
  { id: "4-Meet-Your-New-Team", component: Hype, frames: HYPE_FRAMES },
  { id: "5-A-Day-With-Your-Bots", component: Day, frames: DAY_FRAMES },
  { id: "6-Introducing-Neo-Bots-1min", component: Merged, frames: MERGED_FRAMES },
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
