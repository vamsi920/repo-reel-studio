// Acts that exist only in the films: words and numbers built out of cubes, a
// swarm, and the one bright cube that the second film follows.
import { clamp01, rand } from "./math";
import { CUBES, type Cube, type Live, makeScene, type Scene, type SceneSpec } from "./scenes";

/** Cubes on stage: the app's scenes use the first 1700, words use them all, the rest drift as particles. */
export const TOTAL = 5200;

type RGB = readonly [number, number, number];
export function rgb(hex: string): RGB {
  const ch = (a: number) => {
    const v = parseInt(hex.slice(a, a + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return [ch(1), ch(3), ch(5)];
}
const CYAN = rgb("#18b4dc");
const BLUE = rgb("#0b81b7");
const INDIGO = rgb("#5b6cf0");
const INK = rgb("#0d2c47");
const WHITE = rgb("#ffffff");
const ICE = rgb("#8deeff");
const AMBER = rgb("#ff9d0a");
const GHOST = rgb("#93a5ba");

export function paint(c: Cube, col: RGB, k = 1) {
  c.r += (col[0] - c.r) * k;
  c.g += (col[1] - c.g) * k;
  c.b += (col[2] - c.b) * k;
}
export function flow(c: Cube, u: number, k = 1) {
  const v = clamp01(u);
  const [a, b, f] = v < 0.5 ? [CYAN, BLUE, v * 2] : [BLUE, INDIGO, v * 2 - 1];
  paint(c, [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f], k);
}

const R = (() => {
  const r = rand(909);
  return Array.from({ length: TOTAL }, () => [r(), r(), r(), r()] as const);
})();

/** Loose cubes drifting round the stage, always there, always behind the act. */
export function drift(i: number, c: Cube, t: number, dark: boolean, amount: number) {
  const [a, b, d, e] = R[i]!;
  // In daylight small specks read as dirt: fewer, bigger and paler there.
  const limit = dark ? amount : amount * 0.3;
  if (e > limit) return;
  const angle = a * Math.PI * 2 + t * (0.03 + b * 0.05);
  const radius = 3.6 + b * 5.5;
  c.x = Math.cos(angle) * radius;
  c.z = Math.sin(angle) * radius * 0.7 - 2.6;
  c.y = (d - 0.5) * 6.4 + Math.sin(t * 0.5 + a * 20) * 0.16;
  if (c.z > 0.6) return;
  const s = (dark ? 0.16 : 0.5) + (e / Math.max(0.01, limit)) ** 3 * 0.75;
  c.sx = c.sy = c.sz = s;
  c.rx = t * (0.2 + a * 0.5) + b * 6;
  c.ry = t * (0.15 + b * 0.5) + d * 6;
  flow(c, d);
  if (!dark) paint(c, WHITE, 0.4);
}

export type WordOptions = {
  /** Width of the whole word in world units. */
  width?: number;
  /** Characters from this index on take the brand sweep; the ones before are ink (or white in the dark). */
  brandFrom?: number;
  color?: string;
  weight?: number;
  depth?: number;
  y?: number;
  maxHeight?: number;
};

/** A word or number made of cubes, sampled from the product typeface. */
export function word(text: string, o: WordOptions = {}): Scene {
  const { width = 5.4, brandFrom = 0, weight = 700, y = 0, maxHeight = 1.9 } = o;
  const F = 320;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const font = `${weight} ${F}px Outfit`;
  ctx.font = font;
  const lines = text.split("\n");
  const w = Math.max(...lines.map((l) => ctx.measureText(l).width));
  const lineH = F * 0.98;
  canvas.width = Math.ceil(w) + 40;
  canvas.height = Math.ceil(lineH * lines.length + F * 0.35);
  ctx.font = font;
  ctx.textBaseline = "alphabetic";
  // Red marks the plain part, green the brand part.
  lines.forEach((line, li) => {
    const x0 = 20 + (w - ctx.measureText(line).width) / 2;
    const base = F * 0.95 + li * lineH;
    const cut = li === 0 ? Math.min(line.length, brandFrom) : 0;
    ctx.fillStyle = "#f00";
    ctx.fillText(line.slice(0, cut), x0, base);
    ctx.fillStyle = "#0f0";
    ctx.fillText(line.slice(cut), x0 + ctx.measureText(line.slice(0, cut)).width, base);
  });
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  type P = { px: number; py: number; brand: boolean };
  let pts: P[] = [];
  let step = 6;
  let depth = o.depth ?? 3;
  for (; step < 60; step += 0.5) {
    pts = [];
    for (let py = step / 2; py < canvas.height; py += step)
      for (let px = step / 2; px < canvas.width; px += step) {
        const k = (Math.floor(py) * canvas.width + Math.floor(px)) * 4;
        if (img[k + 3]! > 120) pts.push({ px, py, brand: img[k + 1]! > img[k]! });
      }
    if (pts.length * depth <= TOTAL * 0.9) break;
  }
  const ys = pts.map((p) => p.py);
  const xs = pts.map((p) => p.px);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min(width / (x1 - x0 + step), maxHeight / (y1 - y0 + step));
  const unit = step * scale;
  const total = pts.length * depth;
  // Shuffled, so a word gathers from everywhere instead of being typed.
  const order = Array.from({ length: total }, (_, k) => k);
  const r = rand(5 + text.length);
  for (let k = total - 1; k > 0; k--) {
    const j = Math.floor(r() * (k + 1));
    [order[k], order[j]] = [order[j]!, order[k]!];
  }
  const solid = o.color ? rgb(o.color) : null;
  const half = ((x1 - x0) * scale) / 2;
  return {
    view: { pos: [0, 0.35, 7.2], look: [0, y * 0.3, 0] },
    place(i, c, live) {
      if (i >= total) return;
      const k = order[i]!;
      const p = pts[Math.floor(k / depth)]!;
      const x = (p.px - (x0 + x1) / 2) * scale;
      const u = (x + half) / (2 * half || 1);
      const sweep = Math.exp(-(((((live.t * 0.34) % 1.7) * 1.5 - 0.25 - u) / 0.05) ** 2));
      c.x = x;
      c.y = ((y0 + y1) / 2 - p.py) * scale + y + Math.sin(live.t * 1.3 + u * 5) * 0.025;
      c.z = ((k % depth) - (depth - 1) / 2) * unit + sweep * 0.09;
      c.sx = c.sy = c.sz = (unit / 0.1) * 0.93;
      if (solid) paint(c, solid);
      else if (p.brand) flow(c, brandFrom ? (u - 0.45) * 1.6 : u);
      else paint(c, live.dark ? WHITE : INK);
      paint(c, ICE, sweep * 0.75);
    },
  };
}

/** Everything loose, turning like a slow galaxy. */
export function swarm(spread = 1): Scene {
  return {
    view: { pos: [0, 1.5, 6.6], look: [0, 0, 0] },
    place(i, c, live) {
      const [a, b, d, e] = R[i]!;
      const radius = (0.35 + b ** 0.7 * 3.2) * spread;
      const angle = a * Math.PI * 2 + live.t * (0.75 / (0.5 + radius)) + radius * 1.3;
      c.x = Math.cos(angle) * radius;
      c.z = Math.sin(angle) * radius;
      c.y = (d - 0.5) * (0.35 + 1.1 / (0.6 + radius)) + Math.sin(live.t + a * 12) * 0.05;
      c.sx = c.sy = c.sz = 0.16 + e * 0.42;
      c.rx = live.t * 0.7 + a * 6;
      c.ry = live.t * 0.5 + b * 6;
      flow(c, radius / 3.4);
      paint(c, ICE, Math.max(0, 0.7 - radius));
    },
  };
}

/** Nothing but the hero cube, on an empty floor. */
export const alone: Scene = { view: { pos: [0, 0.5, 5], look: [0, 0, 0] }, place: () => undefined };

/** Exactly `n` cubes in a grid: the examples, one cube each. `held` of them are set aside. */
export function crowd(n: number, cols: number, held = 0, missing = -1): Scene {
  const rows = Math.ceil(n / cols);
  const per = 27;
  return {
    view: { pos: [0, 0.9, 6.2], look: [0, 0, 0] },
    place(i, c, live) {
      const which = Math.floor(i / per);
      if (which >= n || which === missing) return;
      const k = i % per;
      const col = which % cols;
      const row = Math.floor(which / cols);
      const aside = which >= n - held;
      const pop = clamp01((live.t - which * 0.012) * 4);
      const hop = Math.max(0, Math.sin(live.t * 2.2 - col * 0.45 - row * 0.3)) ** 6 * 0.1;
      c.x = (col - (cols - 1) / 2) * 0.46 + ((k % 3) - 1) * 0.1 + (aside ? 0.42 * clamp01((live.t - 1.6) * 1.4) : 0) - (held ? 0.2 : 0);
      c.y = ((rows - 1) / 2 - row) * 0.46 + ((Math.floor(k / 3) % 3) - 1) * 0.1 + hop;
      c.z = (Math.floor(k / 9) - 1) * 0.1;
      c.sx = c.sy = c.sz = 0.98 * pop;
      if (aside) paint(c, live.t > 1.6 ? AMBER : INDIGO, 0.92);
      else flow(c, col / cols);
    },
  };
}

export type ActSpec =
  | SceneSpec
  | ({ name: "word"; text: string } & WordOptions)
  | { name: "swarm"; spread?: number }
  | { name: "alone" }
  | { name: "crowd"; n: number; cols: number; held?: number; missing?: number };

const cache = new Map<string, { scene: Scene; own: boolean }>();
/** The act for a spec; `own` acts place every cube, the app's place the first 1700. */
export function act(spec: ActSpec) {
  const key = JSON.stringify(spec);
  let hit = cache.get(key);
  if (!hit) {
    hit =
      spec.name === "word"
        ? { scene: word(spec.text, spec), own: true }
        : spec.name === "swarm"
          ? { scene: swarm(spec.spread), own: true }
          : spec.name === "alone"
            ? { scene: alone, own: false }
            : spec.name === "crowd"
              ? { scene: crowd(spec.n, spec.cols, spec.held, spec.missing), own: false }
              : { scene: makeScene(spec), own: false };
    cache.set(key, hit);
  }
  return hit;
}
export { CUBES, AMBER, GHOST, ICE, WHITE };
export type { Cube, Live };
