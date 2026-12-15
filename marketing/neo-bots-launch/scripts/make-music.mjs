// Original soundtrack for the Neo Bots launch film, synthesized from scratch
// (no samples, no third-party audio), so it can be used anywhere.
// Light and warm: marimba hook, soft pad, round bass, snaps and a shaker.
// node scripts/make-music.mjs  ->  public/launch.wav
import { writeFileSync } from "node:fs";

const SR = 44100;
const SECONDS = 78;
const BPM = 104;
const ROOT = 60; // C
// I - V - vi - IV, as semitones from the root
const CHORDS = [[0, 4, 7], [7, 11, 14], [9, 12, 16], [5, 9, 12]];
const DRUMS_IN = 2; // bars of marimba and pad before the groove starts
const BREAK = [17, 18]; // bars where the drums drop out for a breath

const n = SECONDS * SR;
const L = new Float32Array(n);
const R = new Float32Array(n);
const beat = 60 / BPM;
const bar = beat * 4;
let seed = 5;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const hz = (semi) => 440 * 2 ** ((ROOT + semi - 69) / 12);
const env = (t, a, d) => (t < a ? t / a : Math.exp(-(t - a) / d));
function add(t0, dur, fn, gain = 1, pan = 0) {
  const a = Math.max(0, Math.floor(t0 * SR));
  const b = Math.min(n, Math.floor((t0 + dur) * SR));
  for (let i = a; i < b; i++) {
    const v = fn((i - a) / SR) * gain;
    L[i] += v * (1 - pan) * 0.5;
    R[i] += v * (1 + pan) * 0.5;
  }
}
const bars = Math.floor(SECONDS / bar);
const lastBar = bars - 2; // the final chord rings out over the last bars

for (let k = 0; k < bars; k++) {
  const t = k * bar;
  const chord = CHORDS[k % 4];
  const end = k >= lastBar;
  // Pad: soft triangle-ish chord, slow swell
  for (const semi of chord) {
    const f = hz(semi);
    add(t, bar + 0.6, (tt) => {
      const x = Math.sin(2 * Math.PI * f * tt) + 0.25 * Math.sin(2 * Math.PI * 2 * f * tt + 0.3);
      return x * Math.min(1, tt / 0.8) * Math.min(1, (bar + 0.6 - tt) / 0.6);
    }, 0.045, semi % 2 ? 0.4 : -0.4);
  }
  if (end && k > lastBar) continue;
  // Marimba hook: eighths over the chord with a fixed rhythm
  const steps = [0, 2, 1, 2, 3, 2, 1, 2];
  const hits = end ? [1, 0, 0, 0, 0, 0, 0, 0] : [1, 0, 1, 1, 0, 1, 1, 0];
  for (let i = 0; i < 8; i++) {
    if (!hits[i]) continue;
    const tone = steps[i] === 3 ? chord[0] + 12 : chord[steps[i]];
    const f = hz(tone + 12);
    add(t + i * beat / 2, end ? bar * 2 : 0.6, (tt) =>
      (Math.sin(2 * Math.PI * f * tt) + 0.35 * Math.sin(2 * Math.PI * 4 * f * tt) * Math.exp(-tt * 30)) *
      env(tt, 0.003, end ? 1.2 : 0.22), 0.2, i % 2 ? 0.25 : -0.25);
  }
  // Round bass on beats 1 and the "and" of 2
  const bf = hz(chord[0] - 24);
  for (const o of end ? [0] : [0, beat * 1.5, beat * 3]) {
    add(t + o, end ? bar * 2 : beat * 1.2, (tt) => Math.sin(2 * Math.PI * bf * tt) * env(tt, 0.01, end ? 1.4 : 0.35), 0.32);
  }
  // Drums
  if (k < DRUMS_IN || BREAK.includes(k) || end) continue;
  for (let b = 0; b < 4; b++) {
    const tb = t + b * beat;
    add(tb, 0.3, (tt) => Math.sin(2 * Math.PI * (50 + 90 * Math.exp(-tt * 30)) * tt) * env(tt, 0.002, 0.11), 0.55);
    if (b % 2 === 1) {
      // snap: short bright noise burst through a crude highpass
      let p = 0;
      add(tb, 0.12, (tt) => { const x = rand() * 2 - 1; const y = x - p; p = x; return y * env(tt, 0.001, 0.025); }, 0.35, 0.15);
    }
    for (let s = 0; s < 4; s++) {
      let p = 0;
      add(tb + s * beat / 4, 0.05, (tt) => { const x = rand() * 2 - 1; const y = x - p; p = x; return y * env(tt, 0.001, 0.012); },
        s % 2 ? 0.05 : 0.08, -0.3);
    }
  }
}

for (let i = 0; i < n; i++) {
  const g = Math.min(1, i / (0.02 * SR), (n - i) / (1.5 * SR));
  L[i] = Math.tanh(L[i] * 1.1) * g * 0.9;
  R[i] = Math.tanh(R[i] * 1.1) * g * 0.9;
}
const buf = Buffer.alloc(44 + n * 4);
buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write("WAVE", 8);
buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
buf.write("data", 36); buf.writeUInt32LE(n * 4, 40);
for (let i = 0; i < n; i++) {
  buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, L[i])) * 32767), 44 + i * 4);
  buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, R[i])) * 32767), 46 + i * 4);
}
writeFileSync(new URL("../public/launch.wav", import.meta.url), buf);
console.log("wrote public/launch.wav", SECONDS, "s at", BPM, "bpm");
