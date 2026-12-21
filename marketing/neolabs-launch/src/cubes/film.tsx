// One continuous 3D take per film. A film is a list of shots on the beat; the
// same cubes fly from each shot's act into the next, so there are no cuts in
// the 3D, only cubes rearranging. Every frame is worked out from its number
// alone (nothing is remembered between frames), so renders are repeatable and
// can run in parallel.
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AbsoluteFill, Easing, Sequence, continueRender, delayRender, useCurrentFrame } from "remotion";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { LAUNCH_TRACKS, type LaunchTrack, SceneCtx, Soundtrack, TRACKS, type TrackKey, beatFrames } from "../kit/score";
import { C, FPS, H, SANS, W, fontsReady } from "../kit/theme";
import { AMBER, CUBES, type ActSpec, type Cube, TOTAL, WHITE, act, drift, paint, rgb } from "./extra";
import { clamp01, rand } from "./math";

export type Tone = "light" | "dark" | "brand";
export type Cam = {
  /** Turn round the act, tilt over it and distance, each from the start of the shot to its end. */
  az?: [number, number];
  el?: [number, number];
  d?: [number, number];
};
/** The bright cube: where it is and how big, in world units; `on` shots only. */
export type Hero = { x: number; y: number; z: number; s: number };
export type Shot = {
  beats: number;
  act: ActSpec;
  /** Real progress for the acts that show some, from 0..1 through the shot. */
  p?: (u: number) => number;
  cam?: Cam;
  /** Move the act on the frame, in pixels, to leave room for words. */
  shift?: [number, number];
  tone?: Tone;
  hero?: Hero | ((t: number, u: number) => Hero);
  /** Seconds a cube flies into this shot, and how far apart the first and last ones leave. */
  fly?: [number, number];
  /** Start the act this many seconds in. */
  skip?: number;
  ui?: React.FC;
};
type Style = { track: TrackKey; tone: Tone; fly?: [number, number]; pulse?: number; particles?: number; handheld?: number };

const FOV = 36;
const smooth = (t: number) => t * t * (3 - 2 * t);
const flyEase = Easing.bezier(0.7, 0, 0.2, 1);

const away = (() => {
  const r = rand(21);
  return Array.from({ length: TOTAL }, () => [r() * 2 - 1, r() * 2 - 1, r() * 2 - 1, r()] as const);
})();
const blank = (): Cube => ({ x: 0, y: 0, z: 0, sx: 0, sy: 0, sz: 0, rx: 0, ry: 0, rz: 0, r: 0, g: 0, b: 0 });

// -------------------------------------------------------------- renderer

type Kit = ReturnType<typeof makeKit>;
let kit: Kit | null = null;
function makeKit() {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(1);
  renderer.setSize(W, H, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, W / H, 0.1, 60);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

  const hemi = new THREE.HemisphereLight(0xffffff, 0xbfe9f5, 1.2);
  const key = new THREE.DirectionalLight(0xffffff, 2.4);
  key.position.set(2.6, 6, 5);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -5, right: 5, top: 4.5, bottom: -4.5, near: 1, far: 18 });
  key.shadow.radius = 5;
  key.shadow.bias = -0.0006;
  key.shadow.normalBias = 0.02;
  const rim = new THREE.DirectionalLight(0x8b9cff, 1.6);
  rim.position.set(-5, -1.5, -3);
  const under = new THREE.PointLight(0x18b4dc, 4, 9);
  under.position.set(0, -2.2, 2.4);
  const lamp = new THREE.PointLight(0xffb545, 0, 5, 1.6);
  scene.add(hemi, key, rim, under, lamp);

  const geometry = new THREE.BoxGeometry(0.1, 0.1, 0.1);
  const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshPhysicalMaterial({ roughness: 0.24, metalness: 0.15, clearcoat: 1, clearcoatRoughness: 0.1 }), TOTAL);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);

  const hero = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshPhysicalMaterial({ color: 0xffa11f, emissive: 0xff8a00, emissiveIntensity: 0.16, roughness: 0.2, clearcoat: 1 }));
  hero.castShadow = true;
  scene.add(hero);

  const floorMat = new THREE.ShadowMaterial({ color: 0x0b3f60, opacity: 0.2 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -1.62;
  floor.receiveShadow = true;
  scene.add(floor);

  // Soft dust, some of it close to the lens.
  const dot = document.createElement("canvas");
  dot.width = dot.height = 64;
  const g = dot.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.45, "rgba(255,255,255,.5)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const DUST = 420;
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(DUST * 3), 3));
  const dustMat = new THREE.PointsMaterial({ size: 0.045, map: new THREE.CanvasTexture(dot), color: 0x18b4dc, transparent: true, opacity: 0.5, depthWrite: false });
  const dust = new THREE.Points(dustGeo, dustMat);
  dust.frustumCulled = false;
  scene.add(dust);
  return { renderer, scene, camera, mesh, hero, lamp, hemi, key, under, floor, floorMat, dustGeo, dustMat, DUST };
}
const dustSeed = (() => {
  const r = rand(41);
  return Array.from({ length: 420 }, () => [r(), r(), r(), r()] as const);
})();

