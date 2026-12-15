// Original launch-trailer music, synthesized from scratch (no samples, no
// third-party audio), so every track is ours to use anywhere.
// node scripts/make-music.mjs  ->  public/track-<n>.wav
import { writeFileSync } from "node:fs";

const SR = 44100;

function makeTrack({ seconds, bpm, root, progression, seed, drop, file }) {
  const n = Math.floor(seconds * SR);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const beat = 60 / bpm;
  const bar = beat * 4;
  let s = seed;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const hz = (semi) => 440 * 2 ** ((root + semi - 69) / 12);
  const add = (t0, dur, fn, gain = 1, pan = 0) => {
    const a = Math.max(0, Math.floor(t0 * SR));
    const b = Math.min(n, Math.floor((t0 + dur) * SR));
    for (let i = a; i < b; i++) {
      const v = fn((i - a) / SR) * gain;
      L[i] += v * (1 - pan) * 0.5 * 2 ** 0;
      R[i] += v * (1 + pan) * 0.5;
    }
  };
  const env = (t, a, d) => (t < a ? t / a : Math.exp(-(t - a) / d));
  const saw = (f, t) => 2 * ((f * t) % 1) - 1;

  const intro = drop; // seconds before the beat comes in
  // Pads: detuned saws through a soft lowpass-ish smoothing, chord per bar.
  for (let t = 0, k = 0; t < seconds; t += bar, k++) {
    const chord = progression[k % progression.length];
    for (const semi of chord) {
      for (const det of [-0.12, 0.11]) {
        const f = hz(semi + 12) * 2 ** (det / 12);
        let y = 0;
        add(t, bar + 0.4, (tt) => {
          const x = saw(f, tt);
          y += (x - y) * 0.06; // one-pole lowpass
          return y * Math.min(1, tt / 0.6) * Math.min(1, (bar + 0.4 - tt) / 0.4);
        }, 0.07, det > 0 ? 0.5 : -0.5);
      }
    }
  }
  // Arp: 16ths over the chord, bright pluck.
  for (let t = intro / 2, i = 0; t < seconds - 0.2; t += beat / 4, i++) {
    const chord = progression[Math.floor(t / bar) % progression.length];
    const semi = chord[i % chord.length] + 24 + (i % 8 >= 4 ? 12 : 0);
    const f = hz(semi);
    add(t, 0.25, (tt) => Math.sin(2 * Math.PI * f * tt + 0.6 * Math.sin(2 * Math.PI * f * 2 * tt)) * env(tt, 0.004, 0.08),
      t < intro ? 0.06 : 0.09, i % 2 ? 0.35 : -0.35);
  }
  // Drums + bass after the drop.
  for (let t = intro; t < seconds - 0.1; t += beat) {
    // kick
    add(t, 0.45, (tt) => Math.sin(2 * Math.PI * (45 + 120 * Math.exp(-tt * 28)) * tt) * env(tt, 0.002, 0.16), 0.9);
    // offbeat hat
    add(t + beat / 2, 0.08, () => (rand() * 2 - 1), 0.12, 0.2);
    add(t + beat / 4 * 3, 0.04, () => (rand() * 2 - 1), 0.05, -0.2);
    const beatIndex = Math.round((t - intro) / beat);
    if (beatIndex % 2 === 1) {
      // clap: two noise bursts
      for (const o of [0, 0.012, 0.024]) add(t + o, 0.18, (tt) => (rand() * 2 - 1) * env(tt, 0.001, 0.05), 0.22);
    }
    // sidechained bass on the offbeat 8ths
    const chord = progression[Math.floor(t / bar) % progression.length];
    const f = hz(chord[0] - 12);
    for (const o of [beat / 2]) {
      let y = 0;
      add(t + o, beat / 2, (tt) => {
        const x = saw(f, tt) + 0.5 * Math.sin(2 * Math.PI * f / 2 * tt);
        y += (x - y) * 0.15;
        return y * env(tt, 0.01, 0.18);
      }, 0.35);
    }
  }
  // Riser into the drop and an impact hit.
  add(intro - 2, 2, (tt) => (rand() * 2 - 1) * (tt / 2) ** 2, 0.18);
  add(intro, 1.6, (tt) => Math.sin(2 * Math.PI * (38 + 60 * Math.exp(-tt * 8)) * tt) * env(tt, 0.002, 0.5), 0.8);
  // Ending: let the last 2s fade out
  const fade = 2.2 * SR;
  for (let i = 0; i < n; i++) {
    const g = Math.min(1, i / (0.05 * SR), (n - i) / fade);
    L[i] = Math.tanh(L[i] * 1.2) * g * 0.85;
    R[i] = Math.tanh(R[i] * 1.2) * g * 0.85;
  }
  // 16-bit stereo WAV
  const buf = Buffer.alloc(44 + n * 4);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write("WAVE", 8);
  buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, L[i])) * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, R[i])) * 32767), 46 + i * 4);
  }
  writeFileSync(new URL(`../public/${file}`, import.meta.url), buf);
  console.log("wrote", file);
}

// i-VI-III-VII style progressions (semitones from root)
const EPIC = [[0, 3, 7], [-4, 0, 3], [3, 7, 10], [-2, 2, 5]];
const BRIGHT = [[0, 4, 7], [-5, -1, 2], [-3, 0, 4], [-7, -3, 0]];
export const TRACKS = [
  { file: "track-1.wav", seconds: 32, bpm: 124, root: 57, progression: EPIC, seed: 7, drop: 7.74 },
  { file: "track-2.wav", seconds: 32, bpm: 118, root: 55, progression: EPIC, seed: 11, drop: 4.07 },
  { file: "track-3.wav", seconds: 32, bpm: 128, root: 60, progression: BRIGHT, seed: 3, drop: 3.75 },
  { file: "track-4.wav", seconds: 32, bpm: 122, root: 62, progression: BRIGHT, seed: 19, drop: 7.87 },
];
for (const t of TRACKS) makeTrack(t);
