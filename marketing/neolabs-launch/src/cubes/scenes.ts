// Copied from the NeoLabs app (web/app/components/cubes/scenes.ts), so the films
// show the same acts people see in the product.
import { archPath, clamp01, ease, rand } from "./math";

type ModelSize = "tiny" | "small" | "medium" | "large";

/*
 * What the cubes do in the console. Every scene answers one question: where
 * should cube i be right now? The stage flies the cubes from whatever they were
 * doing into the new answer, so moving from "waiting" to "training" is the same
 * cubes rearranging themselves, never a cut.
 *
 * Scenes only show what is known. Progress, scores, budget and counts come from
 * the real run; where nothing is measured the motion says "working", not "80%".
 */

export type SceneSpec =
  | { name: "journey"; done: readonly boolean[]; next: number }
  | { name: "sheets"; count: number }
  | { name: "drop"; dragging: boolean; filled: boolean }
  | { name: "check" }
  | { name: "report"; badShare: number; heldShare: number }
  | { name: "model"; size: ModelSize | "own"; asleep?: boolean }
  | { name: "feed"; chosen: boolean }
  | { name: "orbits"; rings: number; speed: number; weight: number }
  | { name: "rocket"; launching: boolean }
  | { name: "queue" }
  | { name: "chip" }
  | { name: "fill" }
  | { name: "landscape"; progress: number }
  | { name: "network"; progress: number }
  | { name: "exam" }
  | { name: "pack" }
  | { name: "scores"; before: number; after: number }
  | { name: "arch" }
  | { name: "pile" }
  | { name: "asleep" }
  | { name: "shelf"; total: number; live: number }
  | { name: "serve"; busy: boolean }
  | { name: "bubble" }
  | { name: "key" }
  | { name: "code" }
  | { name: "jar"; progress: number }
  | { name: "unplugged" }
  | { name: "lost" }
  | { name: "ripple" };

export type SceneName = SceneSpec["name"];

export const CUBES = 1700;
export const CUBE = 0.1;

type RGB = readonly [number, number, number];
type V3 = readonly [number, number, number];

/** One cube, reset before every scene call. Colours are linear, 0..1. */
export type Cube = {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  rx: number;
  ry: number;
  rz: number;
  r: number;
  g: number;
  b: number;
};

export type Live = {
  /** Seconds since this scene took over. */
  t: number;
  /** The real progress (or level), eased so it never jumps. */
  p: number;
  dark: boolean;
};

export type Scene = {
  view: { pos: V3; look: V3 };
  /** Leave a cube untouched to keep it out of the scene. */
  place: (i: number, c: Cube, live: Live) => void;
};

function rgb(hex: string): RGB {
  const channel = (at: number) => {
    const v = parseInt(hex.slice(at, at + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return [channel(1), channel(3), channel(5)];
}

const CYAN = rgb("#18b4dc");
const BLUE = rgb("#0b81b7");
const INDIGO = rgb("#5b6cf0");
const VIOLET = rgb("#8b5cf6");
const ICE = rgb("#8deeff");
const WHITE = rgb("#ffffff");
const GREEN = rgb("#22c06a");
const AMBER = rgb("#ff9d0a");
const RED = rgb("#ef4444");
const GHOST_LIGHT = rgb("#c2d0df");
const GHOST_DARK = rgb("#3b495f");
const STEEL = rgb("#7f93ab");

function paint(c: Cube, color: RGB, amount = 1) {
  c.r += (color[0] - c.r) * amount;
  c.g += (color[1] - c.g) * amount;
  c.b += (color[2] - c.b) * amount;
}
const ghost = (c: Cube, live: Live, amount = 1) => paint(c, live.dark ? GHOST_DARK : GHOST_LIGHT, amount);

/** The brand sweep: cyan, blue, indigo. */
function flow(c: Cube, u: number, amount = 1) {
  const v = clamp01(u);
  const [a, b, f] = v < 0.5 ? [CYAN, BLUE, v * 2] : [BLUE, INDIGO, v * 2 - 1];
  paint(c, [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f], amount);
}

function at(c: Cube, x: number, y: number, z: number, s = 1) {
  c.x = x;
  c.y = y;
  c.z = z;
  c.sx = c.sy = c.sz = s;
}
function grow(c: Cube, k: number) {
  c.sx *= k;
  c.sy *= k;
  c.sz *= k;
}
const bell = (d: number, width: number) => Math.exp(-((d / width) ** 2));
const fract = (v: number) => v - Math.floor(v);

/** Per-cube randomness, the same every time. */
const R = (() => {
  const r = rand(77);
  return Array.from({ length: CUBES }, () => [r(), r(), r(), r()] as const);
})();
const rnd = (i: number) => R[i % CUBES]!;

/** Turn a point round the vertical axis. */
function yaw(c: Cube, angle: number, ox = 0, oz = 0) {
  const x = c.x - ox;
  const z = c.z - oz;
  c.x = ox + x * Math.cos(angle) + z * Math.sin(angle);
  c.z = oz - x * Math.sin(angle) + z * Math.cos(angle);
  c.ry += angle;
}

const FRONT = { pos: [0, 0.7, 6.4], look: [0, 0, 0] } as const;
const ABOVE = { pos: [0, 2.6, 5.6], look: [0, -0.1, 0] } as const;

// ---------------------------------------------------------------- shapes

type Voxel = { x: number; y: number; z: number; ch: string };

/** Little pictures drawn as text, `depth` cubes thick. Each letter is a colour the scene decides. */
function bitmap(rows: readonly string[], step: number, depth = 2): Voxel[] {
  const h = rows.length;
  const w = Math.max(...rows.map((row) => row.length));
  const out: Voxel[] = [];
  rows.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      if (ch === " " || ch === ".") return;
      for (let d = 0; d < depth; d++) {
        out.push({ x: (x - (w - 1) / 2) * step, y: ((h - 1) / 2 - y) * step, z: (d - (depth - 1) / 2) * step, ch });
      }
    });
  });
  return out;
}

const Z_ART = ["###", "..#", ".#.", "#..", "###"];
const Z = bitmap(Z_ART, 0.07, 1);

/** Three Zs floating up: resting, costing nothing. */
function snore(k: number, c: Cube, t: number, x: number, y: number) {
  const which = Math.floor(k / Z.length);
  const v = Z[k % Z.length]!;
  const u = fract(t * 0.16 + which / 3);
  const s = 0.4 + u * 1.1;
  at(c, x + v.x * s + u * 1.15 + Math.sin(u * 7) * 0.05, y + v.y * s + u * 1.35, 0.35, 0.6 * s * Math.sin(u * Math.PI));
  paint(c, INDIGO);
  paint(c, CYAN, u);
}
const SNORE = Z.length * 3;

const LATTICE_SIDE: Record<ModelSize | "own", number> = { tiny: 5, small: 7, medium: 9, large: 11, own: 8 };

/** Cube i of a solid n x n x n block, centred. */
function lattice(i: number, n: number, step: number) {
  const m = (n - 1) / 2;
  return { a: ((i % n) - m) * step, b: ((Math.floor(i / n) % n) - m) * step, d: (Math.floor(i / (n * n)) - m) * step };
}

function arch(samples: number, height: number, thick: number) {
  const path = archPath(samples);
  const S = height / 78;
  return path.flatMap(([px, py], k) => {
    const [nx, ny] = path[Math.min(path.length - 1, k + 1)]!;
    const [qx, qy] = path[Math.max(0, k - 1)]!;
    const tx = nx - qx;
    const ty = ny - qy;
    const len = Math.hypot(tx, ty) || 1;
    return Array.from({ length: thick * thick }, (_, j) => {
      const a = Math.floor(j / thick) - (thick - 1) / 2;
      const b = (j % thick) - (thick - 1) / 2;
      return {
        x: (px - 50) * S + (-ty / len) * a * CUBE,
        y: (53 - py) * S - (tx / len) * a * CUBE,
        z: b * CUBE,
        u: k / (path.length - 1),
      };
    });
  });
}

// ---------------------------------------------------------------- scenes