// -------------------------------------------------------------- the take

type Laid = Shot & { start: number; dur: number; tone: Tone; fly: [number, number] };

const camera = (shot: Laid, sec: number) => {
  const { view } = act(shot.act).scene;
  const u = sec / (shot.dur / FPS);
  // Past its end a shot's camera keeps drifting, so the next one can take over in motion.
  const mix = (r: [number, number]) => r[0] + (r[1] - r[0]) * u;
  const c = shot.cam ?? {};
  const look = new THREE.Vector3(...view.look);
  const arm = new THREE.Vector3(...view.pos).sub(look);
  const s = new THREE.Spherical().setFromVector3(arm);
  s.theta += mix(c.az ?? [-0.16, 0.12]);
  s.phi = Math.max(0.15, Math.min(1.62, s.phi - mix(c.el ?? [0, 0])));
  s.radius *= mix(c.d ?? [1.12, 0.98]);
  return { pos: new THREE.Vector3().setFromSpherical(s).add(look), look };
};
const progress = (shot: Laid, sec: number) => {
  const u = clamp01(sec / (shot.dur / FPS));
  if (shot.p) return shot.p(u);
  const a = shot.act as { progress?: number };
  return a.progress ?? 0;
};
const heroAt = (shot: Laid, sec: number): Hero | null => (typeof shot.hero === "function" ? shot.hero(sec, clamp01(sec / (shot.dur / FPS))) : (shot.hero ?? null));

function pose(shot: Laid, sec: number, i: number, c: Cube, particles: number) {
  const { scene, own } = act(shot.act);
  c.x = c.y = c.z = c.sx = c.sy = c.sz = c.rx = c.ry = c.rz = c.r = c.g = c.b = 0;
  const dark = shot.tone !== "light";
  if (own || i < CUBES) scene.place(i, c, { t: sec + (shot.skip ?? 0), p: progress(shot, sec), dark });
  if (c.sx === 0 && i >= CUBES) drift(i, c, (shot.start + sec * FPS) / FPS, dark, particles);
}

