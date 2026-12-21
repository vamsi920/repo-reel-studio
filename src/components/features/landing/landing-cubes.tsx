import { useEffect, useRef, useState } from "react";
import { HERO_SCENE } from "./landing-copy";

/**
 * The hero's 3D piece: a few thousand small cubes that keep rebuilding what
 * Neo does. Pages of your code (learn), a </> (build), a check in a ring
 * (prove) and the Neo arch (ship). Cubes near the pointer lift and light up.
 *
 * three.js is loaded on demand so it never weighs on the first paint, and the
 * component draws a still logo when WebGL is missing.
 */

export const SCENE_PHASES = ["learn", "build", "prove", "ship"] as const;
export type ScenePhase = (typeof SCENE_PHASES)[number];

const COUNT = 2400;
const HOLD = 2.8; // seconds a shape stays
const MORPH = 1.7; // seconds between shapes

type Shape = { pos: Float32Array; scale: Float32Array };

function rand(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Four fanned sheets with lines of "text". */
function sheets(): Shape {
  const pos = new Float32Array(COUNT * 3);
  const scale = new Float32Array(COUNT);
  const r = rand(7);
  const per = COUNT / 4;
  const cols = 20;
  const rows = Math.ceil(per / cols);
  const lineLength = Array.from(
    { length: 4 * rows },
    () => 6 + Math.floor(r() * 14),
  );
  for (let i = 0; i < COUNT; i++) {
    const sheet = Math.floor(i / per);
    const k = i % per;
    const c = k % cols;
    const row = Math.floor(k / cols);
    const x0 = (c - cols / 2) * 0.11;
    const y0 = (rows / 2 - row) * 0.115;
    const angle = -0.5 + sheet * 0.08;
    const ox = (sheet - 1.5) * 0.55;
    const oz = (sheet - 1.5) * -0.45;
    pos[i * 3] = ox + x0 * Math.cos(angle);
    pos[i * 3 + 1] = y0 + (sheet - 1.5) * 0.12;
    pos[i * 3 + 2] = oz + x0 * Math.sin(angle);
    // Blank gaps every few rows read as paragraphs.
    const visible = row % 5 !== 4 && c < (lineLength[sheet * rows + row] ?? 10);
    scale[i] = visible ? 1 : 0.25;
  }
  return { pos, scale };
}

type Path = [number, number][];

/** Cubes spread along strokes, each stroke getting its share of the cubes. */
function strokes(
  parts: { path: Path; share: number }[],
  width: number,
  seed: number,
): Shape {
  const pos = new Float32Array(COUNT * 3);
  const scale = new Float32Array(COUNT);
  const r = rand(seed);
  let i = 0;
  parts.forEach((part, index) => {
    const count =
      index === parts.length - 1 ? COUNT - i : Math.round(COUNT * part.share);
    const lengths = [0];
    for (let k = 1; k < part.path.length; k++) {
      const [ax, ay] = part.path[k - 1]!;
      const [bx, by] = part.path[k]!;
      lengths.push(lengths[k - 1]! + Math.hypot(bx - ax, by - ay));
    }
    const total = lengths[lengths.length - 1] || 1;
    for (let n = 0; n < count && i < COUNT; n++, i++) {
      const at = (n / count) * total;
      let k = 1;
      while (k < lengths.length - 1 && lengths[k]! < at) k++;
      const [ax, ay] = part.path[k - 1]!;
      const [bx, by] = part.path[k]!;
      const seg = lengths[k]! - lengths[k - 1]! || 1;
      const t = (at - lengths[k - 1]!) / seg;
      const nx = -(by - ay) / seg;
      const ny = (bx - ax) / seg;
      const across = (r() - 0.5) * width;
      pos[i * 3] = ax + (bx - ax) * t + nx * across;
      pos[i * 3 + 1] = ay + (by - ay) * t + ny * across;
      pos[i * 3 + 2] = (r() - 0.5) * width;
      scale[i] = 0.9;
    }
  });
  return { pos, scale };
}

/** </> : what Neo builds. */
function code(): Shape {
  return strokes(
    [
      {
        path: [
          [-0.85, 0.95],
          [-1.85, 0],
          [-0.85, -0.95],
        ],
        share: 0.36,
      },
      {
        path: [
          [0.4, 1.3],
          [-0.4, -1.3],
        ],
        share: 0.28,
      },
      {
        path: [
          [0.85, 0.95],
          [1.85, 0],
          [0.85, -0.95],
        ],
        share: 0.36,
      },
    ],
    0.38,
    5,
  );
}

/** A check inside a ring: the tests pass. */
function check(): Shape {
  const ring: Path = [];
  for (let a = 0; a <= 64; a++) {
    const t = (a / 64) * Math.PI * 2;
    ring.push([Math.cos(t) * 1.65, Math.sin(t) * 1.65]);
  }
  return strokes(
    [
      { path: ring, share: 0.55 },
      {
        path: [
          [-0.8, 0.02],
          [-0.22, -0.58],
          [0.9, 0.72],
        ],
        share: 0.45,
      },
    ],
    0.36,
    9,
  );
}

/** The Neo arch: the change shipped. */
function arch(): Shape {
  const pts: Path = [];
  const push = (x: number, y: number) =>
    pts.push([(x - 50) / 26, (54 - y) / 26]);
  push(14, 92);
  push(14, 30);
  for (let a = 0; a <= 1; a += 0.05) {
    const t = Math.PI - (a * Math.PI) / 2;
    push(30 + 16 * Math.cos(t), 30 - 16 * Math.sin(t));
  }
  push(70, 14);
  for (let a = 0; a <= 1; a += 0.05) {
    const t = Math.PI / 2 - (a * Math.PI) / 2;
    push(70 + 16 * Math.cos(t), 30 - 16 * Math.sin(t));
  }
  push(86, 92);
  return strokes([{ path: pts, share: 1 }], 0.42, 11);
}

const ease = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

function hasWebGL() {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

export function LandingCubes({
  onPhase,
  className = "",
}: {
  onPhase?: (phase: ScenePhase) => void;
  className?: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [fallback, setFallback] = useState(false);
  const phaseRef = useRef(onPhase);
  phaseRef.current = onPhase;

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const reduced =
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    let disposed = false;
    let cleanup = () => {};
    const showStillLogo = () => {
      if (disposed) return;
      setFallback(true);
      phaseRef.current?.("ship");
    };
    if (!hasWebGL()) {
      showStillLogo();
      return;
    }

    const start = async () => {
      const THREE = await import("three");
      if (disposed) return;
      const renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      });
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      el.appendChild(renderer.domElement);
      renderer.domElement.style.display = "block";

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);
      camera.position.set(0, 0.2, 7.2);

      scene.add(new THREE.HemisphereLight(0xffffff, 0xbfe9f5, 1.6));
      const key = new THREE.DirectionalLight(0xffffff, 2.2);
      key.position.set(3, 5, 6);
      scene.add(key);
      const rim = new THREE.DirectionalLight(0x8b9cff, 1.4);
      rim.position.set(-5, -2, -3);
      scene.add(rim);

      const geometry = new THREE.BoxGeometry(0.075, 0.075, 0.075);
      const material = new THREE.MeshStandardMaterial({
        roughness: 0.32,
        metalness: 0.15,
      });
      const mesh = new THREE.InstancedMesh(geometry, material, COUNT);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      const group = new THREE.Group();
      group.add(mesh);
      scene.add(group);

      const shapes = [sheets(), code(), check(), arch()];
      const cyan = new THREE.Color("#18b4dc");
      const blue = new THREE.Color("#0b81b7");
      const indigo = new THREE.Color("#5b6cf0");
      const hot = new THREE.Color("#6ff2ff");
      const base: InstanceType<typeof THREE.Color>[] = [];
      const color = new THREE.Color();
      const jitter = new Float32Array(COUNT);
      const r = rand(3);
      for (let i = 0; i < COUNT; i++) {
        const t = i / COUNT;
        const c =
          t < 0.5
            ? cyan.clone().lerp(blue, t * 2)
            : blue.clone().lerp(indigo, (t - 0.5) * 2);
        base.push(c);
        mesh.setColorAt(i, c);
        jitter[i] = r();
      }

      const dummy = new THREE.Object3D();
      const current = new Float32Array(COUNT * 3);
      const lift = new Float32Array(COUNT); // pointer effect, eased per cube
      current.set(shapes[0]!.pos);

      // Pointer, in the group's local space on the z=0 plane.
      const pointer = new THREE.Vector2(9, 9);
      const target = { x: 0, y: 0 };
      const ray = new THREE.Raycaster();
      const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
      const hit = new THREE.Vector3();
      const local = new THREE.Vector3();
      let hasHit = false;
      const onMove = (event: PointerEvent) => {
        const rect = el.getBoundingClientRect();
        pointer.set(
          ((event.clientX - rect.left) / rect.width) * 2 - 1,
          -((event.clientY - rect.top) / rect.height) * 2 + 1,
        );
        target.x = Math.max(-1, Math.min(1, pointer.x));
        target.y = Math.max(-1, Math.min(1, pointer.y));
      };
      const onLeave = () => {
        pointer.set(9, 9);
        target.x = 0;
        target.y = 0;
      };
      window.addEventListener("pointermove", onMove);
      el.addEventListener("pointerleave", onLeave);

      const resize = () => {
        const w = el.clientWidth;
        const h = el.clientHeight;
        if (!w || !h) return;
        renderer.setSize(w, h, false);
        renderer.domElement.style.width = "100%";
        renderer.domElement.style.height = "100%";
        camera.aspect = w / h;
        // Keep the whole shape in frame on narrow screens.
        camera.position.z =
          w / h < 1.15 ? 7.2 * Math.max(1.3, 1.25 / (w / h)) : 7.2;
        camera.updateProjectionMatrix();
      };
      const ro = new ResizeObserver(resize);
      ro.observe(el);
      resize();

      let visible = true;
      const io = new IntersectionObserver(([entry]) => {
        visible = Boolean(entry?.isIntersecting);
      });
      io.observe(el);

      const cycle = HOLD + MORPH;
      let lastPhase = -1;
      const clock = new THREE.Clock();
      let elapsed = reduced ? 3 * cycle : 0;
      let raf = 0;

      const frame = () => {
        raf = requestAnimationFrame(frame);
        const dt = Math.min(0.05, clock.getDelta());
        if (!visible || document.hidden) return;
        if (!reduced) elapsed += dt;
        const loop = elapsed % (cycle * shapes.length);
        const index = Math.floor(loop / cycle);
        const within = loop - index * cycle;
        const from = shapes[index]!;
        const to = shapes[(index + 1) % shapes.length]!;
        const morphing = within > HOLD;
        const phase =
          morphing && within - HOLD > MORPH / 2
            ? (index + 1) % shapes.length
            : index;
        if (phase !== lastPhase) {
          lastPhase = phase;
          phaseRef.current?.(SCENE_PHASES[phase]!);
        }

        // Ease the group towards the pointer, plus a slow turn.
        const spin = reduced ? 0.35 : elapsed * 0.12;
        group.rotation.y +=
          (Math.sin(spin) * 0.5 + target.x * 0.45 - group.rotation.y) * 0.05;
        group.rotation.x += (-target.y * 0.25 - group.rotation.x) * 0.05;
        group.updateMatrixWorld();

        hasHit = false;
        if (pointer.x < 2) {
          ray.setFromCamera(pointer, camera);
          if (ray.ray.intersectPlane(plane, hit)) {
            local.copy(hit);
            group.worldToLocal(local);
            hasHit = true;
          }
        }

        for (let i = 0; i < COUNT; i++) {
          const delay = jitter[i]! * 0.45;
          const p = morphing
            ? ease(
                Math.min(
                  1,
                  Math.max(0, (within - HOLD) / MORPH - delay) / (1 - 0.45),
                ),
              )
            : 0;
          const ix = i * 3;
          let x = from.pos[ix]! + (to.pos[ix]! - from.pos[ix]!) * p;
          let y = from.pos[ix + 1]! + (to.pos[ix + 1]! - from.pos[ix + 1]!) * p;
          let z = from.pos[ix + 2]! + (to.pos[ix + 2]! - from.pos[ix + 2]!) * p;
          // Cubes travel along an arc between shapes.
          const swirl = Math.sin(p * Math.PI) * (0.6 + jitter[i]! * 0.8);
          x += Math.cos(i) * swirl * 0.5;
          y += Math.sin(i * 1.7) * swirl * 0.35;
          z += Math.sin(i) * swirl * 0.5;
          // Breathing.
          y += Math.sin(elapsed * 1.4 + i * 0.05) * 0.015;

          let near = 0;
          if (hasHit) {
            const dx = x - local.x;
            const dy = y - local.y;
            const d = Math.hypot(dx, dy);
            near = Math.max(0, 1 - d / 0.85);
          }
          lift[i] = lift[i]! + (near - lift[i]!) * 0.12;
          const l = lift[i]!;
          if (l > 0.001) {
            const dx = x - local.x;
            const dy = y - local.y;
            const d = Math.hypot(dx, dy) || 1;
            x += (dx / d) * l * 0.28;
            y += (dy / d) * l * 0.28;
            z += l * 0.55;
          }
          current[ix] = x;
          current[ix + 1] = y;
          current[ix + 2] = z;

          const s =
            (from.scale[i]! + (to.scale[i]! - from.scale[i]!) * p) *
            (1 + l * 0.9);
          dummy.position.set(x, y, z);
          dummy.rotation.set(
            elapsed * 0.3 + i,
            elapsed * 0.2 + i * 0.5,
            l * 1.2,
          );
          dummy.scale.setScalar(s);
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);
          color.copy(base[i]!).lerp(hot, l * 0.85);
          mesh.setColorAt(i, color);
        }
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        renderer.render(scene, camera);
      };
      frame();

      cleanup = () => {
        cancelAnimationFrame(raf);
        ro.disconnect();
        io.disconnect();
        window.removeEventListener("pointermove", onMove);
        el.removeEventListener("pointerleave", onLeave);
        geometry.dispose();
        material.dispose();
        renderer.dispose();
        renderer.domElement.remove();
      };
    };
    // The chunk can be gone (a tab older than the last deploy, no network) and
    // WebGL can still refuse a context: show the still logo, not a blank hero.
    start().catch(showStillLogo);

    return () => {
      disposed = true;
      cleanup();
    };
  }, []);

  return (
    <div
      ref={host}
      role="img"
      aria-label={HERO_SCENE.ariaLabel}
      className={`relative ${className}`}
    >
      {fallback && (
        <svg
          viewBox="0 0 100 100"
          className="absolute inset-0 m-auto h-1/2 w-1/2"
          aria-hidden
        >
          <path
            d="M14 92V30C14 20.6 21.6 14 30 14H70C78.4 14 86 20.6 86 30V92"
            fill="none"
            stroke="url(#lp-cubes-fallback)"
            strokeWidth="12"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <defs>
            <linearGradient id="lp-cubes-fallback" x1="0" x2="1" y1="0" y2="1">
              <stop offset="0" stopColor="#18b4dc" />
              <stop offset="1" stopColor="#5b6cf0" />
            </linearGradient>
          </defs>
        </svg>
      )}
    </div>
  );
}