/** Home: the four steps as four little islands. Done ones are in colour, the next one waves. */
function journey(done: readonly boolean[], next: number): Scene {
  const PAD = 7;
  const PADS = PAD * PAD * 4;
  const gate = arch(26, 0.95, 2);
  const X = [-2.25, -0.75, 0.75, 2.25];
  const Zs = [0.25, -0.25, 0.25, -0.25];
  type Piece = { island: number; x: number; y: number; z: number; u: number; s: number };
  const pieces: Piece[] = [];
  // 1 data: three leaning sheets
  for (let s = 0; s < 3; s++)
    for (let k = 0; k < 54; k++)
      pieces.push({ island: 0, x: ((k % 6) - 2.5) * 0.12, y: 0.16 + Math.floor(k / 6) * 0.115, z: (s - 1) * 0.24, u: s / 2, s: k % 6 > 3 && k % 4 === 0 ? 0.45 : 0.95 });
  // 2 training: a block with a ring of examples round it
  for (let k = 0; k < 125; k++) {
    const { a, b, d } = lattice(k, 5, 0.125);
    pieces.push({ island: 1, x: a, y: b + 0.6, z: d, u: (k % 25) / 25, s: 1.05 });
  }
  for (let k = 0; k < 22; k++) pieces.push({ island: 1, x: k / 22, y: -1, z: 0, u: 1, s: 0.75 });
  // 3 result: before and after
  for (let tower = 0; tower < 2; tower++) {
    const h = tower === 0 ? 4 : 10;
    for (let k = 0; k < 9 * h; k++)
      pieces.push({ island: 2, x: (tower - 0.5) * 0.5 + ((k % 3) - 1) * 0.11, y: 0.14 + Math.floor(k / 9) * 0.11, z: ((Math.floor(k / 3) % 3) - 1) * 0.11, u: tower, s: 1.02 });
  }
  // 4 use: the NeoLabs arch
  for (const v of gate) pieces.push({ island: 3, x: v.x, y: v.y + 0.6, z: v.z, u: v.u, s: 0.95 });
  const DOTS = 24;
  return {
    view: { pos: [0, 1.7, 6], look: [0, 0.02, 0] },
    place(i, c, live) {
      const lift = (island: number) => (island === next ? 0.07 + Math.abs(Math.sin(live.t * 2.4)) * 0.13 : 0);
      if (i < PADS) {
        const island = Math.floor(i / (PAD * PAD));
        const k = i % (PAD * PAD);
        const gx = (k % PAD) - 3;
        const gz = Math.floor(k / PAD) - 3;
        const edge = Math.hypot(gx, gz);
        if (edge > 3.7) return;
        at(c, X[island]! + gx * 0.15, -0.62 + Math.sin(live.t * 1.2 + island) * 0.03, Zs[island]! + gz * 0.15, 1.4);
        c.sy = 0.9;
        ghost(c, live);
        if (done[island]) flow(c, island / 3, 0.55);
        if (island === next) paint(c, CYAN, 0.35 + 0.35 * Math.sin(live.t * 3 - edge));
        return;
      }
      const k = i - PADS;
      if (k < pieces.length) {
        const v = pieces[k]!;
        const on = done[v.island] ?? false;
        at(c, v.x, v.y, v.z, v.s);
        if (v.island === 1 && v.y < 0) {
          const a = v.x * Math.PI * 2 + live.t * (on || next === 1 ? 1.1 : 0.25);
          at(c, Math.cos(a) * 0.58, 0.6 + Math.sin(a) * 0.2, Math.sin(a) * 0.58, v.s);
        }
        yaw(c, 0.35 + Math.sin(live.t * 0.6 + v.island) * 0.22);
        c.x += X[v.island]!;
        c.z += Zs[v.island]!;
        c.y += -0.66 + lift(v.island) + Math.sin(live.t * 1.2 + v.island) * 0.03;
        ghost(c, live);
        if (on) {
          if (v.island === 2 && v.u === 0) paint(c, STEEL);
          else flow(c, (v.island + v.u) / 4);
          paint(c, ICE, 0.6 * bell(fract(live.t * 0.3) * 1.6 - 0.3 - v.y, 0.12));
        } else if (v.island === next) paint(c, CYAN, 0.55);
        return;
      }
      const d = k - pieces.length;
      if (d >= DOTS) return;
      // Stepping stones between the islands; a light runs along the finished part.
      const gap = Math.floor(d / 8);
      const u = ((d % 8) + 0.5) / 8;
      const x0 = X[gap]! + 0.52;
      const x1 = X[gap + 1]! - 0.52;
      at(c, x0 + (x1 - x0) * u, -0.6 + Math.sin(u * Math.PI) * 0.1, Zs[gap]! + (Zs[gap + 1]! - Zs[gap]!) * u, 0.6);
      ghost(c, live);
      if (done[gap]) {
        const glow = bell(fract(live.t * 0.4) * 3.6 - 0.3 - gap - u, 0.3);
        flow(c, (gap + u) / 3);
        paint(c, WHITE, glow);
        grow(c, 1 + glow * 0.7);
      }
    },
  };
}

/** Your data: one sheet of "text" per example file (up to five), a reading light passing over them. */
function sheets(count: number): Scene {
  const empty = count === 0;
  const n = Math.min(5, Math.max(1, count));
  const COLS = 13;
  const ROWS = 17;
  const per = COLS * ROWS;
  return {
    view: { pos: [0, 0.5, 5.6], look: [0, 0, 0] },
    place(i, c, live) {
      if (i >= per * n) return;
      const sheet = Math.floor(i / per);
      const k = i % per;
      const col = k % COLS;
      const row = Math.floor(k / COLS);
      const mid = sheet - (n - 1) / 2;
      const long = 5 + Math.floor(rnd(sheet * ROWS + row)[0] * 8);
      const text = row % 5 !== 4 && col < long;
      at(c, (col - 6) * 0.115, (8 - row) * 0.115, 0, text ? 0.98 : 0.3);
      c.ry = 0;
      yaw(c, -0.5 + mid * 0.1);
      const float = Math.sin(live.t * 1.1 + sheet * 0.9) * 0.05;
      c.x += mid * 0.62;
      c.y += float + mid * 0.05;
      c.z -= mid * 0.42;
      if (empty) {
        const edge = col === 0 || col === COLS - 1 || row === 0 || row === ROWS - 1;
        ghost(c, live);
        c.sx = c.sy = c.sz = edge ? 0.95 : 0.22;
        const march = bell(fract((col + row) / 30 - live.t * 0.5) - 0.5, 0.12);
        if (edge) paint(c, CYAN, march);
        return;
      }
      flow(c, n === 1 ? row / ROWS : sheet / (n - 1));
      const light = bell(fract(live.t * 0.22) * (n + 1) * ROWS - ROWS / 2 - (sheet * ROWS + row), 1.6);
      paint(c, ICE, light * (text ? 0.9 : 0.3));
      c.z += light * 0.12;
    },
  };
}

/** Add examples: an open box with cubes hovering over it. Hold a file over the page and they pour in. */
function drop(dragging: boolean, filled: boolean): Scene {
  const SIDE = 13;
  const WALL = 4 * (SIDE - 1) * 5;
  const FLOOR = SIDE * SIDE;
  const LOOSE = 420;
  return {
    view: { pos: [0, 2.5, 5.9], look: [0, 0.05, 0] },
    place(i, c, live) {
      const half = (SIDE - 1) / 2;
      if (i < FLOOR) {
        at(c, ((i % SIDE) - half) * 0.12, -1.02, (Math.floor(i / SIDE) - half) * 0.12, 1.1);
        yaw(c, 0.6);
        flow(c, 0.9);
        if (dragging) paint(c, CYAN, 0.4 + 0.4 * Math.sin(live.t * 6));
        return;
      }
      if (i < FLOOR + WALL) {
        const k = i - FLOOR;
        const y = Math.floor(k / (4 * (SIDE - 1)));
        const s = k % (4 * (SIDE - 1));
        const side = Math.floor(s / (SIDE - 1));
        const u = (s % (SIDE - 1)) - half;
        const [x, z] = side === 0 ? [u, -half] : side === 1 ? [half, u] : side === 2 ? [-u, half] : [-half, -u];
        at(c, x * 0.12, -0.9 + y * 0.12, z * 0.12, 1.1);
        yaw(c, 0.6);
        flow(c, 0.45 + y * 0.08);
        if (y === 4) paint(c, ICE, dragging ? 0.8 : 0.35);
        return;
      }
      const k = i - FLOOR - WALL;
      if (k >= LOOSE) return;
      const [a, b, d, e] = rnd(k);
      if (dragging) {
        // A funnel: round and down into the box.
        const u = fract(a + live.t * (0.35 + b * 0.25));
        const radius = 0.15 + (1 - u) ** 2 * 1.5;
        const angle = d * 6.28 + live.t * 2 + u * 7;
        at(c, Math.cos(angle) * radius, 1.5 - u * 2.3, Math.sin(angle) * radius, 0.95 * clamp01(u * 5) * clamp01((1 - u) * 6));
        flow(c, u);
        paint(c, ICE, 0.3);
      } else if (filled) {
        // Text is waiting to be checked: a heap already in the box.
        const y = Math.floor(k / 121);
        at(c, ((k % 11) - 5) * 0.12, -0.9 + y * 0.12 + Math.sin(live.t * 2 + a * 6) * 0.015, ((Math.floor(k / 11) % 11) - 5) * 0.12, 1.02);
        yaw(c, 0.6);
        flow(c, a);
      } else {
        const angle = a * 6.28 + live.t * (0.22 + b * 0.12);
        const radius = 0.55 + d * 0.95;
        at(c, Math.cos(angle) * radius, 0.35 + e * 0.75 + Math.sin(live.t * 1.3 + a * 12) * 0.08, Math.sin(angle) * radius * 0.7, 0.55 + b * 0.5);
        c.rx = live.t * 0.6 + a * 6;
        c.ry = live.t * 0.4 + b * 6;
        flow(c, a);
      }
    },
  };
}

