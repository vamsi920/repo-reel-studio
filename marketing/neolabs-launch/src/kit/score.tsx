// Lays a film out on its soundtrack. Every scene is measured in beats, so each
// cut lands exactly on the music. Each soundtrack is a one-minute edit of a
// longer track: its opening, then a splice (on a bar line, with a short
// crossfade) into the track's own ending, so the music finishes instead of
// fading out mid-phrase. Levels are set well below full scale so the music
// carries the film without shouting.
import React, { createContext, useContext } from "react";
import { AbsoluteFill, Audio, Easing, Sequence, interpolate, staticFile, useCurrentFrame } from "remotion";
import { C, FPS, GRADIENT, H, W, clamp } from "./theme";

export type TrackKey = "night" | "future" | "promo" | "deep" | "optim" | "orch" | "sunset" | "fbass" | "circuit" | LaunchTrack;
/** The five high-energy tracks; every launch film works with every one of them. */
export type LaunchTrack = "drive" | "pop" | "tech" | "rise" | "dnb";

/** bpm and first-beat phase measured from the audio (scripts/analyse-music.mjs);
 * segments are [first bar, number of bars] of the source track. */
export const TRACKS: Record<TrackKey, { bpm: number; phase: number; segments: [number, number][]; gain: number }> = {
  night: { bpm: 100, phase: 0.012, segments: [[0, 21], [112, 4]], gain: 0.55 },
  future: { bpm: 80, phase: 0.012, segments: [[0, 15], [38, 5]], gain: 0.42 },
  promo: { bpm: 116, phase: 0.012, segments: [[1, 25], [79, 4]], gain: 0.55 },
  deep: { bpm: 126.75, phase: 0.081, segments: [[0, 24], [47, 8]], gain: 0.85 },
  // The cube films (measured the same way).
  optim: { bpm: 123.9, phase: 0.521, segments: [[0, 25], [59, 6]], gain: 0.5 },
  orch: { bpm: 120, phase: 0.16, segments: [[0, 22], [57, 8]], gain: 0.56 },
  sunset: { bpm: 100, phase: 0.573, segments: [[0, 19], [64, 6]], gain: 0.48 },
  fbass: { bpm: 150, phase: 0.794, segments: [[0, 29], [49, 8]], gain: 0.36 },
  circuit: { bpm: 109.05, phase: 0.021, segments: [[0, 19], [29, 8]], gain: 0.4 },
  // High energy. Each edit opens on a short build and drops about six seconds in (LAUNCH_TRACKS).
  drive: { bpm: 95, phase: 1.144, segments: [[6, 16], [34, 8]], gain: 0.6 },
  pop: { bpm: 130, phase: 0.333, segments: [[1, 17], [36, 6], [61, 10]], gain: 0.5 },
  tech: { bpm: 140, phase: 0.424, segments: [[5, 19], [32, 16]], gain: 0.62 },
  rise: { bpm: 150, phase: 0.402, segments: [[4, 20], [40, 17]], gain: 0.5 },
  dnb: { bpm: 174, phase: 0, segments: [[5, 29], [74, 14]], gain: 0.55 },
};
/** Bars before the music drops in each edit. */
export const LAUNCH_TRACKS: Record<LaunchTrack, { name: string; dropBar: number }> = {
  drive: { name: "Drive Breakbeat", dropBar: 2 },
  pop: { name: "High Energy Pop", dropBar: 4 },
  tech: { name: "Technology", dropBar: 3 },
  rise: { name: "Energetic Upbeat Future Bass", dropBar: 4 },
  dnb: { name: "Epic Drum and Bass Breakbeat", dropBar: 5 },
};

export const beatFrames = (track: TrackKey) => (60 / TRACKS[track].bpm) * FPS;

export type Transition = "cut" | "fade" | "push" | "pushUp" | "zoom" | "blur" | "wipe" | "iris" | "whip" | "flash" | "rise";
const TR_LEN: Record<Transition, number> = { cut: 0, fade: 14, push: 16, pushUp: 16, zoom: 16, blur: 16, wipe: 18, iris: 20, whip: 10, flash: 8, rise: 18 };

