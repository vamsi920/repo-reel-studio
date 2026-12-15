# Neo Bots launch videos

Four 32-second launch films (1920x1080, 30 fps) made with Remotion from the
product's own bot rig (`src/bots/` is a copy of `src/components/features/bots/bot-avatar.tsx`,
`bots.css`, `src/lib/bots/model.ts` and `templates.ts` from the app) and an
original soundtrack.

| File | Story |
| --- | --- |
| `01-Introducing-Neo-Bots` | Cold open, the eight starters slam in on the beat, title, what a bot does, end card |
| `02-Give-It-A-Goal` | A one-line ask, Atlas starts three teammates, an approval card, "Shipped." |
| `03-Build-Your-Bot` | The builder: body, colours, eyes, accessory and aura change on every beat, personality dials, a name |
| `04-Always-On` | Night-time schedules, every Neo module orbiting one bot, the guardrails |

## Music

`scripts/make-music.mjs` synthesizes the four tracks from scratch (pads, arp,
drums, bass, riser, impact). No samples or third-party audio are used, so
the tracks can be used anywhere without a licence. Each track's drop lands
on a bar line that the video cuts to.

## Build

```bash
npm install
node scripts/make-music.mjs   # writes public/track-*.wav
node render.mjs               # writes out/<id>.mp4
node render.mjs --stills      # quick review frames in out/stills/
npm run studio                # live preview and scrubbing
```

The first render downloads Chrome Headless Shell (Remotion's renderer).
Nothing on screen is a usage number or a customer quote.