function draw(k: Kit, shots: Laid[], style: Style, frame: number, bf: number) {
  let n = shots.length - 1;
  while (n > 0 && frame < shots[n]!.start) n--;
  const shot = shots[n]!;
  const prev = n > 0 ? shots[n - 1]! : null;
  const sec = (frame - shot.start) / FPS;
  const [MORPH, STAGGER] = shot.fly;
  const T = frame / FPS;
  const a = blank();
  const b = blank();
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const particles = style.particles ?? 0.16;
  const beat = Math.exp(-(frame % bf) / 5) * (style.pulse ?? 0.02);

  // Tone, eased across the first moments of a shot.
  const level = (t: Tone) => (t === "light" ? 0 : 1);
  const tk = prev ? smooth(clamp01(sec / 0.5)) : 1;
  const dark = (prev ? level(prev.tone) : 0) * (1 - tk) + level(shot.tone) * tk;

  const opening = !prev;
  for (let i = 0; i < TOTAL; i++) {
    const [ax, ay, az, dl] = away[i]!;
    pose(shot, sec, i, b, particles);
    const m = flyEase(clamp01((sec - dl * STAGGER) / MORPH));
    if (m < 1) {
      if (prev) pose(prev, sec + prev.dur / FPS, i, a, particles);
      else {
        // The first act gathers out of deep space.
        Object.assign(a, b);
        a.x = b.x + ax * 7;
        a.y = b.y + ay * 5;
        a.z = b.z + az * 6 - 2;
        a.sx = a.sy = a.sz = b.sx * 0.4;
      }
      const wasOut = a.sx === 0;
      const isOut = b.sx === 0;
      if (wasOut) {
        a.x = b.x + ax * 1.6;
        a.y = b.y + ay * 1.6;
        a.z = b.z + az * 1.6;
        a.r = b.r;
        a.g = b.g;
        a.b = b.b;
      }
      if (isOut) {
        b.x = a.x + ax * 1.2;
        b.y = a.y + ay * 1.2;
        b.z = a.z + az * 1.2;
        b.r = a.r;
        b.g = a.g;
        b.b = a.b;
      }
      const f = Math.sin(m * Math.PI);
      const mix = (p: number, q: number) => p + (q - p) * m;
      const wrap = (v: number) => v % (Math.PI * 2);
      // On the way every cube swings a little round the middle: a swarm, not a slide.
      const x = mix(a.x, b.x) + ax * f * 0.55;
      const z = mix(a.z, b.z) + az * f * 0.7;
      const turn = f * (opening ? 0.9 : 0.55);
      b.x = x * Math.cos(turn) + z * Math.sin(turn);
      b.z = z * Math.cos(turn) - x * Math.sin(turn);
      b.y = mix(a.y, b.y) + ay * f * 0.5 + f * 0.18;
      b.sx = mix(a.sx, b.sx);
      b.sy = mix(a.sy, b.sy);
      b.sz = mix(a.sz, b.sz);
      b.rx = mix(wrap(a.rx), b.rx) + ax * f * 2.6;
      b.ry = mix(wrap(a.ry), b.ry) + ay * f * 2.6;
      b.rz = mix(wrap(a.rz), b.rz);
      b.r = mix(a.r, b.r);
      b.g = mix(a.g, b.g);
      b.b = mix(a.b, b.b);
    }
    const g = 1 + beat;
    dummy.position.set(b.x * g, b.y * g, b.z * g);
    dummy.rotation.set(b.rx, b.ry, b.rz);
    dummy.scale.set(b.sx || 1e-4, b.sy || 1e-4, b.sz || 1e-4);
    dummy.updateMatrix();
    k.mesh.setMatrixAt(i, dummy.matrix);
    k.mesh.setColorAt(i, color.setRGB(b.r, b.g, b.b));
  }
  k.mesh.instanceMatrix.needsUpdate = true;
  if (k.mesh.instanceColor) k.mesh.instanceColor.needsUpdate = true;

  // The bright cube travels in an arc from its last place.
  const hb = heroAt(shot, sec);
  const ha = prev ? heroAt(prev, sec + prev.dur / FPS) : null;
  const hm = smooth(clamp01(sec / 1.3));
  const h = hb && ha ? { x: ha.x + (hb.x - ha.x) * hm, y: ha.y + (hb.y - ha.y) * hm + Math.sin(hm * Math.PI) * 0.5, z: ha.z + (hb.z - ha.z) * hm + Math.sin(hm * Math.PI) * 0.7, s: ha.s + (hb.s - ha.s) * hm } : hb ? { ...hb, s: hb.s * hm } : ha ? { ...ha, s: ha.s * (1 - hm) } : null;
  k.hero.visible = Boolean(h && h.s > 0.002);
  k.lamp.intensity = 0;
  if (h) {
    k.hero.position.set(h.x, h.y + Math.sin(T * 1.8) * 0.03, h.z);
    k.hero.rotation.set(Math.sin(T * 0.9) * 0.25 + hm * (ha ? Math.PI : 0), T * 0.7, 0);
    k.hero.scale.setScalar(h.s * (1 + beat * 2));
    k.lamp.position.copy(k.hero.position).add(new THREE.Vector3(0, 0.5 + h.s, 0.9 + h.s));
    k.lamp.intensity = (dark * 2.2 + 0.6) * Math.min(1, h.s * 4);
  }

  // Dust.
  const pos = k.dustGeo.attributes.position as THREE.BufferAttribute;
  dustSeed.forEach(([p, q, r, s], i) => pos.setXYZ(i, (((p + T * 0.008 * (0.4 + s)) % 1) - 0.5) * 12, (q - 0.5) * 6 + Math.sin(T * 0.5 + i) * 0.08, (r - 0.5) * 8 - 0.6));
  pos.needsUpdate = true;
  k.dustMat.opacity = 0.16 + dark * 0.5;

  // Light.
  k.scene.environmentIntensity = 0.38 - dark * 0.12;
  k.hemi.intensity = 1.25 - dark * 0.65;
  k.key.intensity = 2.5 - dark * 0.3;
  k.under.intensity = 3 + dark * 7;
  k.floorMat.opacity = 0.2 * (1 - dark) + 0.42 * dark;
  k.floorMat.color.setHex(dark > 0.5 ? 0x000000 : 0x0b3f60);
  k.renderer.toneMappingExposure = 0.95 + dark * 0.08;

  // Camera: each shot has its own move; the change of shot is one glide.
  const cb = camera(shot, sec);
  let shift = shot.shift ?? [0, 0];
  if (prev) {
    const m = flyEase(clamp01(sec / (MORPH + STAGGER * 0.6)));
    const ca = camera(prev, sec + prev.dur / FPS);
    cb.pos.lerpVectors(ca.pos, cb.pos, m);
    cb.look.lerpVectors(ca.look, cb.look, m);
    const ps = prev.shift ?? [0, 0];
    shift = [ps[0] + (shift[0] - ps[0]) * m, ps[1] + (shift[1] - ps[1]) * m];
  }
  const hh = style.handheld ?? 0.02;
  cb.pos.x += Math.sin(T * 0.7) * hh + Math.sin(T * 1.9) * hh * 0.4;
  cb.pos.y += Math.cos(T * 0.6) * hh;
  k.camera.position.copy(cb.pos);
  k.camera.lookAt(cb.look);
  k.camera.setViewOffset(W, H, -shift[0], -shift[1], W, H);
  k.renderer.render(k.scene, k.camera);
  return dark;
}

