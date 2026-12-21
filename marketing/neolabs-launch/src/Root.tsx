import React from "react";
import { Composition } from "remotion";
import { FPS, H, W } from "./kit/theme";
import { SOUND_FRAMES, SoundLikeYou } from "./films/SoundLikeYou";
import { EXAMPLES_FRAMES, ExamplesIn } from "./films/ExamplesIn";
import { FOUR_FRAMES, FourSteps } from "./films/FourSteps";
import { QUIET_FRAMES, Quiet } from "./films/Quiet";
import { LAUNCH_FILMS, launchFilm } from "./films/launch";
import { LAUNCH_TRACKS, type LaunchTrack } from "./kit/score";
import { Drop, LittleCube, Meet, RealRun, Simply } from "./films/cubes";

const FILMS = [
  { id: "1-Make-It-Sound-Like-You", component: SoundLikeYou, frames: SOUND_FRAMES },
  { id: "2-Examples-In-A-Model-Out", component: ExamplesIn, frames: EXAMPLES_FRAMES },
  { id: "3-Four-Steps", component: FourSteps, frames: FOUR_FRAMES },
  { id: "4-Quiet", component: Quiet, frames: QUIET_FRAMES },
  { id: "Cubes-1-Meet-NeoLabs", component: Meet.Film, frames: Meet.frames },
  { id: "Cubes-2-One-Little-Cube", component: LittleCube.Film, frames: LittleCube.frames },
  { id: "Cubes-3-Explained-Simply", component: Simply.Film, frames: Simply.frames },
  { id: "Cubes-4-The-Drop", component: Drop.Film, frames: Drop.frames },
  { id: "Cubes-5-One-Real-Run", component: RealRun.Film, frames: RealRun.frames },
  ...LAUNCH_FILMS.map((f) => {
    const { Film, frames } = launchFilm(f);
    return { id: f.id, component: Film, frames };
  }),
];
/** Every launch film with every other launch track: rendered only when asked for by its full id. */
const SWAPS = LAUNCH_FILMS.flatMap((f) =>
  (Object.keys(LAUNCH_TRACKS) as LaunchTrack[])
    .filter((track) => track !== f.track)
    .map((track) => {
      const { Film, frames } = launchFilm(f, track);
      return { id: `${f.id}-with-${track}`, component: Film, frames };
    }),
);

export function Root() {
  return (
    <>
      {[...FILMS, ...SWAPS].map((f) => (
        <Composition key={f.id} id={f.id} component={f.component} durationInFrames={f.frames} fps={FPS} width={W} height={H} />
      ))}
    </>
  );
}