const PAGE_COLS = 34;
const PAGE_ROWS = 16;

/** Checking: a reading light sweeps every line. */
function check(): Scene {
  return {
    view: FRONT,
    place(i, c, live) {
      if (i >= PAGE_COLS * PAGE_ROWS) return;
      const col = i % PAGE_COLS;
      const row = Math.floor(i / PAGE_COLS);
      const sweep = (0.5 - 0.5 * Math.cos(live.t * 2.2)) * (PAGE_COLS + 4) - 2;
      const light = bell(sweep - col, 1.7);
      const text = col < 16 + rnd(row)[0] * 18;
      at(c, (col - (PAGE_COLS - 1) / 2) * 0.118, ((PAGE_ROWS - 1) / 2 - row) * 0.13, light * 0.35, (text ? 0.98 : 0.28) * (1 + light * 0.3));
      ghost(c, live);
      flow(c, col / PAGE_COLS, text ? 0.85 : 0.3);
      paint(c, ICE, light);
      yaw(c, -0.18);
    },
  };
}

/** The report: good lines sorted into learning (cyan) and held back (indigo); bad ones pop out in red. */
function report(badShare: number, heldShare: number): Scene {
  const total = PAGE_COLS * PAGE_ROWS;
  const held = Math.round(PAGE_COLS * clamp01(heldShare));
  const bad = badShare > 0 ? Math.max(6, Math.round(total * clamp01(badShare))) : 0;
  const order = Array.from({ length: total }, (_, k) => k).sort((a, b) => rnd(a)[2] - rnd(b)[2]);
  const isBad = new Set(order.slice(0, bad));
  return {
    view: FRONT,
    place(i, c, live) {
      if (i >= total) return;
      const col = i % PAGE_COLS;
      const row = Math.floor(i / PAGE_COLS);
      const isHeld = bad === 0 && col >= PAGE_COLS - held;
      const wave = bell(fract(live.t * 0.28) * 60 - 10 - col - row * 0.4, 2);
      at(c, (col - (PAGE_COLS - 1) / 2) * 0.112 + (isHeld ? 0.28 : 0) - (bad === 0 && held > 0 ? 0.14 : 0), ((PAGE_ROWS - 1) / 2 - row) * 0.13, wave * 0.1, 0.98);
      if (isBad.has(i)) {
        paint(c, RED);
        c.z = 0.45 + Math.sin(live.t * 3 + i) * 0.1;
        c.rz = Math.sin(live.t * 9 + i) * 0.22;
        grow(c, 1.3);
      } else if (bad > 0) {
        ghost(c, live);
        paint(c, CYAN, 0.35);
      } else if (isHeld) paint(c, INDIGO);
      else flow(c, col / PAGE_COLS / 2);
      if (!isBad.has(i)) paint(c, bad > 0 ? CYAN : WHITE, wave * 0.5);
      yaw(c, -0.18);
    },
  };
}

/** A model as a solid block. A bigger model really is a bigger block; thoughts ripple out from its middle. */
function model(size: ModelSize | "own", asleep: boolean): Scene {
  const n = LATTICE_SIDE[size];
  const step = 0.15;
  const total = n ** 3;
  const HALO = 60;
  return {
    view: { pos: [0, 1.5, 5.4], look: [0, 0, 0] },
    place(i, c, live) {
      if (i < total) {
        const { a, b, d } = lattice(i, n, step);
        const far = Math.hypot(a, b, d);
        const beat = asleep ? 0 : bell(fract(live.t * 0.42) * 2.6 - 0.2 - far, 0.16);
        const breathe = 1 + Math.sin(live.t * (asleep ? 0.9 : 1.5)) * (asleep ? 0.012 : 0.025);
        at(c, a * breathe * (1 + beat * 0.06), b * breathe * (1 + beat * 0.06), d * breathe * (1 + beat * 0.06), 1.22);
        if (asleep) {
          ghost(c, live);
          paint(c, INDIGO, 0.18);
        } else if (size === "own") {
          ghost(c, live);
          paint(c, VIOLET, 0.35 + 0.35 * Math.sin(live.t * 1.6 + (a + b + d) * 4));
        } else flow(c, 0.5 + (b - a) / (n * step * 1.6));
        paint(c, ICE, beat * 0.85);
        yaw(c, 0.7 + (asleep ? 0 : live.t * 0.22));
        return;
      }
      if (asleep) {
        if (i < total + SNORE) snore(i - total, c, live.t, (n * step) / 2 - 0.1, (n * step) / 2 + 0.05);
        return;
      }
      const k = i - total;
      if (k >= HALO) return;
      const a = (k / HALO) * Math.PI * 2 + live.t * 0.5;
      const radius = (n * step) / 2 + 0.55;
      at(c, Math.cos(a) * radius, Math.sin(a * 2 + live.t) * 0.12, Math.sin(a) * radius, 0.45 + 0.3 * Math.sin(k + live.t * 2));
      flow(c, k / HALO);
    },
  };
}

/** Pick the data: examples hop off the sheet and into the model once some are chosen. */
function feed(chosen: boolean): Scene {
  const COLS = 11;
  const ROWS = 14;
  const SHEET = COLS * ROWS;
  const N = 7;
  const BLOCK = N ** 3;
  const FLY = 120;
  return {
    view: { pos: [0, 1, 6], look: [0, 0.05, 0] },
    place(i, c, live) {
      if (i < SHEET) {
        const col = i % COLS;
        const row = Math.floor(i / COLS);
        const text = col < 4 + rnd(row)[0] * 8;
        at(c, (col - 5) * 0.12, (6.5 - row) * 0.12, 0, text ? 0.98 : 0.28);
        yaw(c, 0.5);
        c.x -= 1.45;
        c.y += Math.sin(live.t * 1.4) * 0.05;
        ghost(c, live);
        if (chosen) flow(c, row / ROWS / 2);
        else paint(c, CYAN, 0.6 * bell(fract((col + row) / 25 - live.t * 0.4) - 0.5, 0.12));
        return;
      }
      if (i < SHEET + BLOCK) {
        const { a, b, d } = lattice(i - SHEET, N, 0.15);
        const gulp = chosen ? bell(fract(live.t * 0.9) * 1.8 - 0.2 - Math.hypot(a + 0.5, b, d), 0.2) : 0;
        at(c, a, b, d, 1.22 + gulp * 0.12);
        yaw(c, 0.5 + Math.sin(live.t * 0.5) * 0.2);
        c.x += 1.35;
        flow(c, 0.6 + b * 0.5);
        paint(c, ICE, gulp * 0.7);
        if (!chosen) ghost(c, live, 0.45);
        return;
      }
      const k = i - SHEET - BLOCK;
      if (k >= FLY || !chosen) return;
      const [a, b, d] = rnd(k);
      const u = fract(a + live.t * 0.42);
      at(c, -1.25 + u * 2.2, (b - 0.5) * 1.3 * (1 - u) + Math.sin(u * Math.PI) * (0.45 + d * 0.4), (d - 0.5) * 0.5 * (1 - u) + Math.sin(u * Math.PI) * 0.3, 0.85 * clamp01(u * 8) * clamp01((1 - u) * 8));
      c.rx = u * 9;
      c.rz = u * 6;
      flow(c, u);
    },
  };
}

/** Settings: every ring is one pass over the examples, its pace the learning speed, its weight the detail. */
function orbits(rings: number, speed: number, weight: number): Scene {
  const N = 6;
  const BLOCK = N ** 3;
  const shown = Math.min(8, Math.max(1, rings));
  const PER = 54;
  return {
    view: { pos: [0, 1.3, 6], look: [0, 0, 0] },
    place(i, c, live) {
      if (i < BLOCK) {
        const { a, b, d } = lattice(i, N, 0.14);
        at(c, a, b, d, 1.15);
        yaw(c, live.t * 0.3);
        flow(c, 0.5 + b);
        paint(c, ICE, 0.6 * bell(fract(live.t * speed * 0.4) * 1.6 - 0.2 - Math.hypot(a, b, d), 0.15));
        return;
      }
      const k = i - BLOCK;
      if (k >= shown * PER) return;
      const ring = Math.floor(k / PER);
      const u = (k % PER) / PER;
      const angle = u * Math.PI * 2 + live.t * speed * (1.1 - ring * 0.07) + ring;
      const radius = 0.95 + ring * 0.1;
      const tilt = shown === 1 ? 0.5 : -1 + (ring / (shown - 1)) * 2.1;
      const comet = fract(u + ring * 0.37);
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;
      at(c, x, z * Math.sin(tilt), z * Math.cos(tilt), (0.3 + comet * 0.75) * weight);
      flow(c, ring / Math.max(1, shown - 1));
      paint(c, ICE, comet ** 6);
    },
  };
}

