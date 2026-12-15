// Finds the strong hits (drums, accents) in each soundtrack and writes them to
// src/film/onsets.ts, so scene cuts land on the music. macOS only: decodes the
// MP3s with the system's afconvert.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { TRACKS } from "./get-music.mjs";

const SR = 11025;
const tmp = mkdtempSync(path.join(tmpdir(), "hits-"));
const out = {};
for (const { key } of TRACKS) {
  const wav = path.join(tmp, `${key}.wav`);
  execFileSync("afconvert", ["-f", "WAVE", "-d", `LEI16@${SR}`, "-c", "1", `public/music/${key}.mp3`, wav]);
  const b = readFileSync(wav);
  const d = b.indexOf("data") + 8;
  const pcm = new Int16Array(b.buffer.slice(b.byteOffset + d, b.byteOffset + b.length - ((b.length - d) % 2)));
  const hop = 128;
  const n = Math.floor(pcm.length / hop);
  const e = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = 0; j < hop; j++) s += (pcm[i * hop + j] / 32768) ** 2;
    e[i] = Math.sqrt(s / hop);
  }
  const fps = SR / hop;
  const N = Math.min(n - 1, Math.floor(fps * 95));
  const on = new Float64Array(N);
  for (let i = 1; i < N; i++) on[i] = Math.max(0, Math.log(e[i] + 1e-5) - Math.log(e[i - 1] + 1e-5));
  // A hit is a local peak well above the average onset strength around it.
  const W = Math.round(fps * 1.5);
  const keep = [];
  for (let i = 2; i < N - 2; i++) {
    if (on[i] < on[i - 1] || on[i] < on[i + 1]) continue;
    let s = 0;
    let c = 0;
    for (let k = Math.max(0, i - W); k < Math.min(N, i + W); k++, c++) s += on[k];
    if (on[i] <= (s / c) * 3.2) continue;
    const last = keep[keep.length - 1];
    if (last && i / fps - last[0] < 0.22) {
      if (on[i] > last[1]) keep[keep.length - 1] = [i / fps, on[i]];
    } else keep.push([i / fps, on[i]]);
  }
  out[key] = keep.map(([t]) => Math.round(t * 30));
  console.log(key, out[key].length, "hits");
}
let ts = "// Strong hits (frames at 30 fps) in each soundtrack, measured from the audio by\n// scripts/find-hits.mjs. Scene cuts snap to the nearest one.\nexport const HITS = {\n";
for (const [k, v] of Object.entries(out)) ts += `  ${k}: [${v.join(", ")}],\n`;
writeFileSync("src/film/onsets.ts", ts + "} as const;\nexport type TrackKey = keyof typeof HITS;\n");
