import React from "react";
import { Composition } from "remotion";
import { FPS, H, W } from "./film/ui";
import { Launch, LAUNCH_FRAMES } from "./film/Launch";

export function Root() {
  return <Composition id="Introducing-Neo-Bots" component={Launch} durationInFrames={LAUNCH_FRAMES} fps={FPS} width={W} height={H} />;
}
