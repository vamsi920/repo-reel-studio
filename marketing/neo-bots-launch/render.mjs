// node render.mjs            -> out/<id>.mp4
// node render.mjs --stills   -> out/stills/<id>-<frame>.jpg for a quick review
import { bundle } from "@remotion/bundler";
import { getCompositions, renderMedia, renderStill, selectComposition } from "@remotion/renderer";
import path from "node:path";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";

// Use the Mac's SF Rounded for the film's type when it is there (local only).
const SF_ROUNDED = "/System/Library/Fonts/SFNSRounded.ttf";
if (existsSync(SF_ROUNDED)) {
  mkdirSync("public/fonts", { recursive: true });
  copyFileSync(SF_ROUNDED, "public/fonts/rounded.ttf");
}

const stills = process.argv.includes("--stills");
const frames = process.argv.find((a) => a.startsWith("--frames="))?.slice(9).split(",").map(Number);
const serveUrl = await bundle({ entryPoint: path.resolve("src/index.ts") });
for (const c of await getCompositions(serveUrl)) {
  const composition = await selectComposition({ serveUrl, id: c.id });
  if (stills) {
    const list = frames ?? Array.from({ length: Math.floor(c.durationInFrames / 60) }, (_, i) => i * 60 + 30);
    for (const f of list) {
      await renderStill({ composition, serveUrl, frame: f, output: `out/stills/${c.id}-${String(f).padStart(4, "0")}.jpg`, imageFormat: "jpeg", jpegQuality: 70, scale: 0.4 });
    }
    console.log("stills", c.id, list.length);
    continue;
  }
  await renderMedia({ composition, serveUrl, codec: "h264", crf: 18, audioCodec: "aac", outputLocation: `out/${c.id}.mp4` });
  console.log("rendered", c.id, c.durationInFrames, "frames");
}
