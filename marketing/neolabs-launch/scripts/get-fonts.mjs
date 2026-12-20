// Downloads the NeoLabs typefaces into public/fonts/ (git-ignored): Outfit and
// IBM Plex Mono, both under the SIL Open Font License, from Google Fonts' repo.
import { mkdirSync, writeFileSync } from "node:fs";

const FONTS = {
  "Outfit.ttf": "https://github.com/google/fonts/raw/main/ofl/outfit/Outfit%5Bwght%5D.ttf",
  "PlexMono-Regular.ttf": "https://github.com/google/fonts/raw/main/ofl/ibmplexmono/IBMPlexMono-Regular.ttf",
  "PlexMono-Medium.ttf": "https://github.com/google/fonts/raw/main/ofl/ibmplexmono/IBMPlexMono-Medium.ttf",
};
mkdirSync("public/fonts", { recursive: true });
for (const [name, url] of Object.entries(FONTS)) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.readUInt32BE(0) !== 0x00010000) throw new Error(`${name}: not a TrueType font`);
  writeFileSync(`public/fonts/${name}`, buf);
  console.log("saved", name, `${(buf.length / 1024).toFixed(0)} KB`);
}