function Stage({ shots, style, bf }: { shots: Laid[]; style: Style; bf: number }) {
  const frame = useCurrentFrame();
  const slot = useRef<HTMLDivElement>(null);
  const glow = useRef<HTMLCanvasElement>(null);
  const [handle] = useState(() => delayRender("cubes", { timeoutInMilliseconds: 90000 }));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void fontsReady.then(() => setReady(true));
  }, []);
  useLayoutEffect(() => {
    if (!ready || !slot.current) return;
    kit ??= makeKit();
    const el = kit.renderer.domElement;
    el.style.cssText = "position:absolute;inset:0;width:100%;height:100%";
    if (el.parentElement !== slot.current) slot.current.prepend(el);
    const dark = draw(kit, shots, style, frame, bf);
    // Glow: the same picture, small and soft, added on top in the dark.
    const g = glow.current?.getContext("2d");
    if (g && glow.current) {
      glow.current.style.opacity = String(dark * 0.4);
      g.clearRect(0, 0, 480, 270);
      if (dark > 0.02) g.drawImage(el, 0, 0, 480, 270);
    }
    continueRender(handle);
  }, [ready, frame, shots, style, bf, handle]);
  return (
    <div ref={slot} style={{ position: "absolute", inset: 0 }}>
      <canvas ref={glow} width={480} height={270} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", filter: "blur(26px) brightness(1.25)", mixBlendMode: "screen", zIndex: 1 }} />
    </div>
  );
}

