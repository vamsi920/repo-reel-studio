# Neo Bots launch films

Six launch films for Neo Bots (1920x1080, 30 fps), made with Remotion. All
light themed, each with its own script, style and soundtrack:

| Film | Style | Length | Music |
| --- | --- | --- | --- |
| 1 Introducing Neo Bots | Calm product story: logo, headline with bots inline, chapters | ~78 s | Product Launch (future bass) |
| 2 Chaos to Calm | A week of tasks slams in; the crew sorts the board | ~43 s | Product Launch (funk) |
| 3 One Prompt, A Whole Team | Tilted 3D product window, one prompt, the team it starts | ~42 s | Modern Techno Electronic |
| 4 Meet Your New Team | Hype cut: one word or one bot per beat | ~25 s | Energetic |
| 6 Introducing Neo Bots, 1 min | Opens on the name, meets the crew at hype speed, then the One Prompt story (films 3 + 4) | ~59 s | Modern Techno Electronic |
| 5 A Day With Your Bots | A clock from 9 AM to the next morning; the sky follows | ~51 s | Upbeat Electronic |

The bots are the product's own avatar rig (`src/bots/` is a copy of
`bot-avatar.tsx`, `bots.css`, `model.ts` and `templates.ts` from the app).

## Music

The tracks come from Pixabay under the Pixabay Content License (free for
commercial video, no attribution needed). They are not stored in this repo:
`scripts/get-music.mjs` downloads them into `public/music/` and lists each
track's page and author. `scripts/find-hits.mjs` measures each track's strong
hits into `src/film/onsets.ts`; `makeFilm` (`src/film/score.tsx`) snaps every
scene cut to the nearest hit, so the edits land on the music.

## Build

```bash
npm install
node scripts/get-music.mjs        # public/music/*.mp3
node render.mjs                   # out/<film>.mp4, all five
node render.mjs --only=4          # one film
node render.mjs --stills --only=2 # review frames in out/stills/
npm run studio                    # live preview and scrubbing
```

On a Mac, `render.mjs` copies the system's SF Rounded into `public/fonts/`
(git-ignored, never committed) for the type; elsewhere the system font is
used. The first render downloads Chrome Headless Shell.
