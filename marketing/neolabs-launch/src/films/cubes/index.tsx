// Five one-minute cube films. Each opens by introducing NeoLabs, then tells the
// same product in a different way. Lengths are in beats of the film's track.
// Numbers are from one real run: 60 examples (54 to learn from, 6 held back),
// Qwen 2.5 0.5B on an A40 at $0.59 an hour, 21 steps, loss 3.32 to 0.09, two
// minutes, held-back score 20% to 63%.
import React from "react";
import { interpolate } from "remotion";
import { type Hero, type Shot, makeCubeFilm } from "../../cubes/film";
import { Block, Chat, CodeLine, End, GENERIC, In, Say, Score, Stat, TUNED } from "../../cubes/words";
import { type Word, easeInOut } from "../../kit/motion";
import { useF, useScene } from "../../kit/score";
import { clamp } from "../../kit/theme";

const RIGHT: [number, number] = [420, 0];
const LEFT: [number, number] = [-430, 0];
const g = (t: string): Word => ({ t, grad: true });
const ice = (t: string): Word => ({ t, color: "#6ff2ff" });
const NEOLABS = { name: "word", text: "NeoLabs", brandFrom: 3 } as const;
const ease01 = (u: number) => u * u * (3 - 2 * u);
const learn = (u: number) => ease01(Math.min(1, u * 1.08));

/** The real run's loss after each step (the same readings the landing page shows). */
const LOSS = [3.32, 3.32, 2.48, 2.09, 1.68, 1.36, 1.25, 1.05, 0.88, 0.76, 0.61, 0.4, 0.43, 0.39, 0.35, 0.17, 0.17, 0.15, 0.17, 0.15, 0.1, 0.094];

/** Step and loss while the block rolls down. */
function Learning({ dark }: { dark?: boolean }) {
  const f = useF();
  const { dur } = useScene();
  const u = learn(Math.max(0, Math.min(1, f / dur)));
  const step = Math.round(21 * u);
  return (
    <In at={2} style={{ display: "flex", gap: 18 }}>
      <Stat dark={dark} label="Practice round" width={250}>{step} of 21</Stat>
      <Stat dark={dark} label="Mistake score" width={240}>{LOSS[step]!.toFixed(2)}</Stat>
    </In>
  );
}

const Close = ({ line, dark }: { line: string; dark?: boolean }) => <End line={line} dark={dark} />;
const ARCH_END: Partial<Shot> = { act: { name: "arch" }, cam: { az: [-0.5, 0.2], d: [1.75, 1.6] }, shift: [0, -185] };

