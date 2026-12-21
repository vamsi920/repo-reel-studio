import React from "react";
import type * as THREE_NS from "three";
import { CONSTELLATION } from "./landing-copy";

/**
 * The hero's 3D scene: a codebase drawn as a star map. Every point is a
 * file, every line an import, and the folders form clusters. A bright spark
 * is Neo working through it: it sweeps the map while it learns, edits the
 * files a task needs (amber), runs the tests until they turn green and then
 * ships the change (a ring goes out). Then the map resets and it starts over.
 *
 * The pointer bends the map away from it and names the file under it; the
 * map tilts toward the pointer and leans in as the page scrolls.
 *
 * three.js is imported dynamically so the landing page's first paint does not
 * wait for it. With reduced motion the scene renders one still frame; without
 * WebGL a flat drawing stands in.
 */

export type ConstellationPhase = 0 | 1 | 2 | 3;

export interface ConstellationHover {
  label: string;
  x: number;
  y: number;
}

interface Props {
  onPhase?: (phase: ConstellationPhase, file: string) => void;
  onHover?: (hover: ConstellationHover | null) => void;
  /** 0 at the top of the hero, 1 once it has scrolled away. */
  scrollRef?: React.RefObject<number>;
  className?: string;
}

interface GraphNode {
  label: string;
  cluster: number;
  base: [number, number, number];
  isTest: boolean;
}

interface Graph {
  nodes: GraphNode[];
  edges: [number, number][];
  targets: { edit: number[]; tests: number[] };
}

/** Deterministic random numbers so the map is the same on every visit. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gauss(rand: () => number) {
  const u = Math.max(1e-6, rand());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

export function buildGraph(): Graph {
  const rand = rng(20261220);
  const nodes: GraphNode[] = [];
  const edges: [number, number][] = [];
  const clusters = CONSTELLATION.clusters;
  const count = clusters.length;
  const members: number[][] = [];

  clusters.forEach((cluster, c) => {
    // Cluster centres on a wide, flattened ring so the map reads in 16:9.
    const angle = (c / count) * Math.PI * 2 + 0.3;
    const radius = 4.2 + (c % 2) * 1.1;
    const center: [number, number, number] = [
      Math.cos(angle) * radius,
      Math.sin(angle * 2) * 0.9 + (c % 3) * 0.35 - 0.35,
      Math.sin(angle) * radius * 0.55,
    ];
    const ids: number[] = [];
    const files = [...cluster.files];
    while (files.length < 20) {
      const word =
        CONSTELLATION.fileWords[
          Math.floor(rand() * CONSTELLATION.fileWords.length)
        ];
      const name = `${word}${files.length}.${cluster.ext}`;
      if (!files.includes(name)) files.push(name);
    }
    files.forEach((file) => {
      ids.push(nodes.length);
      nodes.push({
        label: `${cluster.path}/${file}`,
        cluster: c,
        isTest: cluster.isTest === true,
        base: [
          center[0] + gauss(rand) * 0.75,
          center[1] + gauss(rand) * 0.55,
          center[2] + gauss(rand) * 0.75,
        ],
      });
    });
    members.push(ids);
  });

  members.forEach((ids, c) => {
    ids.forEach((id, i) => {
      if (i > 0) edges.push([id, ids[Math.floor(rand() * i)]]);
      if (rand() < 0.35) edges.push([id, ids[Math.floor(rand() * ids.length)]]);
      if (rand() < 0.06) {
        const other =
          members[(c + 1 + Math.floor(rand() * (count - 1))) % count];
        edges.push([id, other[Math.floor(rand() * other.length)]]);
      }
    });
  });

  const find = (label: string) => nodes.findIndex((n) => n.label === label);
  const edit = CONSTELLATION.editFiles.map(find).filter((i) => i >= 0);
  const tests = nodes
    .map((n, i) => (n.isTest ? i : -1))
    .filter((i) => i >= 0)
    .slice(0, 9);
  return { nodes, edges, targets: { edit, tests } };
}

/** The agent's route: one list of hops per phase. */
function buildRoute(graph: Graph) {
  const rand = rng(7);
  const learn: number[] = [];
  for (let i = 0; i < 16; i += 1) {
    learn.push(Math.floor(rand() * graph.nodes.length));
  }
  return [learn, graph.targets.edit, graph.targets.tests, [-1]] as const;
}

