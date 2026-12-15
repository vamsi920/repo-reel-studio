// Downloads the five soundtracks into public/music/ (git-ignored).
// All are from Pixabay under the Pixabay Content License: free to use in
// videos, commercial use included, no attribution required. The raw tracks
// are not redistributed with this repo, which that licence does not allow.
import { mkdirSync, writeFileSync } from "node:fs";

export const TRACKS = [
  { key: "launch", film: "1 Introducing Neo Bots", title: "Product Launch (future bass)", by: "lnplusmusic", page: "https://pixabay.com/music/future-bass-product-launch-product-614529/", url: "https://cdn.pixabay.com/download/audio/2026/10/03/audio_097c9498d4.mp3?filename=lnplusmusic-product-launch-product-614529.mp3" },
  { key: "chaos", film: "2 Chaos to Calm", title: "Product Launch (funk)", by: "gr0za", page: "https://pixabay.com/music/funk-product-product-launch-648023/", url: "https://cdn.pixabay.com/download/audio/2026/12/07/audio_a2e0882679.mp3?filename=gr0za-product-product-launch-648023.mp3" },
  { key: "prompt", film: "3 One Prompt, A Whole Team", title: "Modern Techno Electronic", by: "berrydeep", page: "https://pixabay.com/music/techno-trance-modern-techno-electronic-649417/", url: "https://cdn.pixabay.com/download/audio/2026/12/10/audio_65f5f39868.mp3?filename=berrydeep-modern-techno-electronic-649417.mp3" },
  { key: "hype", film: "4 Meet Your New Team", title: "Energetic", by: "atlasaudio", page: "https://pixabay.com/music/upbeat-energetic-energetic-music-507828/", url: "https://cdn.pixabay.com/download/audio/2026/03/24/audio_f26660b8b1.mp3?filename=atlasaudio-energetic-energetic-music-507828.mp3" },
  { key: "day", film: "5 A Day With Your Bots", title: "Upbeat Electronic", by: "atlasaudio", page: "https://pixabay.com/music/upbeat-upbeat-electronic-617615/", url: "https://cdn.pixabay.com/download/audio/2026/10/09/audio_c1d76f33c7.mp3?filename=atlasaudio-upbeat-electronic-617615.mp3" },
];

if (import.meta.url === `file://${process.argv[1]}`) {
  mkdirSync("public/music", { recursive: true });
  for (const t of TRACKS) {
    const res = await fetch(t.url, { headers: { "user-agent": "Mozilla/5.0" } });
    if (!res.ok) throw new Error(`${t.key}: HTTP ${res.status}`);
    writeFileSync(`public/music/${t.key}.mp3`, Buffer.from(await res.arrayBuffer()));
    console.log("saved", t.key, "-", t.title, "by", t.by);
  }
}
