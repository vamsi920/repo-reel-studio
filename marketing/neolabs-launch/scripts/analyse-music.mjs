// Prints loudness, tempo and an energy curve for each soundtrack, to choose
// tracks and find their calm and lively sections. macOS (afconvert).
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const SR = 11025;
const tmp = mkdtempSync(path.join(tmpdir(), "music-"));
export function decode(file) {
  const wav = path.join(tmp, path.basename(file) + ".wav");
  execFileSync("afconvert", ["-f", "WAVE", "-d", `LEI16@${SR}`, "-c", "1", file, wav]);
  const b = readFileSync(wav);
  const d = b.indexOf("data") + 8;
  return new Int16Array(b.buffer.slice(b.byteOffset + d, b.byteOffset + b.length - ((b.length - d) % 2)));
}
const db = (x) => (20 * Math.log10(x + 1e-9)).toFixed(1);
for (const file of process.argv.slice(2)) {
  const pcm = decode(file);
  const secs = pcm.length / SR;
  let sum = 0, peak = 0;
  for (const v of pcm) { const x = v / 32768; sum += x * x; peak = Math.max(peak, Math.abs(x)); }
  const rms = Math.sqrt(sum / pcm.length);
  // energy envelope (hop 256) and onset strength for tempo
  const hop = 256, n = Math.floor(pcm.length / hop), e = new Float64Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j < hop; j++) s += (pcm[i * hop + j] / 32768) ** 2; e[i] = Math.sqrt(s / hop); }
  const fr = SR / hop, on = new Float64Array(n);
  for (let i = 1; i < n; i++) on[i] = Math.max(0, Math.log(e[i] + 1e-5) - Math.log(e[i - 1] + 1e-5));
  let best = 0, bpm = 0;
  for (let b = 70; b <= 180; b += 0.5) { const lag = (60 / b) * fr; let s = 0; for (let i = 0; i + lag + 1 < n; i++) { const k = Math.floor(i + lag), f = i + lag - k; s += on[i] * (on[k] * (1 - f) + on[k + 1] * f); } if (s > best) { best = s; bpm = b; } }
  const curve = [];
  for (let t = 0; t < Math.min(secs, 150); t += 5) { const a = Math.floor(t * fr), z = Math.floor((t + 5) * fr); let s = 0; for (let i = a; i < z && i < n; i++) s += e[i] ** 2; curve.push(db(Math.sqrt(s / (z - a)))); }
  console.log(`${path.basename(file).padEnd(16)} ${secs.toFixed(0)}s  rms ${db(rms)} dBFS  peak ${db(peak)}  crest ${(peak / rms).toFixed(1)}  ~${bpm} bpm\n   per 5 s: ${curve.join(" ")}`);
}