const HOP_SECONDS = [0.42, 1.25, 0.55, 2.6];
const PALETTE = [
  "#4fd4f2",
  "#6d7cf5",
  "#38bdf8",
  "#8b9cff",
  "#2dd4bf",
  "#60a5fa",
  "#a5b4fc",
  "#22d3ee",
];
const READ = "#bff4ff";
const EDIT = "#ffb547";
const PASS = "#3ee58a";

const VERTEX = `
attribute float size;
attribute vec3 tint;
varying vec3 vColor;
uniform float pixelRatio;
void main() {
  vColor = tint;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = size * pixelRatio * (34.0 / -mv.z);
  gl_Position = projectionMatrix * mv;
}`;

const FRAGMENT = `
varying vec3 vColor;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float halo = smoothstep(0.5, 0.0, d);
  float core = smoothstep(0.16, 0.0, d);
  gl_FragColor = vec4(vColor * (halo * 0.55 + core * 1.1), halo);
}`;

function hasWebGL(): boolean {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(
      window.WebGLRenderingContext &&
      (canvas.getContext("webgl2") || canvas.getContext("webgl")),
    );
  } catch {
    return false;
  }
}

function Fallback({ className }: { className?: string }) {
  const graph = React.useMemo(() => buildGraph(), []);
  const project = (p: [number, number, number]) => [
    300 + p[0] * 48 + p[2] * 8,
    170 - p[1] * 48 + p[2] * 6,
  ];
  return (
    <svg
      viewBox="0 0 600 340"
      className={className}
      role="img"
      aria-label={CONSTELLATION.ariaLabel}
    >
      {graph.edges.map(([a, b], i) => {
        const [x1, y1] = project(graph.nodes[a].base);
        const [x2, y2] = project(graph.nodes[b].base);
        return (
          <line
            key={i}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke="rgba(120,200,240,0.18)"
          />
        );
      })}
      {graph.nodes.map((n) => {
        const [x, y] = project(n.base);
        return (
          <circle
            key={n.label}
            cx={x}
            cy={y}
            r={2.4}
            fill={PALETTE[n.cluster % PALETTE.length]}
          />
        );
      })}
    </svg>
  );
}

