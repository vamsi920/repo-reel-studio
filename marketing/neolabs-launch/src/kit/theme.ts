// NeoLabs look: the app's own colour tokens (web/app/app.css in the neolabs
// repo), Outfit for type and IBM Plex Mono for code.
import { continueRender, delayRender, staticFile } from "remotion";

export const FPS = 30;
export const W = 1920;
export const H = 1080;

export const C = {
  canvas: "#f5f8fb",
  surface: "#ffffff",
  surface2: "#eef2f7",
  ink: "#0a1b2b",
  ink2: "#44566a",
  ink3: "#5f7083",
  line: "rgba(10,27,43,0.1)",
  lineStrong: "rgba(10,27,43,0.18)",
  brand: "#0b81b7",
  deep: "#075277",
  cyan: "#22c3e6",
  violet: "#5b6cf0",
  tint: "rgba(11,129,183,0.1)",
  good: "#12813c",
  goodTint: "rgba(24,140,66,0.12)",
  warn: "#b45f04",
  warnTint: "rgba(219,119,6,0.12)",
  bad: "#c81e1e",
  badTint: "rgba(211,34,34,0.1)",
  night: "#070a10",
  nightInk: "#eef2f7",
} as const;

export const GRADIENT = "linear-gradient(110deg, #075277 0%, #0b81b7 35%, #22c3e6 65%, #5b6cf0 100%)";
export const SANS = '"Outfit", -apple-system, system-ui, sans-serif';
export const MONO = '"Plex Mono", ui-monospace, Menlo, monospace';
export const SHADOW = "0 1px 2px rgba(10,27,43,0.04), 0 12px 32px -12px rgba(10,27,43,0.14)";
export const SHADOW_LG = "0 2px 4px rgba(10,27,43,0.04), 0 50px 100px -30px rgba(7,82,119,0.32)";
export const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

/** Where the finished product lives, shown on every end card. */
export const SITE = "labs.neodevx.com";

/** Resolves once the typefaces are in; words made of cubes are sampled from them. */
export let fontsReady: Promise<unknown> = Promise.resolve();

if (typeof document !== "undefined") {
  const handle = delayRender("fonts", { timeoutInMilliseconds: 60000 });
  const faces = [
    new FontFace("Outfit", `url(${staticFile("fonts/Outfit.ttf")})`, { weight: "100 900" }),
    new FontFace("Plex Mono", `url(${staticFile("fonts/PlexMono-Regular.ttf")})`, { weight: "400" }),
    new FontFace("Plex Mono", `url(${staticFile("fonts/PlexMono-Medium.ttf")})`, { weight: "500 700" }),
  ];
  fontsReady = Promise.all(faces.map((f) => f.load().then((l) => document.fonts.add(l))))
    .catch(() => undefined)
    .finally(() => continueRender(handle));
}
