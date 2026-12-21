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
  // The cube films (checked 2026-12-21).
  { key: "optim", title: "Upbeat Corporate Optimistic Strategy", by: "alexrockbeat", page: "https://pixabay.com/music/corporate-upbeat-corporate-optimistic-strategy-631550/", url: "https://cdn.pixabay.com/download/audio/2026/11/04/audio_734e4263c1.mp3?filename=alexrockbeat-upbeat-corporate-optimistic-strategy-631550.mp3" },
  { key: "orch", title: "Uplifting Classical Orchestral", by: "MiroMaxMusic", page: "https://pixabay.com/music/orchestral-uplifting-classical-orchestral-no-copyright-653062/", url: "https://cdn.pixabay.com/download/audio/2026/12/16/audio_409e8322e9.mp3?filename=miromaxmusic-uplifting-classical-orchestral-no-copyright-653062.mp3" },
  { key: "sunset", title: "Sunset Chill Nature", by: "finley-chill", page: "https://pixabay.com/music/pop-sunset-chill-nature-529994/", url: "https://cdn.pixabay.com/download/audio/2026/05/06/audio_61d9dda1d4.mp3?filename=finley-chill-sunset-chill-nature-529994.mp3" },
  { key: "fbass", title: "Future Bass", by: "MiroMaxMusic", page: "https://pixabay.com/music/future-bass-future-bass-no-copyright-637821/", url: "https://cdn.pixabay.com/download/audio/2026/11/16/audio_b3ea77461f.mp3?filename=miromaxmusic-future-bass-no-copyright-637821.mp3" },
  { key: "circuit", title: "Tech Circuit Data Stream", by: "alex-morgan", page: "https://pixabay.com/music/techno-trance-tech-circuit-data-stream-578473/", url: "https://cdn.pixabay.com/download/audio/2026/08/01/audio_5d4086c86b.mp3?filename=alex-morgan-tech-circuit-data-stream-578473.mp3" },
  // The launch films: high energy, made by people, no YouTube Content ID (Pixabay's own flags, 2026-12-21).
  { key: "drive", title: "Drive Breakbeat", by: "Rockot", page: "https://pixabay.com/music/upbeat-drive-breakbeat-173062/", url: "https://cdn.pixabay.com/audio/2023/10/24/audio_9408f7326a.mp3" },
  { key: "pop", title: "High Energy Pop", by: "331music", page: "https://pixabay.com/music/pop-high-energy-pop-600473/", url: "https://cdn.pixabay.com/audio/2026/09/09/audio_844ac533b9.mp3" },
  { key: "tech", title: "Technology", by: "AtlasAudio", page: "https://pixabay.com/music/beats-technology-636759/", url: "https://cdn.pixabay.com/audio/2026/11/13/audio_bd3bba7bbc.mp3" },
  { key: "rise", title: "Energetic Upbeat Future Bass", by: "prettyjohn1", page: "https://pixabay.com/music/future-bass-energetic-upbeat-future-bass-525633/", url: "https://cdn.pixabay.com/audio/2026/04/27/audio_08497a5dc7.mp3" },
  { key: "dnb", title: "Epic Drum And Bass Breakbeat", by: "AudioDollar", page: "https://pixabay.com/music/drum-n-bass-epic-drum-and-bass-breakbeat-576168/", url: "https://cdn.pixabay.com/audio/2026/07/29/audio_f4b07cd761.mp3" },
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