export function LandingConstellation({
  onPhase,
  onHover,
  scrollRef,
  className,
}: Props) {
  const hostRef = React.useRef<HTMLDivElement>(null);
  const [webgl, setWebgl] = React.useState(true);
  const phaseCb = React.useRef(onPhase);
  const hoverCb = React.useRef(onHover);
  phaseCb.current = onPhase;
  hoverCb.current = onHover;

  React.useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    if (!hasWebGL()) {
      setWebgl(false);
      return undefined;
    }
    let disposed = false;
    let cleanup = () => {};

    import("three").then((THREE) => {
      if (disposed) return;
      cleanup = mount(THREE, host);
    });

    function mount(T: typeof THREE_NS, el: HTMLDivElement) {
      const reduce = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      const graph = buildGraph();
      const route = buildRoute(graph);
      const n = graph.nodes.length;

      const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setClearColor(0x000000, 0);
      el.appendChild(renderer.domElement);
      renderer.domElement.style.display = "block";

      const scene = new T.Scene();
      const camera = new T.PerspectiveCamera(42, 1, 0.1, 100);
      camera.position.set(0, 0.6, 12);
      const group = new T.Group();
      group.rotation.x = 0.32;
      group.position.y = 0.75;
      scene.add(group);

      // Distant dust for depth.
      const dust = new Float32Array(700 * 3);
      const dustRand = rng(99);
      for (let i = 0; i < 700; i += 1) {
        dust[i * 3] = (dustRand() - 0.5) * 60;
        dust[i * 3 + 1] = (dustRand() - 0.5) * 34;
        dust[i * 3 + 2] = -10 - dustRand() * 30;
      }
      const dustGeo = new T.BufferGeometry();
      dustGeo.setAttribute("position", new T.BufferAttribute(dust, 3));
      const dustMat = new T.PointsMaterial({
        color: 0x5d8bb0,
        size: 0.06,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      });
      scene.add(new T.Points(dustGeo, dustMat));

      // Files.
      const positions = new Float32Array(n * 3);
      const tints = new Float32Array(n * 3);
      const sizes = new Float32Array(n);
      const offsets = new Float32Array(n * 3);
      const heat = new Float32Array(n);
      const edit = new Float32Array(n);
      const pass = new Float32Array(n);
      const baseColors = graph.nodes.map(
        (node) => new T.Color(PALETTE[node.cluster % PALETTE.length]),
      );
      const readColor = new T.Color(READ);
      const editColor = new T.Color(EDIT);
      const passColor = new T.Color(PASS);
      const nodeGeo = new T.BufferGeometry();
      nodeGeo.setAttribute("position", new T.BufferAttribute(positions, 3));
      nodeGeo.setAttribute("tint", new T.BufferAttribute(tints, 3));
      nodeGeo.setAttribute("size", new T.BufferAttribute(sizes, 1));
      const nodeMat = new T.ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        uniforms: { pixelRatio: { value: renderer.getPixelRatio() } },
        transparent: true,
        depthWrite: false,
        blending: T.AdditiveBlending,
      });
      group.add(new T.Points(nodeGeo, nodeMat));

      // Imports.
      const edgeCount = graph.edges.length;
      const edgePos = new Float32Array(edgeCount * 6);
      const edgeCol = new Float32Array(edgeCount * 6);
      const edgeGeo = new T.BufferGeometry();
      edgeGeo.setAttribute("position", new T.BufferAttribute(edgePos, 3));
      edgeGeo.setAttribute("color", new T.BufferAttribute(edgeCol, 3));
      const edgeMat = new T.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
        blending: T.AdditiveBlending,
      });
      group.add(new T.LineSegments(edgeGeo, edgeMat));

      // The agent: a spark with a fading trail.
      const TRAIL = 46;
      const trailPos = new Float32Array(TRAIL * 3);
      const trailCol = new Float32Array(TRAIL * 3);
      const trailGeo = new T.BufferGeometry();
      trailGeo.setAttribute("position", new T.BufferAttribute(trailPos, 3));
      trailGeo.setAttribute("color", new T.BufferAttribute(trailCol, 3));
      const trailMat = new T.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        blending: T.AdditiveBlending,
      });
      group.add(new T.Line(trailGeo, trailMat));
      const sparkPos = new Float32Array(3);
      const sparkGeo = new T.BufferGeometry();
      sparkGeo.setAttribute("position", new T.BufferAttribute(sparkPos, 3));
      sparkGeo.setAttribute(
        "tint",
        new T.BufferAttribute(new Float32Array([1, 1, 1]), 3),
      );
      sparkGeo.setAttribute(
        "size",
        new T.BufferAttribute(new Float32Array([16]), 1),
      );
      const sparkMat = nodeMat.clone();
      group.add(new T.Points(sparkGeo, sparkMat));

      // The ship ring.
      const ringMat = new T.MeshBasicMaterial({
        color: PASS,
        transparent: true,
        opacity: 0,
        side: T.DoubleSide,
        depthWrite: false,
        blending: T.AdditiveBlending,
      });
      const ring = new T.Mesh(new T.RingGeometry(0.97, 1, 128), ringMat);
      ring.rotation.x = Math.PI / 2;
      group.add(ring);

      const pointer = { x: 0, y: 0, inside: false };
      const tilt = { x: 0, y: 0 };
      const raycaster = new T.Raycaster();
      const ndc = new T.Vector2();
      const world = new T.Vector3();
      const closest = new T.Vector3();
      const push = new T.Vector3();
      const inverse = new T.Quaternion();
      const projected = new T.Vector3();
      let lastHover = -1;

      // Agent state.
      let phase = 0;
      let hop = 0;
      let hopT = 0;
      let from = new T.Vector3(0, 0, 0);
      const to = new T.Vector3(0, 0, 0);
      let ringT = -1;
      let width = 1;
      let height = 1;

      const nodePos = (i: number, out: InstanceType<typeof T.Vector3>) =>
        out.set(
          graph.nodes[i].base[0] + offsets[i * 3],
          graph.nodes[i].base[1] + offsets[i * 3 + 1],
          graph.nodes[i].base[2] + offsets[i * 3 + 2],
        );

      const announce = () => {
        const target = route[phase][hop];
        const file =
          target >= 0 ? graph.nodes[target].label : CONSTELLATION.shipLabel;
        phaseCb.current?.(phase as ConstellationPhase, file);
      };

      const arrive = (target: number) => {
        if (target < 0) {
          ringT = 0;
          for (let i = 0; i < n; i += 1) heat[i] = Math.max(heat[i], 0.6);
          return;
        }
        heat[target] = 1;
        if (phase === 1) edit[target] = 1;
        if (phase === 2) pass[target] = 1;
        graph.edges.forEach(([a, b]) => {
          if (a === target)
            heat[b] = Math.max(heat[b], phase === 0 ? 0.55 : 0.3);
          if (b === target)
            heat[a] = Math.max(heat[a], phase === 0 ? 0.55 : 0.3);
        });
      };

      const advance = () => {
        arrive(route[phase][hop]);
        hop += 1;
        if (hop >= route[phase].length) {
          hop = 0;
          phase = (phase + 1) % 4;
          if (phase === 0) {
            edit.fill(0);
            pass.fill(0);
          }
        }
        from = to.clone();
        const target = route[phase][hop];
        if (target >= 0) nodePos(target, to);
        else to.set(0, 0, 0);
        announce();
      };

      nodePos(route[0][0], to);
      from.copy(to);
      announce();

      // Far enough back that the whole map fits the stage's width.
      const baseDistance = () => 11.5 * Math.max(1, 1.95 / camera.aspect);

      const resize = () => {
        width = Math.max(1, el.clientWidth);
        height = Math.max(1, el.clientHeight);
        renderer.setSize(width, height, false);
        renderer.domElement.style.width = `${width}px`;
        renderer.domElement.style.height = `${height}px`;
        camera.aspect = width / height;
        camera.position.z = baseDistance();
        camera.updateProjectionMatrix();
      };
      resize();
      const ro = new ResizeObserver(resize);
      ro.observe(el);

      const onMove = (event: PointerEvent) => {
        const rect = el.getBoundingClientRect();
        pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
        pointer.inside = true;
      };
      const onLeave = () => {
        pointer.inside = false;
        if (lastHover !== -1) {
          lastHover = -1;
          hoverCb.current?.(null);
        }
      };
      el.addEventListener("pointermove", onMove);
      el.addEventListener("pointerleave", onLeave);

      const step = (dt: number, time: number) => {
        const scroll = scrollRef?.current ?? 0;
        tilt.x += ((pointer.inside ? pointer.y * 0.22 : 0) - tilt.x) * 0.05;
        tilt.y += ((pointer.inside ? pointer.x * 0.35 : 0) - tilt.y) * 0.05;
        group.rotation.x = 0.32 - tilt.x + scroll * 0.25;
        group.rotation.y = time * 0.045 + tilt.y;
        camera.position.z = baseDistance() - scroll * 3;
        camera.position.y = 0.6 - scroll * 0.8;
        camera.lookAt(0, 0, 0);
        group.updateMatrixWorld();

        // Pointer bends the map away from it.
        ndc.set(pointer.x, pointer.y);
        raycaster.setFromCamera(ndc, camera);
        inverse.copy(group.quaternion).invert();
        let best = -1;
        let bestDist = 0.05;
        for (let i = 0; i < n; i += 1) {
          const node = graph.nodes[i];
          world.set(node.base[0], node.base[1], node.base[2]);
          group.localToWorld(world);
          let tx = 0;
          let ty = 0;
          let tz = 0;
          if (pointer.inside) {
            raycaster.ray.closestPointToPoint(world, closest);
            push.subVectors(world, closest);
            const d = push.length();
            if (d < 1.6 && d > 1e-4) {
              push
                .multiplyScalar(((1.6 - d) / d) * 0.55)
                .applyQuaternion(inverse);
              tx = push.x;
              ty = push.y;
              tz = push.z;
            }
            projected.copy(world).project(camera);
            const sx = projected.x - pointer.x;
            const sy = (projected.y - pointer.y) / camera.aspect;
            const sd = sx * sx + sy * sy;
            if (sd < bestDist * bestDist) {
              bestDist = Math.sqrt(sd);
              best = i;
            }
          }
          offsets[i * 3] += (tx - offsets[i * 3]) * 0.12;
          offsets[i * 3 + 1] += (ty - offsets[i * 3 + 1]) * 0.12;
          offsets[i * 3 + 2] += (tz - offsets[i * 3 + 2]) * 0.12;
          positions[i * 3] = node.base[0] + offsets[i * 3];
          positions[i * 3 + 1] = node.base[1] + offsets[i * 3 + 1];
          positions[i * 3 + 2] = node.base[2] + offsets[i * 3 + 2];

          heat[i] = Math.max(0, heat[i] - dt * 0.55);
          edit[i] = Math.max(edit[i] > 0 ? 0.45 : 0, edit[i] - dt * 0.4);
          const color = baseColors[i].clone().multiplyScalar(0.62);
          color.lerp(readColor, heat[i] * 0.85);
          if (edit[i] > 0) color.lerp(editColor, Math.min(1, edit[i] + 0.35));
          if (pass[i] > 0) color.lerp(passColor, 0.9);
          if (i === best) color.lerp(readColor, 0.9);
          tints[i * 3] = color.r;
          tints[i * 3 + 1] = color.g;
          tints[i * 3 + 2] = color.b;
          sizes[i] =
            (node.isTest ? 5.6 : 6.4) +
            heat[i] * 7 +
            edit[i] * 6 +
            pass[i] * 3 +
            (i === best ? 7 : 0);
        }
        nodeGeo.attributes.position.needsUpdate = true;
        nodeGeo.attributes.tint.needsUpdate = true;
        nodeGeo.attributes.size.needsUpdate = true;

        if (best !== lastHover) {
          lastHover = best;
          if (best < 0) hoverCb.current?.(null);
        }
        if (best >= 0) {
          world.set(
            positions[best * 3],
            positions[best * 3 + 1],
            positions[best * 3 + 2],
          );
          group.localToWorld(world).project(camera);
          hoverCb.current?.({
            label: graph.nodes[best].label,
            x: ((world.x + 1) / 2) * width,
            y: ((1 - world.y) / 2) * height,
          });
        }

        for (let e = 0; e < edgeCount; e += 1) {
          const [a, b] = graph.edges[e];
          const glow = Math.max(heat[a], heat[b]);
          const greenA = pass[a] > 0 && pass[b] > 0 ? 1 : 0;
          for (let k = 0; k < 2; k += 1) {
            const id = k === 0 ? a : b;
            edgePos[e * 6 + k * 3] = positions[id * 3];
            edgePos[e * 6 + k * 3 + 1] = positions[id * 3 + 1];
            edgePos[e * 6 + k * 3 + 2] = positions[id * 3 + 2];
            const base = 0.045 + glow * 0.55;
            edgeCol[e * 6 + k * 3] = greenA ? base * 0.4 : base * 0.55;
            edgeCol[e * 6 + k * 3 + 1] = greenA ? base * 1.6 : base * 0.9;
            edgeCol[e * 6 + k * 3 + 2] = greenA ? base * 0.8 : base * 1.25;
          }
        }
        edgeGeo.attributes.position.needsUpdate = true;
        edgeGeo.attributes.color.needsUpdate = true;

        // The agent.
        hopT += dt / HOP_SECONDS[phase];
        if (hopT >= 1) {
          hopT = 0;
          advance();
        }
        const ease =
          hopT < 0.5 ? 2 * hopT * hopT : 1 - (-2 * hopT + 2) ** 2 / 2;
        const lift =
          Math.sin(Math.PI * ease) * (0.6 + from.distanceTo(to) * 0.12);
        sparkPos[0] = from.x + (to.x - from.x) * ease;
        sparkPos[1] = from.y + (to.y - from.y) * ease + lift;
        sparkPos[2] = from.z + (to.z - from.z) * ease;
        sparkGeo.attributes.position.needsUpdate = true;
        for (let t = TRAIL - 1; t > 0; t -= 1) {
          trailPos[t * 3] = trailPos[(t - 1) * 3];
          trailPos[t * 3 + 1] = trailPos[(t - 1) * 3 + 1];
          trailPos[t * 3 + 2] = trailPos[(t - 1) * 3 + 2];
        }
        trailPos.set(sparkPos, 0);
        const trailColor =
          phase === 1 ? editColor : phase === 2 ? passColor : readColor;
        for (let t = 0; t < TRAIL; t += 1) {
          const fade = (1 - t / TRAIL) ** 2;
          trailCol[t * 3] = trailColor.r * fade;
          trailCol[t * 3 + 1] = trailColor.g * fade;
          trailCol[t * 3 + 2] = trailColor.b * fade;
        }
        trailGeo.attributes.position.needsUpdate = true;
        trailGeo.attributes.color.needsUpdate = true;

        if (ringT >= 0) {
          ringT += dt / 2.2;
          ring.scale.setScalar(0.3 + ringT * 9);
          ringMat.opacity = Math.max(0, 0.7 * (1 - ringT));
          if (ringT >= 1) ringT = -1;
        }
      };

      let frame = 0;
      let running = false;
      let last = performance.now();
      let clock = 0;
      const loop = (now: number) => {
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        clock += dt;
        step(dt, clock);
        renderer.render(scene, camera);
        frame = requestAnimationFrame(loop);
      };
      const start = () => {
        if (running || reduce) return;
        running = true;
        last = performance.now();
        frame = requestAnimationFrame(loop);
      };
      const stop = () => {
        running = false;
        cancelAnimationFrame(frame);
      };

      if (reduce) {
        // One still frame, mid-task: some files read, two edited, tests green.
        route[0].forEach((i) => {
          heat[i] = 0.5;
        });
        graph.targets.edit.forEach((i) => {
          edit[i] = 1;
        });
        graph.targets.tests.forEach((i) => {
          pass[i] = 1;
        });
        phase = 2;
        step(0, 0);
        renderer.render(scene, camera);
      }

      let visible = true;
      const io = new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        if (visible && !document.hidden) start();
        else stop();
      });
      io.observe(el);
      const onVisibility = () => {
        if (document.hidden) stop();
        else if (visible) start();
      };
      document.addEventListener("visibilitychange", onVisibility);
      start();

      return () => {
        stop();
        io.disconnect();
        ro.disconnect();
        document.removeEventListener("visibilitychange", onVisibility);
        el.removeEventListener("pointermove", onMove);
        el.removeEventListener("pointerleave", onLeave);
        [dustGeo, nodeGeo, edgeGeo, trailGeo, sparkGeo, ring.geometry].forEach(
          (g) => g.dispose(),
        );
        [dustMat, nodeMat, edgeMat, trailMat, sparkMat, ringMat].forEach((m) =>
          m.dispose(),
        );
        renderer.dispose();
        renderer.domElement.remove();
      };
    }

    return () => {
      disposed = true;
      cleanup();
    };
  }, [scrollRef]);

  if (!webgl) return <Fallback className={className} />;
  return (
    <div
      ref={hostRef}
      className={className}
      role="img"
      aria-label={CONSTELLATION.ariaLabel}
    />
  );
}