const ROCKET = (() => {
  const out: { x: number; y: number; z: number; part: "body" | "nose" | "fin" | "window" }[] = [];
  const S = 0.11;
  for (let level = 0; level < 17; level++) {
    const nose = level > 10;
    const radius = nose ? 3 * Math.sqrt(1 - ((level - 10) / 7) ** 2) : level === 0 ? 2.4 : 3;
    for (let x = -3; x <= 3; x++)
      for (let z = -3; z <= 3; z++) {
        const d = Math.hypot(x, z);
        if (d > radius + 0.2 || d < radius - 1.2) continue;
        const pane = z > 0 && Math.abs(x) <= 1 && level >= 7 && level <= 9;
        out.push({ x: x * S, y: (level - 8) * S, z: z * S, part: pane ? "window" : nose ? "nose" : "body" });
      }
  }
  for (const [fx, fz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const)
    for (let reach = 1; reach <= 3; reach++)
      for (let level = -2; level < 5 - reach * 1.5; level++) out.push({ x: fx * (3 + reach) * S, y: (level - 8) * S, z: fz * (3 + reach) * S, part: "fin" });
  return out;
})();

/** Review: a rocket on the pad. Pressing Start lights it. */
function rocket(launching: boolean): Scene {
  const FLAME = 300;
  const PAD = 15;
  return {
    view: { pos: [0, 0.6, 6.4], look: [0, launching ? 0.25 : -0.05, 0] },
    place(i, c, live) {
      const climb = launching ? 0.25 + Math.min(0.5, live.t * 0.35) : 0;
      const shake = launching ? Math.sin(live.t * 60 + i) * 0.008 : 0;
      if (i < ROCKET.length) {
        const v = ROCKET[i]!;
        at(c, v.x + shake, v.y + 0.2 + climb + Math.sin(live.t * 1.6) * 0.03, v.z, 1.08);
        yaw(c, 0.3 + live.t * (launching ? 0.9 : 0.25));
        if (v.part === "body") {
          paint(c, live.dark ? ICE : WHITE);
          paint(c, CYAN, live.dark ? 0.15 : 0.12);
        } else if (v.part === "window") paint(c, BLUE);
        else flow(c, v.part === "nose" ? 0.1 : 1);
        return;
      }
      const k = i - ROCKET.length;
      if (k < FLAME) {
        const [a, b, d, e] = rnd(k);
        const u = fract(a + live.t * (launching ? 1.5 + b : 0.22 + b * 0.1));
        const angle = d * Math.PI * 2;
        if (launching) {
          const spread = 0.05 + u * 0.55 * e;
          at(c, Math.cos(angle) * spread, -0.75 + climb - u * 1.5, Math.sin(angle) * spread, 1.35 * (1 - u));
          paint(c, WHITE);
          paint(c, AMBER, clamp01(u * 3));
          paint(c, RED, clamp01(u * 2 - 0.8));
        } else {
          if (k > 90) return;
          const spread = 0.35 + u * 0.75;
          at(c, Math.cos(angle) * spread, -1.05 + u * 0.35, Math.sin(angle) * spread, 0.9 * Math.sin(u * Math.PI));
          ghost(c, live);
          paint(c, WHITE, 0.35);
        }
        c.rx = u * 6;
        c.ry = angle;
        return;
      }
      const q = k - FLAME;
      if (q >= PAD * PAD) return;
      const x = (q % PAD) - 7;
      const z = Math.floor(q / PAD) - 7;
      if (Math.hypot(x, z) > 7.3) return;
      at(c, x * 0.12, -1.25, z * 0.12, 1.1);
      ghost(c, live);
      const ring = bell(fract(live.t * (launching ? 1.6 : 0.35)) * 10 - Math.hypot(x, z), 1);
      paint(c, launching ? AMBER : CYAN, ring * 0.8);
    },
  };
}

/** Waiting for a GPU: a line of blocks hopping round an empty socket. */
function queue(): Scene {
  const BLOCKS = 26;
  const PER = 27;
  const SOCKET = 11;
  return {
    view: ABOVE,
    place(i, c, live) {
      if (i < BLOCKS * PER) {
        const block = Math.floor(i / PER);
        const k = i % PER;
        const { a, b, d } = lattice(k, 3, 0.105);
        // Everyone hops one place at a time, front of the line first.
        const beat = live.t * 0.75;
        const wait = fract(block / BLOCKS) * 0.55;
        const step = Math.floor(beat) + ease(clamp01((fract(beat) - wait) / 0.4));
        const hop = Math.sin(clamp01((fract(beat) - wait) / 0.4) * Math.PI);
        const angle = ((block + step) / BLOCKS) * Math.PI * 2;
        at(c, a, b, d, 1.02);
        yaw(c, -angle);
        c.x += Math.cos(angle) * 2.15;
        c.z += Math.sin(angle) * 1.15;
        c.y += -0.45 + hop * 0.38;
        c.sy *= 1 + hop * 0.12;
        flow(c, block / BLOCKS);
        paint(c, ICE, hop * 0.5);
        return;
      }
      const k = i - BLOCKS * PER;
      if (k >= SOCKET * SOCKET) return;
      const x = (k % SOCKET) - 5;
      const z = Math.floor(k / SOCKET) - 5;
      const edge = Math.max(Math.abs(x), Math.abs(z));
      at(c, x * 0.13, -0.6, z * 0.1, edge === 5 ? 1.1 : 0.45);
      ghost(c, live);
      paint(c, CYAN, 0.75 * bell(fract(-live.t * 0.45) * 7 - edge, 0.9));
    },
  };
}

/** The GPU starting: a board clicks together, then signals run out from the chip. */
function chip(): Scene {
  const BX = 27;
  const BZ = 17;
  const BOARD = BX * BZ;
  const DIE = 8 * 8 * 3;
  const CHIPS = 8;
  const RAM = CHIPS * 12;
  return {
    view: { pos: [0, 2.7, 5], look: [0, -0.12, 0] },
    place(i, c, live) {
      const land = (delay: number) => ease(clamp01((live.t - delay) / 0.8));
      if (i < BOARD) {
        const gx = (i % BX) - 13;
        const gz = Math.floor(i / BX) - 8;
        const far = Math.hypot(gx, gz * 1.3);
        const l = land(far * 0.05);
        const trace = (gx + gz) % 3 === 0 || gz % 4 === 0;
        const pulse = bell(fract(live.t * 0.55) * 22 - 2 - far, 1.5);
        at(c, gx * 0.125, -0.45 - (1 - l) * 1.2 + pulse * 0.05, gz * 0.125, 1.15 * l);
        c.sy = 0.7 * l;
        paint(c, live.dark ? rgbNavy : BLUE);
        ghost(c, live, 0.35);
        if (trace) paint(c, CYAN, 0.35 + pulse * 0.65);
        paint(c, ICE, pulse * (trace ? 0.9 : 0.2));
        return;
      }
      let k = i - BOARD;
      if (k < DIE) {
        const x = (k % 8) - 3.5;
        const z = (Math.floor(k / 8) % 8) - 3.5;
        const y = Math.floor(k / 64);
        const l = land(0.9 + y * 0.12);
        at(c, x * 0.125, -0.33 + y * 0.115 + (1 - l) * 1.7, z * 0.125, 1.15 * l);
        flow(c, 0.5 + (x + z) / 14);
        const glow = 0.5 + 0.5 * Math.sin(live.t * 3.4 - Math.hypot(x, z));
        paint(c, y === 2 ? ICE : INDIGO, y === 2 ? glow * 0.7 : 0.4);
        return;
      }
      k -= DIE;
      if (k >= RAM) return;
      const which = Math.floor(k / 12);
      const v = k % 12;
      const l = land(1.3 + which * 0.09);
      const side = which % 2 === 0 ? -1 : 1;
      const row = Math.floor(which / 2) - 1.5;
      at(c, side * 1.12 + ((v % 2) - 0.5) * 0.125, -0.33 + Math.floor(v / 6) * 0.115 + (1 - l) * 1.5, row * 0.47 + ((Math.floor(v / 2) % 3) - 1) * 0.125, 1.12 * l);
      paint(c, INDIGO);
      paint(c, fract(live.t * 1.2 + which * 0.31) > 0.6 ? GREEN : CYAN, 0.55);
    },
  };
}
const rgbNavy = rgb("#15507a");

/** Loading: the model pours in from above and settles from the bottom up. The level never claims to be full. */
function fill(): Scene {
  const N = 10;
  const TOTAL = N ** 3;
  const RAIN = 260;
  return {
    view: { pos: [0, 1.4, 6.2], look: [0, 0.15, 0] },
    place(i, c, live) {
      const level = (1 - Math.exp(-live.t / 14)) * 0.92 * N;
      if (i < TOTAL) {
        const { a, b, d } = lattice(i, N, 0.14);
        const layer = Math.floor(i / N) % N;
        const inside = Math.max(Math.abs(a), Math.abs(b), Math.abs(d)) < 0.5;
        const full = clamp01(level - layer);
        at(c, a, b - 0.25, d, 0.3 + full * 0.88);
        if (inside && full === 0) return void grow(c, 0);
        ghost(c, live);
        flow(c, layer / N, full);
        const crest = bell(level - layer - 0.5, 0.9);
        paint(c, ICE, crest * 0.7);
        yaw(c, 0.75 + live.t * 0.15);
        return;
      }
      const k = i - TOTAL;
      if (k >= RAIN) return;
      const [a, b, d, e] = rnd(k);
      const floor = -0.9 + level * 0.14;
      const u = fract(a + live.t * (0.45 + e * 0.35));
      at(c, (b - 0.5) * 1.25, 1.95 + (floor - 1.95) * u * u, (d - 0.5) * 1.25, 0.9 * clamp01(u * 5) * clamp01((1 - u) * 9));
      c.sy *= 1 + u * 1.3;
      yaw(c, 0.75 + live.t * 0.15);
      flow(c, 1 - u);
      paint(c, ICE, 0.3);
    },
  };
}

const LX = 56;
const LZ = 28;
const LAND = LX * LZ;
const MARKER = 27;

function hill(u: number, v: number) {
  return (
    1.1 * ((u - 0.45) ** 2 + 0.9 * (v - 0.15) ** 2) +
    0.2 * Math.sin(3.4 * u + 0.6) * Math.cos(3.1 * v - 0.4) +
    0.06 * Math.sin(9 * u) * Math.sin(7 * v) +
    0.55 * Math.exp(-((u + 0.25) ** 2 + (v + 0.05) ** 2) / 0.05) -
    0.22 * Math.exp(-((u - 0.45) ** 2 + (v - 0.15) ** 2) / 0.05)
  );
}

/** Training: the run rolls down to the lowest point. It is exactly as far along as the real run. */
function landscape(): Scene {
  const W = 2.6;
  const D = 1.25;
  const FLOOR = -0.95;
  const h = Array.from({ length: LAND }, (_, i) => hill(((i % LX) / (LX - 1)) * 2 - 1, (Math.floor(i / LX) / (LZ - 1)) * 2 - 1));
  const lo = Math.min(...h);
  const hi = Math.max(...h);
  const norm = (value: number) => clamp01((value - lo) / (hi - lo));
  // Walk downhill with a little momentum from the far corner to the valley.
  const path: [number, number][] = [];
  let [u, v, vu, vv] = [-0.92, -0.82, 0, 0];
  for (let k = 0; k < 900; k++) {
    if (k % 3 === 0) path.push([u, v]);
    const e = 1e-3;
    vu = vu * 0.86 - (0.0035 * (hill(u + e, v) - hill(u - e, v))) / (2 * e);
    vv = vv * 0.86 - (0.0035 * (hill(u, v + e) - hill(u, v - e))) / (2 * e);
    u += vu;
    v += vv;
    if (k > 60 && Math.hypot(vu, vv) < 6e-5) break;
  }
  const visit = h.map((_, i) => {
    const x = (((i % LX) / (LX - 1)) * 2 - 1) * W;
    const z = ((Math.floor(i / LX) / (LZ - 1)) * 2 - 1) * D;
    const k = path.findIndex(([pu, pv]) => Math.hypot(pu * W - x, pv * D - z) < 0.13);
    return k < 0 ? 2 : k / (path.length - 1);
  });
  const STOPS = [CYAN, BLUE, INDIGO, VIOLET];
  return {
    view: { pos: [0.3, 2.7, 5.9], look: [0, -0.25, 0] },
    place(i, c, live) {
      if (i < LAND) {
        const gx = i % LX;
        const gz = Math.floor(i / LX);
        const lit = visit[i]! <= live.p ? 1 : 0;
        const n = norm(h[i]!);
        const top = FLOOR + 0.12 + n * 1.5 + Math.sin(live.t * 1.3 + gx * 0.35 + gz * 0.2) * 0.018 + lit * 0.05;
        c.x = (gx / (LX - 1)) * 2 * W - W;
        c.z = (gz / (LZ - 1)) * 2 * D - D;
        c.y = (FLOOR + top) / 2;
        c.sx = 0.86;
        c.sz = 0.84;
        c.sy = (top - FLOOR) / CUBE;
        const s = Math.min(2, Math.floor(n * 3));
        paint(c, STOPS[s]!);
        paint(c, STOPS[s + 1]!, n * 3 - s);
        // The path walked so far glows, with sparks still running along it.
        paint(c, ICE, lit * (0.6 + 0.4 * bell(fract(live.t * 0.5) * (live.p + 0.2) - visit[i]!, 0.05)));
        return;
      }
      const k = i - LAND;
      if (k >= MARKER) return;
      const where = live.p * (path.length - 1);
      const [pu, pv] = path[Math.floor(where)]!;
      const { a, b, d } = lattice(k, 3, 0.11);
      const bounce = Math.abs(Math.sin(live.t * 3.2));
      at(c, a, b, d, 1.12);
      yaw(c, live.t * 1.4);
      c.x += pu * W;
      c.z += pv * D;
      c.y += FLOOR + 0.12 + norm(hill(pu, pv)) * 1.5 + 0.28 + bounce * 0.2;
      paint(c, AMBER);
      paint(c, WHITE, 0.12 + 0.12 * Math.sin(live.t * 4 + k));
    },
  };
}

/** Training, seen from inside: scattered grey weights pull onto their lines as the real run advances. */
function network(): Scene {
  const LAYERS = [5, 7, 8, 7, 5];
  const GAP = 0.2;
  const nodes = LAYERS.flatMap((n, layer) =>
    Array.from({ length: n * n }, (_, k) => ({ x: (layer - 2) * 1.05, y: (Math.floor(k / n) - (n - 1) / 2) * GAP, z: ((k % n) - (n - 1) / 2) * GAP, layer })),
  );
  const starts = LAYERS.map((_, l) => LAYERS.slice(0, l).reduce((s, n) => s + n * n, 0));
  const r = rand(19);
  const PER = 16;
  const edges = Array.from({ length: Math.floor((CUBES - nodes.length) / PER) }, (_, e) => {
    const gap = e % 4;
    return [nodes[starts[gap]! + Math.floor(r() * LAYERS[gap]! ** 2)]!, nodes[starts[gap + 1]! + Math.floor(r() * LAYERS[gap + 1]! ** 2)]!] as const;
  });
  return {
    view: { pos: [0, 0.5, 6.7], look: [0, 0, 0] },
    place(i, c, live) {
      const order = live.p;
      const mess = 1 - order;
      let along: number;
      if (i < nodes.length) {
        const n = nodes[i]!;
        at(c, n.x, n.y, n.z, 1.15);
        along = n.layer / 4;
        ghost(c, live);
        flow(c, along, 0.45 + order * 0.55);
      } else {
        const k = i - nodes.length;
        const edge = edges[Math.floor(k / PER)];
        if (!edge) return;
        const [a, b] = edge;
        const u = ((k % PER) + 0.5) / PER;
        const [ra, rb, rc] = rnd(i);
        const spread = mess * (0.15 + Math.sin(u * Math.PI) * 0.55);
        const shiver = mess * 0.05;
        at(
          c,
          a.x + (b.x - a.x) * u + (ra - 0.5) * spread + Math.sin(live.t * 2.3 + i) * shiver,
          a.y + (b.y - a.y) * u + (rb - 0.5) * spread * 1.6 + Math.cos(live.t * 2.1 + i) * shiver,
          a.z + (b.z - a.z) * u + (rc - 0.5) * spread * 1.6,
          0.5,
        );
        along = (a.layer + u) / 4;
        ghost(c, live);
        flow(c, along, 0.15 + order * 0.85);
      }
      // An example goes forward, the correction comes back.
      const beat = fract(live.t * 0.3) * 2;
      const wave = bell((beat < 1 ? beat * 1.3 - 0.15 : 1.15 - (beat - 1) * 1.3) - along, 0.07);
      paint(c, beat < 1 ? ICE : VIOLET, wave * 0.9);
      grow(c, 1 + wave * 0.5);
      yaw(c, -0.55);
    },
  };
}

/** Testing: two answer sheets, before and after, marked question by question. It gives nothing away. */
function exam(): Scene {
  const COLS = 13;
  const ROWS = 14;
  const PER = COLS * ROWS;
  const MARK = 27;
  return {
    view: { pos: [0, 0.6, 5.9], look: [0, 0, 0] },
    place(i, c, live) {
      const cursor = (live.t * 26) % (PER * 1.25);
      if (i < PER * 2) {
        const side = Math.floor(i / PER);
        const k = i % PER;
        const col = k % COLS;
        const row = Math.floor(k / COLS);
        const since = cursor - k;
        const turned = clamp01(since / 9);
        const flip = Math.sin(turned * Math.PI);
        at(c, (col - 6) * 0.135, (6.5 - row) * 0.135, flip * 0.25, 1.05);
        c.rx = turned * Math.PI;
        const dir = side === 0 ? 1 : -1;
        yaw(c, dir * 0.28);
        c.x += side === 0 ? -1.15 : 1.15;
        c.y += Math.sin(live.t * 1.3 + side * 2) * 0.03;
        ghost(c, live);
        if (side === 0) paint(c, STEEL, 0.25 + turned * 0.6);
        else flow(c, row / ROWS, 0.2 + turned * 0.8);
        paint(c, WHITE, flip * 0.8);
        return;
      }
      const k = i - PER * 2;
      if (k >= MARK * 2) return;
      // A little examiner on each sheet, going line by line.
      const side = Math.floor(k / MARK);
      const { a, b, d } = lattice(k % MARK, 3, 0.09);
      const q = Math.min(PER - 1, cursor);
      const row = Math.floor(q / COLS);
      at(c, ((q % COLS) - 6) * 0.135 + a, (6.5 - row) * 0.135 + b, 0.38 + d, 0.88);
      yaw(c, side === 0 ? 0.28 : -0.28);
      c.x += side === 0 ? -1.15 : 1.15;
      paint(c, AMBER);
    },
  };
}

/** Saving: the finished model presses itself together and settles into its case. */
function pack(): Scene {
  const N = 8;
  const TOTAL = N ** 3;
  const FRAME = 12 * 14;
  return {
    view: { pos: [0, 1.6, 5.6], look: [0, 0, 0] },
    place(i, c, live) {
      const squeeze = 0.5 + 0.5 * Math.cos(live.t * 2);
      if (i < TOTAL) {
        const { a, b, d } = lattice(i, N, 0.115 + squeeze * 0.075);
        at(c, a, b, d, 1.12);
        yaw(c, 0.7 + live.t * 0.3);
        flow(c, 0.5 + b * 0.7);
        paint(c, ICE, (1 - squeeze) * 0.55);
        return;
      }
      const k = i - TOTAL;
      if (k >= FRAME) return;
      // The twelve edges of the case.
      const edge = Math.floor(k / 14);
      const u = ((k % 14) / 13) * 2 - 1;
      const p = edge % 4 < 2 ? 1 : -1;
      const q = edge % 2 === 0 ? 1 : -1;
      const axis = Math.floor(edge / 4);
      const e = 0.92;
      const [x, y, z] = axis === 0 ? [u, p, q] : axis === 1 ? [p, u, q] : [p, q, u];
      at(c, x * e, y * e, z * e, 0.95);
      yaw(c, 0.7 + live.t * 0.3);
      paint(c, INDIGO);
      paint(c, ICE, bell(fract(live.t * 0.6) * 3 - 1.5 - u, 0.25));
    },
  };
}

/** The result: two towers as tall as the real scores. Confetti only when it really got better. */
function scores(before: number, after: number): Scene {
  const MAX = 19;
  const PER = 25 * MAX;
  const better = after - before > 0.02;
  const BASE = 7 * 7;
  const PARTY = 420;
  const heights = [clamp01(before) * MAX, clamp01(after) * MAX];
  return {
    view: { pos: [0, 1.25, 6.6], look: [0, 0.05, 0] },
    place(i, c, live) {
      if (i < PER * 2) {
        const side = Math.floor(i / PER);
        const k = i % PER;
        const layer = Math.floor(k / 25);
        const gx = (k % 5) - 2;
        const gz = (Math.floor(k / 5) % 5) - 2;
        const rise = heights[side]! * ease(clamp01((live.t - side * 0.5) / 1.6));
        const here = clamp01(rise - layer);
        if (here <= 0) return;
        at(c, gx * 0.118, -1.14 + layer * 0.118, gz * 0.118, 1.12);
        c.sy *= here;
        yaw(c, 0.5);
        c.x += side === 0 ? -0.75 : 0.75;
        if (side === 0) paint(c, STEEL);
        else flow(c, layer / MAX);
        const shine = bell(fract(live.t * 0.35) * 26 - 3 - layer, 1);
        paint(c, side === 0 ? WHITE : ICE, shine * (side === 0 ? 0.3 : 0.9));
        return;
      }
      let k = i - PER * 2;
      if (k < BASE * 2) {
        const side = Math.floor(k / BASE);
        const q = k % BASE;
        at(c, ((q % 7) - 3) * 0.13, -1.28, (Math.floor(q / 7) - 3) * 0.13, 1.25);
        yaw(c, 0.5);
        c.x += side === 0 ? -0.75 : 0.75;
        ghost(c, live);
        return;
      }
      k -= BASE * 2;
      if (k >= PARTY || !better) return;
      const [a, b, d, e] = rnd(k);
      const u = fract(a + live.t * (0.13 + b * 0.09));
      at(c, (d - 0.5) * 5.2 + Math.sin(live.t + a * 9) * 0.15, 2 - u * 3.6, (e - 0.5) * 2.2 - 0.4, 0.55 * clamp01(u * 8) * clamp01((1 - u) * 6));
      c.sz *= 0.25;
      c.rx = live.t * 3 + a * 9;
      c.ry = live.t * 2 + b * 9;
      paint(c, [CYAN, INDIGO, VIOLET, GREEN, AMBER][k % 5]!);
    },
  };
}

/** The NeoLabs arch. */
function logo(): Scene {
  const parts = arch(74, 2.05, 3);
  return {
    view: { pos: [0, 0.2, 5], look: [0, 0, 0] },
    place(i, c, live) {
      const v = parts[i];
      if (!v) return;
      const glow = bell(fract(live.t * 0.24) * 1.6 - 0.3 - v.u, 0.08);
      at(c, v.x, v.y + Math.sin(live.t * 1.5 + v.u * 6) * 0.02, v.z, 1.02 + glow * 0.35);
      flow(c, v.u);
      paint(c, ICE, glow * 0.9);
      yaw(c, 0.35 + Math.sin(live.t * 0.5) * 0.3);
    },
  };
}

/** It stopped with a problem: the block fell over. One cube keeps trying to get up. */
function pile(): Scene {
  const HEAP = 560;
  const r = rand(5);
  const spots = Array.from({ length: HEAP }, () => {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * 1.75;
    const top = Math.max(0, 0.75 * (1 - d / 1.5));
    return { x: Math.cos(a) * d, z: Math.sin(a) * d * 0.75, y: r() * top, rx: r() * 6, rz: r() * 6 };
  });
  return {
    view: { pos: [0, 1.5, 5.4], look: [0, -0.25, 0] },
    place(i, c, live) {
      if (i < HEAP) {
        const v = spots[i]!;
        at(c, v.x, -0.95 + v.y, v.z, 1.35);
        c.rx = v.rx;
        c.rz = v.rz;
        ghost(c, live);
        paint(c, STEEL, 0.35);
        if (i % 9 === 0) {
          paint(c, RED);
          paint(c, AMBER, 0.25 + 0.25 * Math.sin(live.t * 3 + i));
        }
        return;
      }
      const k = i - HEAP;
      if (k >= 27) return;
      const { a, b, d } = lattice(k, 3, 0.12);
      const u = fract(live.t * 0.45);
      const jump = u < 0.5 ? Math.sin(u * 2 * Math.PI) : 0;
      const squash = u > 0.88 ? 0.75 : 1;
      at(c, a, b * squash, d, 1.2);
      c.sy *= squash;
      yaw(c, live.t * 0.5 + (u < 0.5 ? ease(u * 2) * Math.PI : 0));
      c.y += -0.1 + Math.abs(jump) * 0.75;
      c.x += 0.15;
      paint(c, CYAN);
      paint(c, ICE, Math.abs(jump) * 0.6);
    },
  };
}

/** Stopped on purpose: tidy stacks, fast asleep. */
function asleep(): Scene {
  const N = 6;
  const TOTAL = N ** 3 * 3;
  return {
    view: { pos: [0, 1.4, 5.8], look: [0, 0.05, 0] },
    place(i, c, live) {
      if (i < TOTAL) {
        const which = Math.floor(i / N ** 3);
        const { a, b, d } = lattice(i % N ** 3, N, 0.13);
        const breathe = Math.sin(live.t * 1.1 - which * 0.5);
        at(c, a, (b + 0.33) * (1 + breathe * 0.035) - 0.95, d, 1.18);
        yaw(c, 0.4 + which * 0.25);
        c.x += (which - 1) * 1.1;
        ghost(c, live);
        paint(c, INDIGO, 0.15 + 0.08 * breathe);
        return;
      }
      if (i < TOTAL + SNORE) snore(i - TOTAL, c, live.t, 0.15, 0.15);
    },
  };
}

/** Your models on a shelf. The ones that are switched on glow and hover. */
function shelf(total: number, live0: number): Scene {
  const shown = Math.min(5, Math.max(1, total));
  const N = 5;
  const PER = N ** 3;
  const STAND = 49;
  const gap = shown === 1 ? 0 : Math.min(1.25, 4.4 / (shown - 1));
  return {
    view: { pos: [0, 1.2 + shown * 0.08, 4 + shown * 0.5], look: [0, 0, 0] },
    place(i, c, live) {
      if (i < shown * PER) {
        const which = Math.floor(i / PER);
        const { a, b, d } = lattice(i % PER, N, 0.14);
        const on = which < live0;
        const beat = on ? bell(fract(live.t * 0.6 + which * 0.2) * 1.6 - 0.2 - Math.hypot(a, b, d), 0.15) : 0;
        at(c, a, b, d, total === 0 ? 0.8 : 1.24);
        yaw(c, 0.6 + live.t * (on ? 0.7 : 0.12) + which);
        c.x += (which - (shown - 1) / 2) * gap;
        c.y += on ? 0.3 + Math.sin(live.t * 1.8 + which) * 0.07 : -0.05;
        ghost(c, live);
        if (total === 0) paint(c, CYAN, 0.2 + 0.8 * bell(fract(live.t * 0.4) * 2 - 0.3 - (b + 0.4), 0.2));
        else {
          flow(c, shown === 1 ? 0.5 + b : which / (shown - 1), on ? 1 : 0.6);
          paint(c, ICE, beat);
        }
        return;
      }
      const k = i - shown * PER;
      if (k >= shown * STAND) return;
      const which = Math.floor(k / STAND);
      const q = k % STAND;
      const gx = (q % 7) - 3;
      const gz = Math.floor(q / 7) - 3;
      if (Math.hypot(gx, gz) > 3.7) return;
      at(c, gx * 0.13 + (which - (shown - 1) / 2) * gap, -0.62, gz * 0.13, 1.2);
      ghost(c, live);
      if (which < live0) paint(c, GREEN, 0.35 + 0.35 * Math.sin(live.t * 2.5 - Math.hypot(gx, gz)));
    },
  };
}

/** Answering: messy questions go in, tidy lines of words come out. */
function serve(busy: boolean): Scene {
  const gate = arch(46, 1.95, 3);
  const IN = busy ? 420 : 170;
  const LANES = [0.52, 0.24, -0.04, -0.32, -0.6];
  const PER = 58;
  const pace = busy ? 1.7 : 0.7;
  return {
    view: { pos: [-1.6, 0.9, 5.7], look: [0, -0.02, 0] },
    place(i, c, live) {
      if (i < gate.length) {
        const v = gate[i]!;
        const glow = bell(fract(live.t * 0.4 * pace) * 1.5 - 0.25 - v.u, 0.08);
        at(c, v.z, v.y, v.x, 1.02 + glow * 0.3);
        flow(c, v.u);
        paint(c, WHITE, glow * 0.75);
        return;
      }
      let k = i - gate.length;
      if (k < IN) {
        const [a, b, d, e] = rnd(k);
        const u = fract(a + live.t * (0.1 + b * 0.05) * pace);
        const order = ease(clamp01((u - 0.55) / 0.45));
        const mess = 1 - order;
        at(c, -3.2 + u * 3.2, (d - 0.5) * 1.7 * mess + LANES[k % 5]! * order, (e - 0.5) * 1.5 * mess, (0.65 + order * 0.2) * clamp01(u * 6));
        c.rx = (a * 6 + live.t) * mess;
        c.ry = (b * 6 + live.t * 0.7) * mess;
        ghost(c, live);
        paint(c, STEEL, 0.5);
        flow(c, 0, order);
        return;
      }
      k -= IN;
      if (k >= PER * 5) return;
      const lane = Math.floor(k / PER);
      const span = 3.2;
      const x = (((k % PER) / PER) * span + live.t * 0.4 * pace * (1 + lane * 0.06)) % span;
      const gapHere = rnd(k)[0] < (busy ? 0.18 : 0.5);
      at(c, x, LANES[lane]!, 0, gapHere ? 0 : 0.85 * clamp01(x * 5) * clamp01((span - x) * 2));
      flow(c, x / span);
    },
  };
}

const BUBBLE = bitmap(
  [
    "..##############..",
    ".#..............#.",
    "#................#",
    "#................#",
    "#................#",
    "#................#",
    "#................#",
    ".#..............#.",
    "..####.#########..",
    "..#..#............",
    "..#.#.............",
    "..##..............",
  ],
  0.12,
  3,
);

/** An empty chat: a speech bubble waiting for the first question. */
function bubble(): Scene {
  const DOT = 27;
  return {
    view: { pos: [0, 0.4, 5.4], look: [0, 0, 0] },
    place(i, c, live) {
      if (i < BUBBLE.length) {
        const v = BUBBLE[i]!;
        at(c, v.x, v.y, v.z, 1.12);
        flow(c, (v.x + 1.1) / 2.2);
        paint(c, ICE, 0.7 * bell(fract(live.t * 0.25) * 4 - 1 - (v.x + v.y), 0.25));
      } else {
        const k = i - BUBBLE.length;
        if (k >= DOT * 3) return;
        const which = Math.floor(k / DOT);
        const { a, b, d } = lattice(k % DOT, 3, 0.1);
        const hop = Math.max(0, Math.sin(live.t * 3.4 - which * 0.7));
        at(c, a + (which - 1) * 0.5, b + 0.18 + hop * 0.17, d, 1);
        paint(c, INDIGO);
        paint(c, VIOLET, hop);
      }
      yaw(c, Math.sin(live.t * 0.7) * 0.35);
      c.y += Math.sin(live.t * 1.3) * 0.05;
    },
  };
}

const KEY = bitmap(
  [
    "..####............",
    ".######...........",
    "##....##..........",
    "##....############",
    "##....############",
    "##....##...##..##.",
    ".######....##..##.",
    "..####.........##.",
  ],
  0.125,
  3,
);

/** No key yet: a key turning in the light. */
function key(): Scene {
  return {
    view: { pos: [0, 0.5, 5.2], look: [0, 0, 0] },
    place(i, c, live) {
      const v = KEY[i];
      if (!v) return;
      at(c, v.x, v.y, v.z, 1.18);
      paint(c, AMBER);
      paint(c, WHITE, 0.75 * bell(fract(live.t * 0.3) * 4 - 1.6 - v.x - v.y * 0.4, 0.16));
      yaw(c, Math.sin(live.t * 0.9) * 0.75);
      c.y += Math.sin(live.t * 1.4) * 0.06;
    },
  };
}

const CODE = bitmap(
  [
    "...#......#....#...",
    "..##......#....##..",
    ".##......##.....##.",
    "##.......#.......##",
    "##......##.......##",
    ".##.....#.......##.",
    "..##...##......##..",
    "...#...#.......#...",
  ],
  0.14,
  3,
);

/** Use it in your app: a code tag with requests streaming through it. */
function code(): Scene {
  const STREAM = 260;
  return {
    view: { pos: [0, 0.4, 5.6], look: [0, 0, 0] },
    place(i, c, live) {
      if (i < CODE.length) {
        const v = CODE[i]!;
        const wave = Math.sin(live.t * 2 - v.x * 2.4);
        at(c, v.x, v.y + wave * 0.05, v.z, 1.3);
        flow(c, (v.x + 1.3) / 2.6);
        paint(c, ICE, clamp01(wave) ** 3 * 0.6);
        yaw(c, Math.sin(live.t * 0.6) * 0.3);
        return;
      }
      const k = i - CODE.length;
      if (k >= STREAM) return;
      const [a, b, d] = rnd(k);
      const u = fract(a + live.t * (0.1 + b * 0.08));
      const x = -3 + u * 6;
      const waist = 0.25 + Math.min(1, Math.abs(x)) * 0.75;
      const angle = d * 6.28 + x * 0.8;
      at(c, x, Math.sin(angle) * waist, Math.cos(angle) * waist, 0.4 * Math.sin(u * Math.PI));
      flow(c, u);
    },
  };
}

/** The monthly budget as a jar. The level is the real share spent; it turns amber, then red. */
function jar(): Scene {
  const AROUND = 34;
  const TALL = 15;
  const RADIUS = 7;
  const GLASS = AROUND * TALL;
  const disc: [number, number][] = [];
  for (let x = -RADIUS; x <= RADIUS; x++) for (let z = -RADIUS; z <= RADIUS; z++) if (Math.hypot(x, z) <= 5.1) disc.push([x, z]);
  const COINS = disc.length * 12;
  const S = 0.135;
  return {
    view: { pos: [0, 1.7, 5.9], look: [0, 0, 0] },
    place(i, c, live) {
      const tone = live.p >= 0.999 ? RED : live.p >= 0.8 ? AMBER : null;
      if (i < GLASS) {
        const a = ((i % AROUND) / AROUND) * Math.PI * 2 + live.t * 0.12;
        const y = Math.floor(i / AROUND);
        const rim = y === TALL - 1 || y === 0;
        at(c, Math.cos(a) * 6.4 * S, (y - 7) * S, Math.sin(a) * 6.4 * S, rim ? 1.05 : 0.26);
        c.ry = -a;
        ghost(c, live);
        if (rim) paint(c, CYAN, 0.4);
        return;
      }
      let k = i - GLASS;
      const level = live.p * 12;
      if (k < COINS) {
        const y = Math.floor(k / disc.length);
        const [x, z] = disc[k % disc.length]!;
        const here = clamp01(level - y);
        if (here <= 0) return;
        const slosh = Math.sin(live.t * 1.8 + x * 0.5 + z * 0.3) * 0.02 * (y + 1 > level ? 1 : 0.2);
        at(c, x * S, (y - 6) * S + slosh, z * S, 1.18);
        c.sy *= here;
        yaw(c, live.t * 0.12);
        if (tone) paint(c, tone);
        else flow(c, y / 12);
        if (y + 1 >= level) paint(c, WHITE, 0.25 + 0.2 * Math.sin(live.t * 2 + x));
        return;
      }
      k -= COINS;
      if (k >= 18 || live.p <= 0 || live.p >= 0.999) return;
      // A slow drip of coins: GPU time turning into cost.
      const [a, b, d] = rnd(k);
      const u = fract(a + live.t * 0.28);
      at(c, (b - 0.5) * 0.7, 1.9 + ((level - 6) * S - 1.9) * u * u, (d - 0.5) * 0.7, 1.1 * clamp01(u * 5) * clamp01((1 - u) * 8));
      c.rx = live.t * 4 + a * 6;
      paint(c, tone ?? AMBER);
    },
  };
}

/** We cannot reach NeoLabs: a plug and a socket that keep missing each other. */
function unplugged(): Scene {
  const N = 6;
  const PER = N ** 3;
  const CABLE = 60;
  const SPARKS = 60;
  return {
    view: { pos: [0, 1, 5.8], look: [0, 0, 0] },
    place(i, c, live) {
      const reach = Math.max(0, Math.sin(live.t * 1.9)) ** 3;
      const apart = 0.78 - reach * 0.32;
      if (i < PER * 2) {
        const side = i < PER ? -1 : 1;
        const { a, b, d } = lattice(i % PER, N, 0.125);
        at(c, a + side * (apart + 0.35), b, d, 1.15);
        flow(c, side < 0 ? 0.1 : 0.9);
        c.y += Math.sin(live.t * 1.2 + side) * 0.04;
        return;
      }
      let k = i - PER * 2;
      if (k < 2 * 4 * 4) {
        const prong = Math.floor(k / 16);
        const q = k % 16;
        at(c, -apart + 0.06 + (q % 4) * 0.1, (prong - 0.5) * 0.36 + ((Math.floor(q / 4) % 2) - 0.5) * 0.09, (Math.floor(q / 8) - 0.5) * 0.09, 0.9);
        paint(c, STEEL);
        paint(c, AMBER, 0.35);
        c.y += Math.sin(live.t * 1.2 - 1) * 0.04;
        return;
      }
      k -= 32;
      if (k < CABLE) {
        const side = k % 2 === 0 ? -1 : 1;
        const u = Math.floor(k / 2) / (CABLE / 2);
        at(c, side * (apart + 0.75 + u * 1.9), Math.sin(u * 4 + live.t * 1.3 * side) * 0.22 * u - u * 0.25, 0, 0.95);
        ghost(c, live);
        paint(c, STEEL, 0.4);
        return;
      }
      k -= CABLE;
      if (k >= SPARKS) return;
      const [a, b, d] = rnd(k);
      const u = fract(a + live.t * 1.1);
      const angle = b * 6.28;
      at(c, Math.cos(angle) * u * 0.5 * d, Math.sin(angle) * u * 0.8, (d - 0.5) * u, 0.7 * (1 - u) * reach);
      paint(c, AMBER);
      paint(c, RED, u);
    },
  };
}

const LOST = bitmap(
  [
    "##..##..######..##..##",
    "##..##..######..##..##",
    "##..##..##..##..##..##",
    "######..##..##..######",
    "######..##..##..######",
    "....##..##..##......##",
    "....##..######......##",
    "....##..######......##",
  ],
  0.125,
  3,
);

/** Page not found. */
function lost(): Scene {
  return {
    view: { pos: [0, 0.4, 5.6], look: [0, 0, 0] },
    place(i, c, live) {
      const v = LOST[i];
      if (!v) return;
      const letter = v.x < -0.45 ? 0 : v.x > 0.45 ? 2 : 1;
      const wobble = Math.sin(live.t * 1.7 + letter * 1.4);
      at(c, v.x, v.y + wobble * 0.12, v.z, 1.2);
      c.rz = wobble * 0.05;
      flow(c, (v.x + 1.4) / 2.8);
      paint(c, ICE, 0.7 * bell(fract(live.t * 0.3) * 5 - 2 - v.x, 0.2));
      yaw(c, Math.sin(live.t * 0.6) * 0.3);
    },
  };
}

/** Loading a page: a ripple across a pool of cubes. */
function ripple(): Scene {
  const N = 28;
  return {
    view: ABOVE,
    place(i, c, live) {
      if (i >= N * N) return;
      const x = (i % N) - (N - 1) / 2;
      const z = Math.floor(i / N) - (N - 1) / 2;
      const far = Math.hypot(x, z);
      if (far > 14) return;
      const wave = Math.sin(far * 0.75 - live.t * 4) * Math.exp(-far * 0.07);
      at(c, x * 0.145, -0.3 + wave * 0.24, z * 0.12, 1.15);
      ghost(c, live);
      flow(c, far / 14, clamp01(0.75 + wave * 0.4));
      paint(c, ICE, clamp01(wave) * 0.6);
    },
  };
}

export function makeScene(spec: SceneSpec): Scene {
  switch (spec.name) {
    case "journey":
      return journey(spec.done, spec.next);
    case "sheets":
      return sheets(spec.count);
    case "drop":
      return drop(spec.dragging, spec.filled);
    case "check":
      return check();
    case "report":
      return report(spec.badShare, spec.heldShare);
    case "model":
      return model(spec.size, spec.asleep ?? false);
    case "feed":
      return feed(spec.chosen);
    case "orbits":
      return orbits(spec.rings, spec.speed, spec.weight);
    case "rocket":
      return rocket(spec.launching);
    case "queue":
      return queue();
    case "chip":
      return chip();
    case "fill":
      return fill();
    case "landscape":
      return landscape();
    case "network":
      return network();
    case "exam":
      return exam();
    case "pack":
      return pack();
    case "scores":
      return scores(spec.before, spec.after);
    case "arch":
      return logo();
    case "pile":
      return pile();
    case "asleep":
      return asleep();
    case "shelf":
      return shelf(spec.total, spec.live);
    case "serve":
      return serve(spec.busy);
    case "bubble":
      return bubble();
    case "key":
      return key();
    case "code":
      return code();
    case "jar":
      return jar();
    case "unplugged":
      return unplugged();
    case "lost":
      return lost();
    case "ripple":
      return ripple();
  }
}

/** What makes a scene a different scene. Progress alone does not: it moves the one that is playing. */
export function sceneKey(spec: SceneSpec): string {
  const { progress: _progress, ...shape } = spec as SceneSpec & { progress?: number };
  return JSON.stringify(shape);
}
export function sceneProgress(spec: SceneSpec): number {
  return "progress" in spec && Number.isFinite(spec.progress) ? clamp01(spec.progress) : 0;
}