// ---------------------------------------------------------------- 1
export const Meet = makeCubeFilm(
  [
    { beats: 4, act: { name: "swarm" }, cam: { az: [-0.4, 0], el: [0.3, 0.1], d: [1.5, 1.1] } },
    { beats: 12, act: NEOLABS, shift: [0, -30], cam: { az: [-0.22, 0.12], d: [1.04, 0.94] }, ui: () => <><Say place="top" size={56} at={1.5} lines={[["Introducing"]]} /><Say place="bottom" size={66} lines={[["Train", "your", "own", "AI", "model."]]} sub="No AI experts needed." at={4} subAt={6} /></> },
    { beats: 8, act: { name: "model", size: "large" }, shift: RIGHT, ui: () => <Say lines={[["AI", "already", "knows"], [g("a"), g("lot.")]]} /> },
    { beats: 8, act: { name: "bubble" }, shift: [450, 0], cam: { d: [1.25, 1.1] }, ui: () => <Say lines={[["But", "it", "doesn't"], ["know", g("you.")]]} sub="Not your product, your customers or how your team talks." /> },
    { beats: 9, act: { name: "sheets", count: 4 }, shift: RIGHT, cam: { d: [1.25, 1.1] }, ui: () => <Say step={1} lines={[["Bring", "your"], [g("best"), g("answers.")]]} sub="A simple file: what people ask, and what your team would say." /> },
    { beats: 8, act: { name: "report", badShare: 0, heldShare: 0.1 }, shift: [0, 90], cam: { az: [0.25, -0.1] }, ui: () => <Say place="top" size={76} lines={[["We", "check", g("every"), g("line.")]]} sub="And fix the common problems for you." /> },
    { beats: 8, act: { name: "shelf", total: 4, live: 1 }, shift: [0, 100], cam: { d: [1.15, 1] }, ui: () => <Say place="top" size={76} step={2} lines={[["Pick", "a", g("starting"), g("model.")]]} /> },
    { beats: 4, act: { name: "rocket", launching: false }, shift: RIGHT, fly: [0.9, 0.35], ui: () => <Say step={3} at={1} lines={[["Press", g("Start.")]]} /> },
    { beats: 6, act: { name: "rocket", launching: true }, shift: RIGHT, cam: { el: [0, -0.15] }, ui: () => <Say at={0} size={76} lines={[["You", "see", "the", "time"], ["and", "price", g("first.")]]} /> },
    { beats: 13, act: { name: "landscape", progress: 0 }, p: learn, shift: [500, 60], cam: { az: [-0.35, 0.1], d: [1.62, 1.5] }, ui: () => <Say size={88} lines={[["Then", "it"], [g("learns.")]]} sub="Every round, fewer mistakes."><Learning /></Say> },
    { beats: 13, act: { name: "scores", before: 0.2, after: 0.63 }, shift: RIGHT, cam: { d: [1.12, 1] }, ui: () => <Say size={84} lines={[["See", "how", "much"], [g("better"), "it", "got."]]}><In at={1.5}><Score /></In><In at={5}><div style={{ fontSize: 32, color: "#44566a", width: 640 }}>Answers that match your team's, on questions it had never seen. From a real run.</div></In></Say> },
    { beats: 11, act: { name: "serve", busy: true }, shift: [-470, 0], cam: { d: [1.6, 1.5] }, ui: () => <Say place="right" step={4} size={84} lines={[["Use", "it", g("anywhere.")]]} sub="Change one line in the app you already have."><CodeLine at={3} width={720} /></Say> },
    { beats: 6, act: { name: "jar", progress: 0.35 }, p: (u) => 0.1 + 0.3 * u, shift: RIGHT, fly: [0.9, 0.35], ui: () => <Say at={1} lines={[["A", "budget"], ["that", g("stops.")]]} sub="Set a monthly limit. Work stops when you reach it." subAt={2} size={88} /> },
    { beats: 14, ...ARCH_END, ui: () => <Close line="Your data. Your model. Four steps." /> } as Shot,
  ],
  { track: "optim", tone: "light" },
);

// ---------------------------------------------------------------- 2
const rest = (x: number, y: number, s = 0.2, z = 1.1): Hero => ({ x, y, z, s });
function Card() {
  return (
    <Block place="right" gap={22}>
      <Chat dark label="How your team answers" answer={TUNED} good at={1} answerAt={3} width={760} />
    </Block>
  );
}
export const LittleCube = makeCubeFilm(
  [
    { beats: 12, act: NEOLABS, shift: [0, -40], cam: { az: [0.3, -0.1], d: [1.25, 0.95] }, ui: () => <Say dark place="bottom" size={52} at={6} lines={[["A", "short", "story", "about", "one", "good", "answer."]]} /> },
    { beats: 8, act: { name: "alone" }, hero: rest(0, 0, 0.62, 0), cam: { az: [0, 0.4], d: [1.5, 1.05] }, ui: () => <Say dark place="bottom" size={64} lines={[["This", "is", "one", ice("good"), ice("answer"), "from", "your", "team."]]} at={1} /> },
    { beats: 12, act: { name: "alone" }, hero: rest(0, 0, 0.8, 0), shift: LEFT, cam: { az: [0.2, 0.6], d: [1, 0.92] }, ui: Card },
    { beats: 9, act: { name: "crowd", n: 60, cols: 10, missing: 24 }, hero: { x: -0.23, y: 0.23, z: 0.05, s: 0.34 }, shift: [0, 105], cam: { az: [-0.35, 0.05], d: [1.22, 1.14] }, ui: () => <Say dark place="top" size={76} lines={[["Your", "team", "has", ice("more"), ice("like"), ice("it.")]]} sub="Sixty is enough to start." /> },
    { beats: 9, act: { name: "feed", chosen: true }, hero: (t) => ({ x: interpolate(t, [0.8, 3.6], [-1.3, 1.2], { ...clamp, easing: easeInOut }), y: 0.2 + Math.sin(interpolate(t, [0.8, 3.6], [0, Math.PI], clamp)) * 0.9, z: 0.9, s: interpolate(t, [3, 3.7], [0.22, 0.02], clamp) }), shift: [0, 80], ui: () => <Say dark place="top" size={76} lines={[["NeoLabs", "shows", "them", "to", "an", ice("AI"), ice("model.")]]} /> },
    { beats: 14, act: { name: "network", progress: 0 }, p: learn, shift: [450, 0], cam: { az: [-0.6, 0.15], d: [1.4, 1.2] }, ui: () => <Say dark lines={[["At", "first,"], ["it", "guesses."], ["Then", "it"], [ice("gets"), ice("it.")]]} size={88}><Learning dark /></Say> },
    { beats: 10, act: { name: "exam" }, shift: [0, 90], cam: { az: [0.25, -0.2], d: [1.15, 1] }, ui: () => <Say dark place="top" size={76} lines={[["Next,", "a", ice("test.")]]} sub="With questions it has never seen." /> },
    { beats: 13, act: { name: "scores", before: 0.2, after: 0.63 }, shift: RIGHT, cam: { d: [1.12, 1] }, ui: () => <Say dark size={84} lines={[["It", "answers", "more"], ["like", ice("your"), ice("team.")]]}><In at={2}><Score dark a={2} b={6} /></In><In at={6}><div style={{ fontSize: 30, color: "#93a5ba" }}>Answers that match the team's. A real run.</div></In></Say> },
    { beats: 9, act: { name: "serve", busy: true }, hero: (t) => ({ x: interpolate(t, [0, 4.4], [0.1, 3.4], clamp), y: 0.1, z: 0.9, s: 0.24 }), shift: [0, 70], cam: { az: [-0.3, 0.15], d: [1.15, 1.05] }, ui: () => <Say dark place="top" size={76} lines={[["Now", "everyone", "gets", "that", ice("good"), ice("answer.")]]} /> },
    { beats: 8, act: { name: "ripple" }, hero: (t) => rest(0, 0.45 + Math.abs(Math.sin(t * 2.2)) * 0.35, 0.3, 0), shift: [0, 60], ui: () => <Say dark place="top" size={76} lines={[["One", "good", "answer,", ice("everywhere.")]]} /> },
    { beats: 16, ...ARCH_END, hero: rest(0, -0.35, 0.2, 0), ui: () => <Close dark line="Teach an AI to answer like your team." /> } as Shot,
  ],
  { track: "orch", tone: "dark", fly: [1.5, 0.7], pulse: 0.008, handheld: 0.04, particles: 0.22 },
);

// ---------------------------------------------------------------- 3
export const Simply = makeCubeFilm(
  [
    { beats: 10, act: { name: "word", text: "What is\nNeoLabs?", maxHeight: 2.7, width: 5 }, cam: { az: [-0.25, 0.15], d: [1.15, 1] }, ui: () => <Say place="bottom" size={48} at={4} lines={[["Explained", "in", "one", "minute."]]} /> },
    { beats: 7, act: { name: "model", size: "medium" }, shift: RIGHT, ui: () => <Say size={86} lines={[["Think", "of", "AI", "as"], ["a", g("bright"), g("new")], [g("teammate.")]]} /> },
    { beats: 9, act: { name: "bubble" }, shift: [-440, 0], cam: { d: [1.3, 1.2] }, ui: () => <Block place="right"><Chat label="AI on day one" answer={GENERIC} at={0.5} answerAt={2} width={740} /><In at={6}><div style={{ fontSize: 40, fontWeight: 600 }}>Polite, but not much help.</div></In></Block> },
    { beats: 7, act: { name: "swarm", spread: 0.5 }, shift: [470, 0], ui: () => <Say size={86} lines={[["A", "new", "teammate"], ["learns", "by"], [g("example.")]]} sub="So does AI." subAt={4} /> },
    { beats: 9, act: { name: "sheets", count: 5 }, shift: RIGHT, cam: { d: [1.25, 1.1] }, ui: () => <Say step={1} size={84} lines={[["Show", "it", g("how")], [g("you"), g("answer.")]]} sub="Your real questions, with your best replies." /> },
    { beats: 10, act: { name: "landscape", progress: 0 }, p: learn, shift: [500, 60], cam: { az: [-0.3, 0.1], d: [1.62, 1.5] }, ui: () => <Say step={2} size={84} lines={[["It", g("practises.")]]} sub="Every round, fewer mistakes."><Learning /></Say> },
    { beats: 7, act: { name: "exam" }, shift: [0, 100], cam: { d: [1.2, 1.05] }, ui: () => <Say place="top" step={3} size={76} lines={[["It", "takes", "a", g("test.")]]} /> },
    { beats: 9, act: { name: "scores", before: 0.2, after: 0.63 }, shift: RIGHT, ui: () => <Say size={80} lines={[["And", "you", "see"], ["the", g("marks.")]]}><In at={1.5}><Score a={1.5} b={4} /></In><In at={4}><div style={{ fontSize: 32, color: "#44566a", width: 640 }}>Answers that match your team's, from a real run.</div></In></Say> },
    { beats: 10, act: { name: "serve", busy: true }, shift: [-470, 0], cam: { d: [1.62, 1.52] }, ui: () => <Block place="right"><In at={1.4}><div style={{ fontSize: 72, fontWeight: 680, letterSpacing: "-.035em" }}>Then it goes to work.</div></In><Chat good label="Your model on NeoLabs" answer={TUNED} at={2} answerAt={3} width={760} /></Block> },
    { beats: 7, act: { name: "asleep" }, shift: RIGHT, cam: { d: [1.25, 1.1] }, ui: () => <Say size={84} lines={[["No", "one", "asking?"], ["It", g("takes"), g("a"), g("nap.")]]} sub="Idle models switch off, so they stop costing money." /> },
    { beats: 15, ...ARCH_END, ui: () => <Close line="Teach AI the way your team works." /> } as Shot,
  ],
  { track: "sunset", tone: "light", fly: [1.3, 0.6], pulse: 0.012 },
);

// ---------------------------------------------------------------- 4
const big = (text: string, tone: Shot["tone"], beats: number, o: { color?: string; width?: number; brandFrom?: number } = {}): Shot => ({
  beats,
  tone,
  act: { name: "word", text, width: o.width ?? 5.6, brandFrom: o.brandFrom ?? 0, color: o.color, maxHeight: 2.1 },
  fly: [0.5, 0.18],
  cam: { az: [beats % 4 ? 0.35 : -0.35, 0.05], d: [1.02, 0.86] },
});
const Tag = ({ children, dark }: { children: Word[]; dark?: boolean }) => <Say dark={dark} place="bottom" size={70} at={0.5} lines={[children]} />;
const quick: Partial<Shot> = { fly: [0.6, 0.22] };
export const Drop = makeCubeFilm(
  [
    { beats: 4, act: { name: "swarm" }, cam: { az: [-1, 0], el: [0.5, 0.1], d: [1.7, 0.9] } },
    { beats: 12, act: NEOLABS, fly: [0.7, 0.25], shift: [0, -40], cam: { az: [0.35, -0.12], d: [1.15, 0.92] }, ui: () => <Say dark place="bottom" size={64} at={5} lines={[["Your", "own", "AI", "model,", ice("in"), ice("minutes.")]]} /> },
    big("Bring", "light", 4),
    big("your data", "light", 4),
    { beats: 8, ...quick, tone: "light", act: { name: "drop", dragging: true, filled: false }, shift: [0, -40], cam: { az: [-0.6, 0.3], d: [1.15, 1] }, ui: () => <Tag>{["Questions", "in.", g("Best"), g("answers"), g("in.")]}</Tag> },
    { beats: 8, ...quick, tone: "light", act: { name: "check" }, shift: [0, -40], cam: { az: [0.4, -0.2] }, ui: () => <Tag>{["Every", "line", g("checked.")]}</Tag> },
    big("Pick", "brand", 4, { color: "#ffffff" }),
    big("a model", "brand", 4, { color: "#ffffff" }),
    { beats: 8, ...quick, act: { name: "orbits", rings: 6, speed: 1.6, weight: 1.2 }, shift: [0, -40], cam: { az: [-0.5, 0.5], d: [1.2, 0.95] }, ui: () => <Tag dark>{["Any", "open", "model", ice("on"), ice("Hugging"), ice("Face.")]}</Tag> },
    big("Start", "light", 4),
    { beats: 8, ...quick, tone: "light", act: { name: "rocket", launching: true }, shift: [0, -50], cam: { az: [-0.3, 0.3], el: [0, -0.2], d: [1.15, 1.05] }, ui: () => <Tag>{["Time", "and", "price", g("shown"), g("first.")]}</Tag> },
    { beats: 16, ...quick, act: { name: "landscape", progress: 0 }, p: learn, shift: [490, 60], cam: { az: [-0.6, 0.12], d: [1.6, 1.42] }, ui: () => <Say dark size={104} lines={[["Watch", "it"], [ice("learn.")]]}><Learning dark /></Say> },
    big("20%", "dark", 6, { color: "#7f93ab", width: 4 }),
    big("63%", "dark", 6, { width: 4.4 }),
    { beats: 12, ...quick, act: { name: "scores", before: 0.2, after: 0.63 }, shift: RIGHT, cam: { az: [-0.4, 0.2], d: [1.05, 0.95] }, ui: () => <Say dark size={84} at={0} lines={[["More", "answers"], ["like", ice("your"), ice("team's.")]]} sub="Tested on questions it had never seen. From a real run." /> },
    big("Ship it", "light", 4),
    { beats: 12, ...quick, tone: "light", act: { name: "serve", busy: true }, shift: [-530, 0], cam: { d: [1.65, 1.55] }, ui: () => <Say place="right" size={96} at={0.5} lines={[["Change"], [g("one"), g("line.")]]}><CodeLine at={1.5} width={740} /></Say> },
    big("Yours.", "brand", 6, { color: "#ffffff" }),
    { beats: 18, ...ARCH_END, fly: [0.9, 0.4], tone: "light", ui: () => <Close line="Your own AI model, in four steps." /> } as Shot,
  ],
  { track: "fbass", tone: "dark", pulse: 0.03, particles: 0.2 },
);

// ---------------------------------------------------------------- 5
const num = (text: string, beats: number, width: number, ui: React.FC, extra: Partial<Shot> = {}): Shot => ({ beats, act: { name: "word", text, width, maxHeight: 2.2 }, shift: [0, -60], cam: { az: [-0.3, 0.15], d: [1.05, 0.92] }, fly: [0.9, 0.35], ui, ...extra });
const Under = ({ lines, sub }: { lines: Word[]; sub?: string }) => <Say dark place="bottom" size={64} lines={[lines]} sub={sub} />;
export const RealRun = makeCubeFilm(
  [
    { beats: 12, act: NEOLABS, shift: [0, -50], cam: { az: [-0.3, 0.15], d: [1.2, 0.95] }, ui: () => <Say dark place="bottom" size={58} at={4} lines={[["Where", "teams", "train", "their", "own", ice("AI"), ice("models.")]]} sub="Here is one real training run, start to finish." subAt={6} /> },
    num("60", 8, 3.4, () => <Under lines={["examples", "of", ice("good"), ice("answers.")]} sub="Questions people ask, and what the team would reply." />),
    { beats: 8, act: { name: "crowd", n: 60, cols: 10, held: 6 }, shift: [0, 100], cam: { az: [0.25, -0.1], d: [1.22, 1.14] }, ui: () => <Say dark place="top" size={68} lines={[["54", "to", "learn", "from.", ice("6"), ice("kept"), ice("secret.")]]} sub="The secret ones are for the test later." /> },
    { beats: 6, act: { name: "chip" }, shift: RIGHT, fly: [0.9, 0.35], cam: { d: [1.15, 1] }, ui: () => <Say dark size={84} at={1} lines={[["A", "computer"], [ice("switches"), ice("on.")]]} sub="Rented for this run only: $0.59 an hour." subAt={2} /> },
    { beats: 6, act: { name: "fill" }, shift: RIGHT, fly: [0.9, 0.35], cam: { d: [1.15, 1.05] }, ui: () => <Say dark size={84} at={0} lines={[["A", "small", "AI"], [ice("loads"), ice("in.")]]} sub="Qwen 2.5, free and open." subAt={1} /> },
    { beats: 16, act: { name: "landscape", progress: 0 }, p: learn, shift: [500, 60], cam: { az: [-0.5, 0.1], d: [1.62, 1.45] }, ui: () => <Say dark lines={[["It", ice("practises.")]]} size={96} sub="Each round: answer, compare, adjust."><Learning dark /></Say> },
    num("2 min", 8, 5.2, () => <Under lines={["of", "training.", ice("That's"), ice("all.")]} />),
    { beats: 8, act: { name: "exam" }, shift: [0, 90], cam: { az: [0.25, -0.15], d: [1.15, 1] }, ui: () => <Say dark place="top" size={72} lines={[["Now", "the", ice("secret"), ice("questions.")]]} sub="Before on the left. After on the right." /> },
    { beats: 14, act: { name: "scores", before: 0.2, after: 0.63 }, shift: RIGHT, cam: { d: [1.12, 0.98] }, ui: () => <Say dark size={80} lines={[["Three", "times"], ["the", ice("score.")]]}><In at={1.5}><Score dark a={1.5} b={5} /></In><In at={5}><div style={{ fontSize: 32, color: "#b9c6d8", width: 640 }}>How often its answers match the team's.</div></In></Say> },
    { beats: 8, act: { name: "serve", busy: true }, shift: [0, 70], cam: { az: [-0.3, 0.15], d: [1.15, 1.05] }, ui: () => <Say dark place="top" size={72} lines={[["Ready", "to", "use", "in", ice("your"), ice("app.")]]} /> },
    { beats: 14, ...ARCH_END, ui: () => <Close dark line="Your turn. Bring your best answers." /> } as Shot,
  ],
  { track: "circuit", tone: "dark", pulse: 0.018 },
);
