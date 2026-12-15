// Renders every composition to out/<id>.mp4 and a few still frames for review.
import { bundle } from "@remotion/bundler";
import { renderMedia, renderStill, selectComposition, getCompositions } from "@remotion/renderer";
import path from "node:path";

const only = process.argv[2];
const stillsOnly = process.argv.includes("--stills");
const serveUrl = await bundle({ entryPoint: path.resolve("src/index.ts") });
const comps = await getCompositions(serveUrl);
for (const c of comps) {
  if (only && only !== "--stills" && !c.id.startsWith(only)) continue;
  const composition = await selectComposition({ serveUrl, id: c.id });
  if (stillsOnly) {
    for (const f of [60, 200, 280, 400, 520, 650, 780, 900]) {
      await renderStill({ composition, serveUrl, frame: f, output: `out/stills/${c.id}-${f}.jpg`, imageFormat: "jpeg", jpegQuality: 70, scale: 0.4 });
    }
    console.log("stills", c.id);
    continue;
  }
  await renderMedia({ composition, serveUrl, codec: "h264", crf: 18, audioCodec: "aac", outputLocation: `out/${c.id}.mp4` });
  console.log("rendered", c.id);
}
