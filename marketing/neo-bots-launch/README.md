# Neo Bots launch film

"Introducing Neo Bots", a 78-second launch film (1920x1080, 30 fps) made with
Remotion. Light and calm: white paper, big rounded type with bots inline,
a mascot with a name pill, chat bubbles and real-looking product cards,
"Bots that ... for you" chapters, confetti for the wins.

The bots are the product's own avatar rig (`src/bots/` is a copy of
`bot-avatar.tsx`, `bots.css`, `model.ts` and `templates.ts` from the app).

Story: logo, "Introducing", the headline, Atlas, a one-line ask, the release
plan with its teammates, Sentinel testing, the approval card, the crew
celebrating, Kraken fixing production at night, a bot being designed,
every Neo module, "Your bots get it done", end card.

## Music

`scripts/make-music.mjs` synthesizes the soundtrack from scratch (marimba
hook, soft pad, round bass, snaps, shaker). No samples or third-party audio,
so it can be used anywhere.

## Build

```bash
npm install
node scripts/make-music.mjs   # writes public/launch.wav
node render.mjs               # writes out/Introducing-Neo-Bots.mp4
node render.mjs --stills      # review frames in out/stills/
npm run studio                # live preview and scrubbing
```

On a Mac, `render.mjs` copies the system's SF Rounded into `public/fonts/`
(git-ignored, never committed) for the type; elsewhere the system font is
used. The first render downloads Chrome Headless Shell.
