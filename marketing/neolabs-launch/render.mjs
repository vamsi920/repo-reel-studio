// node render.mjs                 -> out/<id>.mp4, every film
// node render.mjs --only=2        -> films whose id starts with "2"
// node render.mjs --only=Launch-1-Data-In-AI-Out-with-tech -> that film with another track
// node render.mjs --stills        -> out/stills/<id>-<frame>.jpg, one per second
// node render.mjs --frames=30,90  -> those frames only (with --stills)
import { bundle } from "@remotion/bundler";
import { getCompositions, renderMedia, renderStill, selectComposition } from "@remotion/renderer";
import { existsSync } from "node:fs";
import path from "node:path";

for (const need of ["public/music/night.mp3", "public/fonts/Outfit.ttf"]) {
  if (!existsSync(need)) {
    console.error(`Missing ${need}: run node scripts/get-music.mjs and node scripts/get-fonts.mjs first.`);
    process.exit(1);
  }
}
const stills = process.argv.includes("--stills");
const frames = process.argv.find((a) => a.startsWith("--frames="))?.slice(9).split(",").map(Number);
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
// The cube films draw with WebGL on the real GPU.
const chromiumOptions = { gl: "angle" };
const concurrency = Number(process.argv.find((a) => a.startsWith("--concurrency="))?.slice(14)) || 4;
const serveUrl = await bundle({ entryPoint: path.resolve("src/index.ts") });
for (const c of await getCompositions(serveUrl, { chromiumOptions })) {
  if (only && !only.split(",").some((o) => c.id.startsWith(o))) continue;
  // The same film with another track is rendered only when asked for by its full id.
  if (c.id.includes("-with-") && !only?.split(",").includes(c.id)) continue;
  const composition = await selectComposition({ serveUrl, id: c.id, chromiumOptions });
  if (stills) {
    const list = frames ?? Array.from({ length: Math.floor(c.durationInFrames / 30) }, (_, i) => i * 30 + 15);
    for (const f of list) {
      await renderStill({ composition, serveUrl, frame: f, output: `out/stills/${c.id}-${String(f).padStart(4, "0")}.jpg`, imageFormat: "jpeg", jpegQuality: 72, scale: 0.5, chromiumOptions });
    }
    console.log("stills", c.id, list.length);
    continue;
  }
  await renderMedia({ composition, serveUrl, chromiumOptions, concurrency, codec: "h264", crf: 18, audioCodec: "aac", audioBitrate: "256k", outputLocation: `out/${c.id}.mp4` });
  console.log("rendered", c.id, c.durationInFrames, "frames", (c.durationInFrames / 30).toFixed(1), "s");
}
