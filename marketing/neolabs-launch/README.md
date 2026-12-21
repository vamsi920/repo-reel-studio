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

## The launch films

Five one-minute films about NeoLabs itself (what it is, what it does, how it works), in the style of `Cubes-1-Meet-NeoLabs`. No sample conversations. The name comes within three seconds, then one short claim and one picture at a time.

| Composition | Idea | Default track |
|---|---|---|
| `Launch-1-Data-In-AI-Out` | The whole product, start to finish | `pop` |
| `Launch-2-Four-Words` | Prepare, Train, Prove, Launch in giant cube words | `drive` |
| `Launch-3-Then-And-Now` | It used to take a whole team; now it does not | `tech` |
| `Launch-4-Build-Yours` | Everyone uses the same AI; build one that is yours | `rise` |
| `Launch-5-Five-Reasons` | A countdown of five things to know | `dnb` |

Any film works with any of the five tracks: `node render.mjs --only=Launch-1-Data-In-AI-Out-with-tech`. Films are written in seconds (`src/films/launch/index.tsx`); `makeLaunchFilm` puts the marked cut on the music's drop and every other cut on a strong beat.

## The cube films

Five one-minute films (59 to 60 s) made with the same 3D cube scenes as the NeoLabs app. Each opens by introducing NeoLabs and is one continuous take: the cubes fly from scene to scene.

| Composition | Idea | Look | Music |
|---|---|---|---|
| `Cubes-1-Meet-NeoLabs` | The all-round introduction: the problem, the four steps, the result | light | "Upbeat Corporate Optimistic Strategy" |
| `Cubes-2-One-Little-Cube` | A story: follow one good answer, a glowing cube, until everyone gets it | dark, cinematic | "Uplifting Classical Orchestral" |
| `Cubes-3-Explained-Simply` | For someone who has never heard of this: AI as a new teammate | light, calm | "Sunset Chill Nature" |
| `Cubes-4-The-Drop` | Fast, giant words made of cubes, cuts on the beat | light, dark and blue | "Future Bass" |
| `Cubes-5-One-Real-Run` | One real training run told through its numbers | dark | "Tech Circuit Data Stream" |

- `src/cubes/scenes.ts` is a copy of `web/app/components/cubes/scenes.ts` in the neolabs repo; `extra.ts` adds words made of cubes, the swarm and the grid of examples; `film.tsx` is the engine; `src/films/cubes/index.tsx` holds the five scripts, in beats.
- Numbers are from the run on the NeoLabs landing page: 60 examples (54 to learn from, 6 held back), Qwen 2.5 0.5B on an A40 at $0.59 an hour, 21 steps with their real loss readings, two minutes of training, held-back score 20% to 63%.
- They render with WebGL on the GPU: `node render.mjs --only=Cubes` (add `--concurrency=4`).

## Build

```bash
npm ci
node scripts/get-fonts.mjs    # Outfit and IBM Plex Mono (OFL) from github.com/google/fonts
node scripts/get-music.mjs    # the tracks from Pixabay
node render.mjs               # every film into out/*.mp4
node render.mjs --only=2      # one film
node render.mjs --stills      # one frame per second into out/stills, for review
npm run studio                # Remotion Studio
```

## Music

All tracks are under the [Pixabay Content License](https://pixabay.com/service/license-summary/): free for commercial use, no attribution required. None of them is registered with YouTube Content ID (checked on each track page, 2026-12-20). The audio files are not committed; `scripts/get-music.mjs` downloads them.

- "Driving at night" by Joackkenny: https://pixabay.com/music/synthwave-driving-at-night-650951/
- "Future Technology" by MiroMaxMusic: https://pixabay.com/music/electronic-future-technology-no-copyright-650812/
- "Business Promotion" by MickeysCat: https://pixabay.com/music/corporate-business-promotion-background-music-no-copyright-641451/
- "Sealed Deep" by drmseq: https://pixabay.com/music/ambient-sealed-deep-650707/

For the cube films (none showed a Content ID registration on its page, 2026-12-21):

- "Upbeat Corporate Optimistic Strategy" by alexrockbeat: https://pixabay.com/music/corporate-upbeat-corporate-optimistic-strategy-631550/
- "Uplifting Classical Orchestral" by MiroMaxMusic: https://pixabay.com/music/orchestral-uplifting-classical-orchestral-no-copyright-653062/
- "Sunset Chill Nature" by finley-chill: https://pixabay.com/music/pop-sunset-chill-nature-529994/
- "Future Bass" by MiroMaxMusic: https://pixabay.com/music/future-bass-future-bass-no-copyright-637821/
- "Tech Circuit Data Stream" by alex-morgan: https://pixabay.com/music/techno-trance-tech-circuit-data-stream-578473/

For the launch films (Pixabay marks each as made by a person and without YouTube Content ID, 2026-12-21):

- `drive`: "Drive Breakbeat" by Rockot: https://pixabay.com/music/upbeat-drive-breakbeat-173062/
- `pop`: "High Energy Pop" by 331music: https://pixabay.com/music/pop-high-energy-pop-600473/
- `tech`: "Technology" by AtlasAudio: https://pixabay.com/music/beats-technology-636759/
- `rise`: "Energetic Upbeat Future Bass" by prettyjohn1: https://pixabay.com/music/future-bass-energetic-upbeat-future-bass-525633/
- `dnb`: "Epic Drum And Bass Breakbeat" by AudioDollar: https://pixabay.com/music/drum-n-bass-epic-drum-and-bass-breakbeat-576168/

## Before publishing

The end cards show `labs.neodevx.com` (`SITE` in `src/kit/theme.ts`). Change it if the product launches on another address.