export type SceneDef = { C: React.FC; beats: number; tr?: Transition; trLen?: number };

type Ctx = { lead: number; dur: number; bf: number; start: number };
export const SceneCtx = createContext<Ctx>({ lead: 0, dur: 300, bf: 18, start: 0 });

/** Frame within the scene, 0 at its cut (negative while it is transitioning in). */
export function useF() {
  return useCurrentFrame() - useContext(SceneCtx).lead;
}
/** The scene's length in frames and the length of one beat. */
export function useScene() {
  return useContext(SceneCtx);
}
/** Frame of beat `n` of this scene. */
export function useBeat() {
  const { bf } = useContext(SceneCtx);
  return (n: number) => Math.round(n * bf);
}
/** 1 on every `every`-th beat of the music, decaying to 0 before the next. */
export function usePulse(decay = 6, every = 1) {
  const f = useF();
  const { bf, start } = useContext(SceneCtx);
  const g = start + f;
  const step = bf * every;
  return Math.exp(-(g - Math.floor(g / step) * step) / decay);
}

const ease = Easing.bezier(0.65, 0, 0.35, 1);
const whipEase = Easing.bezier(0.75, 0, 0.15, 1);

type Look = { x?: number; y?: number; scale?: number; opacity?: number; blur?: number; clip?: string };
function incoming(t: Transition, p: number): Look {
  switch (t) {
    case "fade":
      return { opacity: p };
    case "push":
      return { x: (1 - p) * W };
    case "pushUp":
      return { y: (1 - p) * H };
    case "whip":
      return { x: (1 - p) * W, blur: Math.sin(p * Math.PI) * 26 };
    case "zoom":
      return { scale: 0.82 + 0.18 * p, opacity: Math.min(1, p * 1.6) };
    case "blur":
      return { opacity: p, blur: (1 - p) * 34, scale: 1.04 - 0.04 * p };
    case "wipe":
      return { clip: `inset(0 ${(1 - p) * 100}% 0 0)` };
    case "iris":
      return { clip: `circle(${p * 75}% at 50% 50%)` };
    case "rise":
      return { y: (1 - p) * 140, opacity: p, blur: (1 - p) * 12 };
    case "flash":
      return { opacity: p >= 0.5 ? 1 : 0 };
    default:
      return {};
  }
}
function outgoing(t: Transition, p: number): Look {
  switch (t) {
    case "push":
      return { x: -p * W * 0.35, opacity: 1 - p * 0.4 };
    case "pushUp":
      return { y: -p * H * 0.35, opacity: 1 - p * 0.4 };
    case "whip":
      return { x: -p * W, blur: Math.sin(p * Math.PI) * 26 };
    case "zoom":
      return { scale: 1 + 0.4 * p, opacity: 1 - p, blur: p * 10 };
    case "blur":
      return { blur: p * 34, opacity: 1 - p };
    case "rise":
      return { y: -p * 80, opacity: 1 - p };
    case "flash":
      return { opacity: p >= 0.5 ? 0 : 1 };
    default:
      return {};
  }
}
function toStyle(a: Look, b: Look): React.CSSProperties {
  const x = (a.x ?? 0) + (b.x ?? 0);
  const y = (a.y ?? 0) + (b.y ?? 0);
  const s = (a.scale ?? 1) * (b.scale ?? 1);
  const blur = (a.blur ?? 0) + (b.blur ?? 0);
  return {
    transform: `translate(${x}px, ${y}px) scale(${s})`,
    opacity: (a.opacity ?? 1) * (b.opacity ?? 1),
    filter: blur > 0.2 ? `blur(${blur}px)` : undefined,
    clipPath: a.clip ?? b.clip,
  };
}