const BG: Record<Tone, string> = {
  light: `linear-gradient(180deg, #ffffff, ${C.canvas})`,
  dark: "radial-gradient(1500px 1000px at 50% 42%, #0d2136 0%, #081422 48%, #050a12 100%)",
  brand: "linear-gradient(120deg, #064263 0%, #0a74a6 48%, #3e4fce 100%)",
};
function Backdrops({ shots }: { shots: Laid[] }) {
  const f = useCurrentFrame();
  let n = shots.length - 1;
  while (n > 0 && f < shots[n]!.start) n--;
  const shot = shots[n]!;
  const prev = n > 0 ? shots[n - 1]! : shot;
  const p = smooth(clamp01((f - shot.start) / 15));
  const a = Math.sin(f / 140) * 140;
  const b = Math.cos(f / 170) * 110;
  const lights = shot.tone === "light" ? [0.24, 0.17] : [0.2, 0.2];
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ background: BG[prev.tone] }} />
      <AbsoluteFill style={{ background: BG[shot.tone], opacity: p }} />
      <AbsoluteFill style={{ background: `radial-gradient(1000px 720px at ${1500 + a}px ${180 + b}px, rgba(34,195,230,${lights[0]}), transparent 70%), radial-gradient(1100px 820px at ${260 - a}px ${980 - b}px, rgba(91,108,240,${lights[1]}), transparent 70%)` }} />
    </AbsoluteFill>
  );
}

export function makeCubeFilm(list: Shot[], style: Style) {
  const bf = beatFrames(style.track);
  let beats = 0;
  const shots: Laid[] = list.map((s) => {
    const start = Math.round(beats * bf);
    beats += s.beats;
    return { ...s, start, dur: Math.round(beats * bf) - start, tone: s.tone ?? style.tone, fly: s.fly ?? style.fly ?? [1.15, 0.5] };
  });
  return assemble(shots, style, Math.round(beats * bf), bf, bf);
}

/** A launch film is written in seconds, so it fits any of the launch tracks: the
 * cut marked `drop` lands exactly where the music drops, and every other cut
 * moves to the nearest strong beat. */
export type LaunchShot = Omit<Shot, "beats"> & { secs: number; drop?: boolean };
export function makeLaunchFilm(list: LaunchShot[], style: Omit<Style, "track">, track: LaunchTrack) {
  const bf = beatFrames(track);
  const bars = TRACKS[track].segments.reduce((n, [, b]) => n + b, 0);
  const end = bars * 4;
  const dropBeat = LAUNCH_TRACKS[track].dropBar * 4;
  const at = list.findIndex((s) => s.drop);
  const sum = (a: LaunchShot[]) => a.reduce((n, s) => n + s.secs, 0);
  const before = sum(list.slice(0, at));
  const after = sum(list.slice(at));
  const grid = bf < 11 ? 2 : bf < 17 ? 2 : 1;
  const cuts: number[] = [];
  let t = 0;
  list.forEach((s, i) => {
    const beat = i <= at ? (t / before) * dropBeat : dropBeat + ((t - before) / after) * (end - dropBeat);
    cuts.push(Math.round(beat / grid) * grid);
    t += s.secs;
  });
  cuts.push(end);
  const shots: Laid[] = list.map(({ secs: _secs, drop: _drop, ...s }, i) => {
    const start = Math.round(cuts[i]! * bf);
    return { ...s, beats: cuts[i + 1]! - cuts[i]!, start, dur: Math.round(cuts[i + 1]! * bf) - start, tone: s.tone ?? style.tone, fly: s.fly ?? style.fly ?? [0.75, 0.3] };
  });
  // Words come in on one steady step whatever the tempo.
  return assemble(shots, { ...style, track }, Math.round(end * bf), bf, 0.43 * FPS);
}

function assemble(shots: Laid[], style: Style, frames: number, bf: number, step: number) {
  function Film() {
    return (
      <AbsoluteFill style={{ background: "#fff", overflow: "hidden", fontFamily: SANS }}>
        <Soundtrack track={style.track} frames={frames} />
        <Backdrops shots={shots} />
        <Stage shots={shots} style={style} bf={bf} />
        {shots.map((s, i) => {
          const Ui = s.ui;
          if (!Ui) return null;
          return (
            <Sequence key={i} from={s.start} durationInFrames={s.dur}>
              <AbsoluteFill style={{ color: s.tone === "light" ? C.ink : C.nightInk, zIndex: 2 }}>
                <SceneCtx.Provider value={{ lead: 0, dur: s.dur, bf: step, start: s.start }}>
                  <Ui />
                </SceneCtx.Provider>
              </AbsoluteFill>
            </Sequence>
          );
        })}
      </AbsoluteFill>
    );
  }
  return { Film, frames };
}
export { AMBER, WHITE, paint, rgb };
