// Five one-minute launch films about NeoLabs itself: what it is, what it does
// and how it works. No sample conversations. Built the way strong launch films
// are: the name within three seconds, then one short claim and one picture at
// a time, and the name again at the end. Written in seconds; the engine puts
// every cut on a beat of whichever launch track is chosen.
import React from "react";
import { type LaunchShot, type Tone, makeLaunchFilm } from "../../cubes/film";
import { End, In, Say, Score } from "../../cubes/words";
import type { Word } from "../../kit/motion";
import type { LaunchTrack } from "../../kit/score";

const RIGHT: [number, number] = [420, 0];
const UP: [number, number] = [0, -60];
const DOWN: [number, number] = [0, 100];
const NAME = { name: "word", text: "NeoLabs", brandFrom: 3 } as const;
const learn = (u: number) => u * u * (3 - 2 * u);

/** "Plain words *accent words*" into lines of words; a slash breaks the line. */
function words(text: string, dark?: boolean): Word[][] {
  let hot = false;
  return text.split("/").map((line) =>
    line
      .trim()
      .split(" ")
      .map((raw) => {
        if (raw.startsWith("*")) hot = true;
        const w: Word = hot ? (dark ? { t: raw.replaceAll("*", ""), color: "#6ff2ff" } : { t: raw.replaceAll("*", ""), grad: true }) : raw;
        if (raw.endsWith("*")) hot = false;
        return w;
      }),
  );
}
type Opt = Partial<LaunchShot> & { sub?: string; step?: number; size?: number; at?: number };
const split = ({ sub, step, size, at, ...shot }: Opt) => ({ say: { sub, step, size, at }, shot });
const dim = (t?: Tone) => t === "dark" || t === "brand";

/** Words on the left, cubes on the right. */
const side = (secs: number, act: LaunchShot["act"], text: string, o: Opt = {}): LaunchShot => {
  const { say, shot } = split(o);
  const dark = dim(shot.tone);
  return { secs, act, shift: RIGHT, cam: { az: [-0.3, 0.15], d: [1.18, 1.02] }, ...shot, ui: () => <Say dark={dark} size={say.size ?? 100} step={say.step} at={say.at ?? 0.7} sub={say.sub} lines={words(text, dark)} /> };
};
/** Words above, a wide act below. */
const over = (secs: number, act: LaunchShot["act"], text: string, o: Opt = {}): LaunchShot => {
  const { say, shot } = split(o);
  const dark = dim(shot.tone);
  return { secs, act, shift: DOWN, cam: { az: [-0.28, 0.14], d: [1.18, 1.04] }, ...shot, ui: () => <Say dark={dark} place="top" size={say.size ?? 84} step={say.step} at={say.at ?? 0.7} sub={say.sub} lines={words(text, dark)} /> };
};
/** A giant word made of cubes, with a line under it if there is one. */
const giant = (secs: number, text: string, line?: string, o: Partial<LaunchShot> & { width?: number; color?: string } = {}): LaunchShot => {
  const { width = 5.6, color, ...shot } = o;
  const dark = dim(shot.tone);
  return {
    secs,
    act: { name: "word", text, width, maxHeight: line ? 1.9 : 2.2, color: color ?? (shot.tone === "brand" ? "#ffffff" : undefined) },
    fly: [0.5, 0.18],
    shift: line ? UP : [0, 0],
    cam: { az: [-0.32, 0.1], d: [1.06, 0.9] },
    ...shot,
    ui: line ? () => <Say dark={dark} place="bottom" size={70} at={0.8} lines={words(line, dark)} /> : undefined,
  };
};
const open = (secs: number, line: string, tone?: Tone): LaunchShot => ({ secs, tone, act: { name: "swarm" }, shift: [0, 130], cam: { az: [-0.8, 0], el: [0.1, -0.05], d: [1.7, 1.15] }, ui: () => <Say dark={dim(tone)} place="top" size={120} at={0.6} lines={words(line, dim(tone))} /> });
const name = (secs: number, line: string, tone?: Tone): LaunchShot => ({ secs, tone, act: NAME, fly: [0.7, 0.28], shift: [0, -50], cam: { az: [-0.3, 0.14], d: [1.12, 0.92] }, ui: () => <Say dark={dim(tone)} place="bottom" size={70} at={1.4} lines={words(line, dim(tone))} /> });
const close = (secs: number, line: string, tone?: Tone): LaunchShot => ({ secs, tone, act: { name: "arch" }, fly: [0.9, 0.4], cam: { az: [-0.5, 0.2], d: [1.75, 1.6] }, shift: [0, -185], ui: () => <End dark={dim(tone)} line={line} at={1.2} /> });
const hill: Partial<LaunchShot> = { p: learn, shift: [500, 60], cam: { az: [-0.4, 0.1], d: [1.62, 1.46] } };
const result = (secs: number, text: string, tone?: Tone): LaunchShot => ({
  secs,
  tone,
  act: { name: "scores", before: 0.2, after: 0.63 },
  shift: RIGHT,
  cam: { az: [-0.3, 0.15], d: [1.1, 0.98] },
  ui: () => (
    <Say dark={dim(tone)} size={88} at={0.6} lines={words(text, dim(tone))}>
      <In at={1}>
        <Score dark={dim(tone)} a={1} b={3.4} />
      </In>
      <In at={2.6}>
        <div style={{ fontSize: 32, opacity: 0.75 }}>Test score before and after one real training run</div>
      </In>
    </Say>
  ),
});

