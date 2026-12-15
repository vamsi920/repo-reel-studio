// Lays scenes out on the soundtrack: every cut snaps to the nearest strong hit
// of the music (within a quarter second), and the music fades out at the end.
import React from "react";
import { AbsoluteFill, Audio, Sequence, interpolate, staticFile } from "remotion";
import { HITS, type TrackKey } from "./onsets";
import { SceneCtx, clamp } from "./ui";

export type SceneDef = [React.FC, number];

export function makeFilm(scenes: SceneDef[], track: TrackKey, { overlap = 6, trim = 0 }: { overlap?: number; trim?: number } = {}) {
  const hits = HITS[track].map((h) => h - trim).filter((h) => h >= 0);
  const starts: number[] = [];
  let at = 0;
  scenes.forEach(([, d], i) => {
    let from = at;
    if (i > 0) {
      let best = from;
      let gap = 8;
      for (const h of hits) {
        const dd = Math.abs(h - from);
        if (dd < gap) {
          gap = dd;
          best = h;
        }
      }
      from = best;
    }
    starts.push(from);
    at = from + d - overlap;
  });
  const durs = scenes.map(([, d], i) => (i < scenes.length - 1 ? starts[i + 1] - starts[i] + overlap : d));
  const frames = starts[starts.length - 1] + durs[durs.length - 1];
  function Film() {
    return (
      <AbsoluteFill style={{ background: "#fff" }}>
        <Audio src={staticFile(`music/${track}.mp3`)} trimBefore={trim} volume={(f) => interpolate(f, [0, 3, frames - 50, frames], [0, 1, 1, 0], clamp)} />
        {scenes.map(([Scene], i) => (
          <Sequence key={i} from={starts[i]} durationInFrames={durs[i]}>
            <SceneCtx.Provider value={{ from: starts[i], hits }}>
              <Scene />
            </SceneCtx.Provider>
          </Sequence>
        ))}
      </AbsoluteFill>
    );
  }
  return { Film, frames };
}
