// Helpers copied from the NeoLabs app's cube engine.
export function rand(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const clamp01 = (t: number) => Math.max(0, Math.min(1, t));

/** Points along the NeoLabs arch (the logo), in a 0..100 box like the SVG. */
export function archPath(samples: number) {
  // Straight legs, rounded shoulders and a straight top, as in ARCH_LINE.
  const pts: [number, number][] = [];
  const seg = (fn: (u: number) => [number, number], n: number) => {
    for (let k = 0; k < n; k++) pts.push(fn(k / n));
  };
  const leg = 62;
  const corner = (Math.PI / 2) * 16;
  const top = 40;
  const total = leg * 2 + corner * 2 + top;
  const n = (len: number) => Math.max(2, Math.round((len / total) * samples));
  seg((u) => [14, 92 - u * leg], n(leg));
  seg((u) => [30 - 16 * Math.cos((u * Math.PI) / 2), 30 - 16 * Math.sin((u * Math.PI) / 2)], n(corner));
  seg((u) => [30 + u * top, 14], n(top));
  seg((u) => [70 + 16 * Math.sin((u * Math.PI) / 2), 30 - 16 * Math.cos((u * Math.PI) / 2)], n(corner));
  seg((u) => [86, 30 + u * leg], n(leg) + 1);
  return pts;
}