export function Soundtrack({ track, frames }: { track: TrackKey; frames: number }) {
  const t = TRACKS[track];
  const bar = (4 * 60) / t.bpm;
  const xf = 4;
  let at = 0;
  return (
    <>
      {t.segments.map(([fromBar, bars], i) => {
        const first = i === 0;
        const last = i === t.segments.length - 1;
        const startF = Math.round(at * FPS);
        const lenF = Math.round(bars * bar * FPS);
        at += bars * bar;
        const from = first ? startF : startF - xf;
        const dur = Math.min(lenF + (first ? 0 : xf) + (last ? 0 : xf), frames - from);
        const src = Math.round((t.phase + fromBar * bar) * FPS) - (first ? 0 : xf);
        return (
          <Sequence key={i} from={from} durationInFrames={dur} layout="none">
            <Audio
              src={staticFile(`music/${track}.mp3`)}
              trimBefore={Math.max(0, src)}
              volume={(f) => {
                const fadeIn = first ? interpolate(f, [0, 4], [0, 1], clamp) : interpolate(f, [0, 2 * xf], [0, 1], clamp);
                const fadeOut = last ? 1 : interpolate(f, [dur - 2 * xf, dur], [1, 0], clamp);
                const end = interpolate(from + f, [frames - 50, frames], [1, 0], clamp);
                return t.gain * fadeIn * fadeOut * end;
              }}
            />
          </Sequence>
        );
      })}
    </>
  );
}

export function makeFilm(track: TrackKey, scenes: SceneDef[], bg: string = C.canvas) {
  const bf = beatFrames(track);
  let beats = 0;
  const starts = scenes.map((s) => {
    const at = Math.round(beats * bf);
    beats += s.beats;
    return at;
  });
  const frames = Math.round(beats * bf);
  const kinds = scenes.map((s, i) => (i === 0 ? "cut" : (s.tr ?? "cut")) as Transition);
  const lens = scenes.map((s, i) => (i === 0 ? 0 : (s.trLen ?? TR_LEN[kinds[i]])));
  const items = scenes.map((s, i) => {
    const lead = Math.ceil(lens[i] / 2);
    const next = i < scenes.length - 1 ? starts[i + 1] : frames;
    const tail = i < scenes.length - 1 ? Math.floor(lens[i + 1] / 2) : 0;
    return { ...s, from: starts[i] - lead, lead, dur: next - starts[i], len: next + tail - (starts[i] - lead) };
  });
  const progress = (i: number, g: number) => (lens[i] ? interpolate(g, [starts[i] - items[i].lead, starts[i] - items[i].lead + lens[i]], [0, 1], { ...clamp, easing: kinds[i] === "whip" ? whipEase : ease }) : 1);

  function Film() {
    const g = useCurrentFrame();
    return (
      <AbsoluteFill style={{ background: bg, overflow: "hidden" }}>
        <Soundtrack track={track} frames={frames} />
        {items.map((it, i) => {
          const inLook = i > 0 && lens[i] ? incoming(kinds[i], progress(i, g)) : {};
          const outLook = i < items.length - 1 && lens[i + 1] && g >= starts[i + 1] - items[i + 1].lead ? outgoing(kinds[i + 1], progress(i + 1, g)) : {};
          return (
            <Sequence key={i} from={it.from} durationInFrames={it.len}>
              <AbsoluteFill style={toStyle(inLook, outLook)}>
                <SceneCtx.Provider value={{ lead: it.lead, dur: it.dur, bf, start: starts[i] }}>
                  <it.C />
                </SceneCtx.Provider>
              </AbsoluteFill>
            </Sequence>
          );
        })}
        {items.map((it, i) => {
          if (!lens[i] || (kinds[i] !== "wipe" && kinds[i] !== "flash")) return null;
          const p = progress(i, g);
          if (p <= 0 || p >= 1) return null;
          if (kinds[i] === "flash") return <AbsoluteFill key={`o${i}`} style={{ background: "#fff", opacity: Math.sin(p * Math.PI), pointerEvents: "none" }} />;
          return <div key={`o${i}`} style={{ position: "absolute", top: 0, bottom: 0, left: p * W - 14, width: 28, background: GRADIENT, filter: "blur(6px)", opacity: Math.sin(p * Math.PI) }} />;
        })}
      </AbsoluteFill>
    );
  }
  return { Film, frames };
}