// 1. The whole product, start to finish: closest to "Meet NeoLabs".
const FACTORY: LaunchShot[] = [
  open(2.4, "Introducing"),
  name(4.2, "The place to build your *own AI*"),
  { ...over(3.4, { name: "feed", chosen: true }, "Your data in. *Your AI out.*"), drop: true },
  side(3.4, { name: "model", size: "large" }, "Start with a/*ready-made/AI model*", { sub: "Pick from the open models on Hugging Face." }),
  side(3.4, { name: "sheets", count: 4 }, "Add what/*your team/knows*", { sub: "Upload a file. That's the hard part done." }),
  over(3, { name: "report", badShare: 0, heldShare: 0.1 }, "Every line *checked for you*"),
  side(3, { name: "rocket", launching: true }, "Press/*Start*", { size: 130, sub: "Time and price shown first." }),
  side(5, { name: "landscape", progress: 0 }, "Watch it/*get smarter*", { ...hill, sub: "Live, round by round." }),
  over(3.4, { name: "exam" }, "Then it *takes a test*", { sub: "On questions it has never seen." }),
  result(5, "See how much/*better it got*"),
  over(3.6, { name: "serve", busy: true }, "Plug it into *any app*", { cam: { az: [-0.3, 0.1], d: [1.2, 1.1] } }),
  side(3.2, { name: "jar", progress: 0.3 }, "Never spend/*more than/you planned*", { sub: "Set a monthly budget. It stops there.", size: 88 }),
  over(3.2, { name: "journey", done: [true, true, true, true], next: 4 }, "Data. Train. Test. *Launch.*"),
  giant(2.6, "All in one", undefined, { tone: "brand" }),
  close(7.2, "Build your own AI. No experts needed."),
];

// 2. One platform, four giant words: each is a thing NeoLabs does.
const FOUR_WORDS: LaunchShot[] = [
  open(1.8, "This is", "brand"),
  name(4.6, "One platform to make *your own AI*"),
  { ...giant(2.2, "Prepare", undefined, { tone: "brand" }), drop: true },
  over(3, { name: "drop", dragging: true, filled: false }, "Drop in *your data*", { fly: [0.6, 0.22] }),
  over(2.8, { name: "check" }, "Problems *found and fixed*", { fly: [0.6, 0.22] }),
  giant(2.2, "Train", undefined, { tone: "brand" }),
  over(3, { name: "orbits", rings: 6, speed: 1.6, weight: 1.2 }, "Choose *any open model*", { fly: [0.6, 0.22] }),
  side(3, { name: "chip" }, "The computer/*comes to you*", { sub: "NeoLabs rents a powerful one, only while you train.", size: 88 }),
  side(4.4, { name: "landscape", progress: 0 }, "Follow it/*live*", { ...hill, size: 120 }),
  giant(2.2, "Prove", undefined, { tone: "brand" }),
  result(4.6, "Before and after,/*side by side*"),
  over(2.8, { name: "bubble" }, "Chat with it *yourself*", { fly: [0.6, 0.22] }),
  giant(2.2, "Launch", undefined, { tone: "brand" }),
  over(3.4, { name: "serve", busy: true }, "Live in *your app*", { cam: { az: [-0.3, 0.1], d: [1.2, 1.1] } }),
  side(3, { name: "asleep" }, "Not in use?/*Costs nothing*", { sub: "Idle models switch themselves off.", size: 92 }),
  close(7.4, "Prepare. Train. Prove. Launch."),
];

// 3. Then and now: dark and heavy before the drop, bright and simple after it.
const THEN_NOW: LaunchShot[] = [
  { ...name(3, "Making your own AI *just got easy*", "dark"), cam: { az: [0.3, -0.1], d: [1.25, 0.98] } },
  over(3.2, { name: "pile" }, "It used to take *a whole team*", { tone: "dark", sub: "Scripts. Servers. Specialists.", at: 0.4 }),
  { ...giant(2.6, "Not now", undefined, { tone: "light" }), drop: true },
  side(3.4, { name: "drop", dragging: true, filled: false }, "No scripts./*Just upload*", { sub: "Your file is checked and tidied for you." }),
  side(3.4, { name: "chip" }, "No servers./*Just press Start*", { sub: "NeoLabs switches a powerful computer on, then off.", size: 92 }),
  side(3.4, { name: "network", progress: 0 }, "No specialists./*Just four steps*", { p: learn, cam: { az: [-0.5, 0.1], d: [1.4, 1.2] }, shift: [440, 0], size: 92 }),
  giant(2.4, "So simple", undefined, { tone: "brand" }),
  side(4.8, { name: "landscape", progress: 0 }, "It learns/*from you*", { ...hill, sub: "Watch the mistakes go down, live." }),
  result(5, "And you can/*see the proof*"),
  side(3.2, { name: "ripple" }, "Use it/*everywhere*", { sub: "Your website, your app, your tools." }),
  side(3, { name: "jar", progress: 0.3 }, "Spend what/*you decide*", { sub: "A monthly limit that really stops." }),
  giant(2.4, "Your data", undefined, { tone: "brand" }),
  giant(2.4, "Your model", undefined, { tone: "brand" }),
  giant(2.4, "Your rules", undefined, { tone: "brand" }),
  close(7.4, "AI training, finally made simple."),
];

