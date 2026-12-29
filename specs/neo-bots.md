# Neo Bots

Build-your-own bots: a persistent, customizable teammate that owns a job and
can operate every Neo module. Tag code and tests with `// @spec NB-0xx`.

## NB-001 A bot is a saved entity, and a workspace holds many

A bot has a look (body, two colours, eyes, accessory, aura), a personality
(five 0-100 dials, emoji, catchphrase), a voice, a mission, standing
instructions, a module allow-list, an autonomy level, an optional budget and
an optional home codebase. Up to `MAX_BOTS` (24) per workspace. Bots are
stored in `neodevex-bots` (zustand persist, cloud-synced) and can be
duplicated, exported to a `.neobot.json` file and imported. An imported bot
never arrives `autonomous`.

## NB-002 Starters

`BOT_TEMPLATES` ships eight starter bots plus a blank one. A starter only
pre-fills the builder; everything can be changed before the bot is created.

## NB-003 One client tool, twelve frozen commands

`bot_control` takes `{command, payload, rationale}`. The command enum
(`describe`, `help`, `act`, `open`, `delegate`, `team`, `ask`, `remember`,
`mission`, `schedule`, `emote`, `log`) never grows: the agent-server caches
the schema per tool name. New abilities are new module actions, which live
behind `act` and are listed by `help`.

Answers are receipts posted as messages. A refused receipt is sent again
(`RECEIPT_RETRY_DELAYS_MS`), and when the bot goes idle without having read
its newest receipt, the open bot page tells it once to continue. Receipts that
wait for the user, or are older than two minutes, never trigger that.

## NB-004 Module control

`act {module, action, args}` runs an action from `BOT_MODULE_SPECS`
(conversations, knowledge, testing, synth, modernize, rag, automations,
agentops, brain, usage, team, app) in the browser, against the same stores
and services the pages use. A module that is switched off for the bot is
refused. Every action is `read`, `change` or `risky`.

## NB-005 Autonomy and approval

`ask_first` holds every non-read action, `balanced` holds `risky` ones,
`autonomous` holds none. A held action becomes an approval card; when the
user approves, the studio (not the agent) executes it and posts the real
result. Declining executes nothing.

## NB-006 Budget

With a budget set, once the bot's conversation has spent it, non-read
actions are refused and a bot that is still working is stopped, in its page,
in the background and during a check-in; its terminal never asks the studio.
Woken again it may spend another tenth of the budget, enough to answer. Reads
still work. Spend is the runtime's reported cost,
never an estimate; when the runtime reports none, the budget cannot trip and
the deck says the spend is not reported.

## NB-007 Missions

`mission` saves a plan with steps. A mission cannot be marked done while a
step is unfinished or a decision card is open.

## NB-008 Teammates

`delegate` starts a real second conversation in the bot's home (own
worktree when possible) and records it as a teammate; at most
`MAX_TEAMMATES_PER_BOT` busy at once. `team` and the deck read each
teammate's status and latest message over REST.

A teammate whose run breaks off (an error, or a server restart, which the
agent-server turns into ERROR) has not finished: the bot is told so, never
to count it done, and the deck offers Continue on it. Such a teammate stays
watched for `ERRORED_TEAMMATE_WATCH_MS` (6 h), so when it is started again
(Continue, or a message in its own chat) the bot hears its report.

## NB-009 Memory goes through review

`remember` refuses secret-looking text and queues everything else in the Neo
Brain review queue. Nothing a bot writes reaches other agents until a person
approves it.

## NB-010 Record and level

XP and level derive only from counters the studio increments when it
actually executes something (actions, missions completed, decisions
answered, hand-offs, memories). The agent cannot set them.

## NB-011 Presence

`emote` sets the mood and a short line shown in the bot's speech bubble and,
when the voice is on, spoken with the browser's speech engine. One bot at a
time can follow the user as a floating companion; the companion shows stored
state and never opens a second live socket.

## NB-012 Schedules

`schedule` (risky) creates a NeoDevX automation, cron or GitHub event, whose
prompt carries the bot's identity and mission. The deck can set up a
starter's suggested schedule and remove a schedule (which deletes the
automation; one already deleted in Automations is simply forgotten). A
schedule's runs use the bot's team model when it names a saved profile, else
the active profile.

## NB-013 Launch page

