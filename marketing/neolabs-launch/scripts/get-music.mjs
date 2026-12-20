// Downloads the soundtracks into public/music/ (git-ignored). All are from
// Pixabay under the Pixabay Content License: free to use in videos, commercial
// use included, no attribution required. None of them is registered with
// YouTube Content ID (checked on each track's page, 2026-12-20), so uploads
// should not get automatic claims. The raw tracks are not redistributed here,
// which that licence does not allow.
import { mkdirSync, writeFileSync } from "node:fs";

export const TRACKS = [
  { key: "future", title: "Future Technology", by: "MiroMaxMusic", page: "https://pixabay.com/music/electronic-future-technology-no-copyright-650812/", url: "https://cdn.pixabay.com/download/audio/2026/12/12/audio_5604a18609.mp3?filename=miromaxmusic-future-technology-no-copyright-650812.mp3" },
  { key: "promo", title: "Business Promotion", by: "MickeysCat", page: "https://pixabay.com/music/corporate-business-promotion-background-music-no-copyright-641451/", url: "https://cdn.pixabay.com/download/audio/2026/11/24/audio_99b52d515f.mp3?filename=mickeyscat-business-promotion-background-music-no-copyright-641451.mp3" },
  { key: "night", title: "Driving at night", by: "Joackkenny", page: "https://pixabay.com/music/synthwave-driving-at-night-650951/", url: "https://cdn.pixabay.com/download/audio/2026/12/12/audio_3ae710d2fc.mp3?filename=joackkenny-driving-at-night-650951.mp3" },
  { key: "deep", title: "Sealed Deep", by: "drmseq", page: "https://pixabay.com/music/ambient-sealed-deep-650707/", url: "https://cdn.pixabay.com/download/audio/2026/12/12/audio_d9b22f821d.mp3?filename=drmseq-sealed-deep-650707.mp3" },
];

if (import.meta.url === `file://${process.argv[1]}`) {
  mkdirSync("public/music", { recursive: true });
  for (const t of TRACKS) {
    const res = await fetch(t.url, { headers: { "user-agent": "Mozilla/5.0" } });
    if (!res.ok) throw new Error(`${t.key}: HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.subarray(0, 3).toString() !== "ID3" && buf[0] !== 0xff) throw new Error(`${t.key}: not an MP3`);
    writeFileSync(`public/music/${t.key}.mp3`, buf);
    console.log("saved", t.key, "-", t.title, "by", t.by, `${(buf.length / 1e6).toFixed(1)} MB`);
  }
}