// 4. Why it matters: everyone has the same AI, so build one that is yours.
const YOURS: LaunchShot[] = [
  { ...name(3.4, "For AI that's *truly yours*"), cam: { az: [-0.4, 0.1], d: [1.3, 0.95] } },
  over(3, { name: "crowd", n: 60, cols: 10 }, "Everyone uses *the same AI*", { at: 0.4, cam: { az: [-0.35, 0.05], d: [1.22, 1.12] } }),
  { ...giant(2.8, "Build yours", undefined, { tone: "brand" }), drop: true },
  side(3.4, { name: "sheets", count: 5 }, "It learns/*your way/of working*", { size: 92 }),
  side(3, { name: "bubble" }, "Your tone", { size: 130, cam: { d: [1.25, 1.1] } }),
  side(3, { name: "model", size: "own" }, "Your products", { size: 112 }),
  side(3, { name: "key" }, "Your rules", { size: 130 }),
  giant(2.4, "NeoLabs", "makes it *easy*", { tone: "brand" }),
  over(3.4, { name: "shelf", total: 4, live: 1 }, "Pick *a model*", { step: 1 }),
  over(3.2, { name: "report", badShare: 0, heldShare: 0.1 }, "Add *your data*", { step: 2, shift: [0, 130], cam: { az: [-0.28, 0.14], d: [1.3, 1.18] } }),
  side(4.6, { name: "landscape", progress: 0 }, "Let it/*train*", { ...hill, step: 3, size: 120 }),
  over(3.4, { name: "serve", busy: true }, "Put it *to work*", { step: 4, shift: [0, 130], cam: { az: [-0.3, 0.1], d: [1.3, 1.2] } }),
  result(4.8, "Better at/*your work*"),
  over(3, { name: "pack" }, "Download it. *It's yours.*"),
  close(7.4, "Stop sharing AI. Start building yours."),
];

// 5. Five things to know: a countdown with giant numbers.
const FIVE: LaunchShot[] = [
  open(2, "Introducing"),
  name(4.6, "Train your own AI. *Here's why.*"),
  { ...giant(1.9, "5", undefined, { width: 2, tone: "brand" }), drop: true },
  side(3.6, { name: "feed", chosen: true }, "It learns/*from your data*", { sub: "So it answers the way you would.", cam: { az: [-0.3, 0.1], d: [1.6, 1.5] }, shift: [470, 0], size: 90 }),
  giant(1.9, "4", undefined, { width: 2, tone: "brand" }),
  over(3.6, { name: "journey", done: [true, true, false, false], next: 2 }, "It's *four simple steps*", { sub: "Pick a model. Add data. Train. Use it." }),
  giant(1.9, "3", undefined, { width: 2, tone: "brand" }),
  side(4.6, { name: "landscape", progress: 0 }, "You watch it/*happen live*", { ...hill, size: 92, sub: "Progress, time left and cost." }),
  giant(1.9, "2", undefined, { width: 2, tone: "brand" }),
  result(5, "You get/*real proof*"),
  giant(1.9, "1", undefined, { width: 1.2, tone: "brand" }),
  side(3.6, { name: "jar", progress: 0.3 }, "You control/*the cost*", { sub: "Price shown first. A budget that stops." }),
  { secs: 2.6, act: { name: "rocket", launching: true }, tone: "brand", shift: [0, 40], cam: { az: [-0.4, 0.2], el: [0, -0.15], d: [1.25, 1.1] } },
  over(3.4, { name: "serve", busy: true }, "And it's *ready for your app*", { cam: { az: [-0.3, 0.1], d: [1.2, 1.1] } }),
  close(7.6, "Your data. Your AI. Four steps."),
];

const style = { tone: "light" as const, pulse: 0.022 };
export const LAUNCH_FILMS: { id: string; shots: LaunchShot[]; track: LaunchTrack }[] = [
  { id: "Launch-1-Data-In-AI-Out", shots: FACTORY, track: "pop" },
  { id: "Launch-2-Four-Words", shots: FOUR_WORDS, track: "drive" },
  { id: "Launch-3-Then-And-Now", shots: THEN_NOW, track: "tech" },
  { id: "Launch-4-Build-Yours", shots: YOURS, track: "rise" },
  { id: "Launch-5-Five-Reasons", shots: FIVE, track: "dnb" },
];
export const launchFilm = (film: (typeof LAUNCH_FILMS)[number], track: LaunchTrack = film.track) => makeLaunchFilm(film.shots, style, track);
