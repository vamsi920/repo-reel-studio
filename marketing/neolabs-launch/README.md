# NeoLabs launch videos

Four one-minute launch films for NeoLabs, made with Remotion (1920x1080, 30 fps). Pick one.

| Composition | Concept | Music |
|---|---|---|
| `1-Make-It-Sound-Like-You` | Story: a generic AI answer, then the same question answered in your team's voice after four steps in NeoLabs | "Driving at night" (100 bpm) |
| `2-Examples-In-A-Model-Out` | Art-directed: your team's answers float in 3D, stream into the arch, come out as a glowing learning curve, before/after and one changed address | "Future Technology" (80 bpm) |
| `3-Four-Steps` | Fast and kinetic: punch words, then the real app on tilted windows, one numbered step at a time, a feature grid and the result | "Business Promotion" (116 bpm) |
| `4-Quiet` | Minimal: one idea per shot, white space, macro close-ups of the product | "Sealed Deep" (127 bpm) |

Every cut sits on a beat of its track (`src/kit/score.tsx`). Music is cut on bar lines into a 60-second edit, kept well below full volume, and faded out at the end.

Numbers shown come from a real NeoLabs GPU run: held-back score 18% to 65%, loss 3.11 to 0.155 over 21 steps, estimate about $0.05-$0.10 and 5-10 minutes on an A40.

## Build

```bash
npm ci
node scripts/get-fonts.mjs    # Outfit and IBM Plex Mono (OFL) from github.com/google/fonts
node scripts/get-music.mjs    # the four tracks from Pixabay
node render.mjs               # all four into out/*.mp4
node render.mjs --only=2      # one film
node render.mjs --stills      # one frame per second into out/stills, for review
npm run studio                # Remotion Studio
```

## Music

All four tracks are under the [Pixabay Content License](https://pixabay.com/service/license-summary/): free for commercial use, no attribution required. None of them is registered with YouTube Content ID (checked on each track page, 2026-12-20). The audio files are not committed; `scripts/get-music.mjs` downloads them.

- "Driving at night" by Joackkenny: https://pixabay.com/music/synthwave-driving-at-night-650951/
- "Future Technology" by MiroMaxMusic: https://pixabay.com/music/electronic-future-technology-no-copyright-650812/
- "Business Promotion" by MickeysCat: https://pixabay.com/music/corporate-business-promotion-background-music-no-copyright-641451/
- "Sealed Deep" by drmseq: https://pixabay.com/music/ambient-sealed-deep-650707/

## Before publishing

The end cards show `labs.neodevx.com` (`SITE` in `src/kit/theme.ts`). Change it if the product launches on another address.
