import React from "react";
import { Composition } from "remotion";
import { FPS, H, W } from "./kit";
import { Introducing } from "./videos/Introducing";
import { GoalToTeam } from "./videos/GoalToTeam";
import { BuildYourBot } from "./videos/BuildYourBot";
import { EveryModule } from "./videos/EveryModule";

const DUR = 32 * FPS;

export function Root() {
  return (
    <>
      <Composition id="01-Introducing-Neo-Bots" component={Introducing} durationInFrames={DUR} fps={FPS} width={W} height={H} />
      <Composition id="02-Give-It-A-Goal" component={GoalToTeam} durationInFrames={DUR} fps={FPS} width={W} height={H} />
      <Composition id="03-Build-Your-Bot" component={BuildYourBot} durationInFrames={DUR} fps={FPS} width={W} height={H} />
      <Composition id="04-Always-On" component={EveryModule} durationInFrames={DUR} fps={FPS} width={W} height={H} />
    </>
  );
}