`/meet-bots` is the public launch page, standalone like `/` (no backend,
no sign-in; `isMarketingPage` in `src/root.tsx`). It renders the real
starter bots with the product's avatar rig: a crew stage, goal-to-team
lanes, a builder demo the visitor can restyle, the module grid, an
approval deck answered in place, the starters' real schedules, the mood
and rank ring, the starter cards and the guardrails. Nothing on it is a
usage number or a testimonial. The page is light throughout (white hero,
team demo and closing band, matching the launch film). Every build button
opens `/bots`. The home
page leads with bots: a "New · Introducing Neo Bots" pill above the hero,
"Bots" first in the nav, the bots section straight after the hero, a
"Your bots" rail in the hero's product window, and the closing band links
to `/meet-bots`.

A signed-out visitor who opens `/bots` lands on `/meet-bots` instead of
`/login` (`signedOutDestination`); `/bots/<id>` still asks for sign-in.

## NB-014 Models

A bot has two model settings: its own chat and the default its teammates start
on. Each is a saved LLM profile or Auto, which routes per message for that chat
whatever the user's global preference is. The picker in the chat box and the
setup card in the deck change the same setting. `delegate {model}` takes
`fast`, `balanced`, `strongest` or a profile name for one job. A bot never
launches through a named agent profile, because that drops its brief. When a
model gives no answer for 45 seconds the chat says so and offers another one;
on Auto it switches by itself after two minutes.

## NB-015 Check-ins

A bot can look at its mission on its own (hourly, every 4 hours, daily,
weekly; new bots start on daily, imported and older ones on off). The sidecar
`scripts/bot-check-ins.mjs` sends it as a message, so it happens with Neo
closed. It waits while the bot works, waits for the user or was used in the
last 20 minutes, stops at the bot's budget, and pauses after 7 check-ins the
user did not answer.

## NB-016 Background work

While Neo is open on any page, every started bot's commands are answered, its
teammates are followed and its spend is read. A teammate that stops wakes its
bot with the report. One browser tab drives a bot at a time. A command that
would change something is never run more than two minutes late.

## NB-017 Goal-first creation

One sentence creates a bot: the closest template gives its look and habits,
the sentence is its mission, and it starts working at once. Templates are
searchable by what people call the job.

## NB-018 Measured missions

A mission may carry a metric with a target. A reading without a source is
refused. The deck charts readings against the target.

## NB-019 Place in the app

Bots are the first section of the sidebar, with a roster that shows what each
is doing and how many decisions wait. Every section can be moved or hidden,
the choice follows the account, and hidden sections stay in the command menu.

## NB-020 Access through chat

A bot that lacks something asks for it in the chat and carries on by itself
once it has it. Every bot has the `access` abilities, whatever modules it was
given: `search {need}` (plain words), `request`, `list`, `check`, `remove`.

A request is one of: a service Neo signs in to, a tool from the catalog, any
other tool server by address or command, one named key, or a plugin. It puts a
card in the chat, the deck and the inbox with the reason, where to get the key
and the form itself. Raising a card changes nothing and needs no approval; only
the user completing it does.

- What the user types goes to the encrypted stores. It never enters the chat,
  the bots store or a receipt; the bot is told names only.
- A key is remembered for later chats unless the user unticks that.
- A tool is tested before it is saved. A failed test keeps the card open.
- One open card per thing, four access cards at most. After "Not now" the same
  request is refused unless the user brings it up (`again: true`).
- Something already given is used at once, without a card.
- Payment, bank and identity details and one-time codes can never be requested,
  nor names that change how programs run (`PATH`, `LD_*`, ...).
- A tool outside the catalog shows its address or command and says so.
- `remove` waits for a click at every autonomy level.

## NB-021 Tools in a running chat

A tool or plugin added from a card works in the chat that asked for it, without
a restart, and in later chats. A chat started before this existed cannot load
one; the receipt says so and names the alternatives.

## NB-022 A broken tool never blocks a chat

The agent-server answers 500 to every message, and to every new conversation,
while one connected tool does not respond. Sending and starting find the tool at
fault, switch it off and try once more. In a bot's chat the user also gets a
card to reconnect it. Any conversation can start; a running one that is not a
bot's has no way to switch a tool off.

What the user types in a bot's chat is sent as a request, because a socket
message to a blocked chat is lost without an error.

## NB-023 Setup through chat

Every bot has the `self` abilities: `get`, `update`, `change_limits`.

- Name, look, personality, voice, model and fewer check-ins change at once
  (after a click under `ask_first`).
- Mission, standing instructions and more frequent check-ins count as risky.
- Autonomy, budget, modules and home: tightening counts as a change; loosening
  waits for the user's click at every autonomy level, so text the bot read can
  never widen what it may do. Changing limits works with the budget spent.
