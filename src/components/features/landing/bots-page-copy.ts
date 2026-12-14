/**
 * Copy for the public Neo Bots page (/meet-bots) and the bot call-outs on the
 * home page. Plain values for the same reason as `landing-copy.ts`.
 *
 * Every claim here describes something the product does today (see
 * `specs/neo-bots.md`). No customer quotes and no usage numbers: none have
 * been measured yet, and the page must not invent them.
 */
import type { BotModule, BotMood } from "#/lib/bots/model";

export const BOTS_PAGE_PATH = "/meet-bots";
export const BOTS_APP_PATH = "/bots";

/**
 * Where a signed-out visitor goes instead of /login. The bots gallery is
 * the link we share most, so someone without an account lands on the
 * launch page rather than a sign-in form. A single bot's page still asks
 * for sign-in: it belongs to someone.
 */
export function signedOutDestination(pathname: string): string {
  const path = pathname.replace(/\/+$/, "");
  return path === BOTS_APP_PATH ? BOTS_PAGE_PATH : "/login";
}

export const ANNOUNCE = {
  badge: "New",
  title: "Introducing Neo Bots",
  body: "Build a bot that owns the job",
};

export const BOTS_NAV = {
  home: "Neo",
  links: [
    { href: "#team", label: "How it works" },
    { href: "#build", label: "Build one" },
    { href: "#modules", label: "Powers" },
    { href: "#control", label: "Control" },
    { href: "#crew", label: "Starters" },
  ],
  cta: "Build your bot",
};

export const BOTS_HERO = {
  eyebrow: "Introducing",
  title: "Neo Bots",
  subtitle:
    "A bot is a teammate with a face, a personality and one job it owns. It plans the work, runs a crew of agents across every Neo module, and only stops you for the calls a human should make.",
  cta: "Build your bot",
  secondary: "Meet the crew",
  sub: "Eight starters ready to go. As many bots as you have jobs.",
};

/** Lines the hero crew says in turn; one per starter, in template order. */
export const CREW_LINES = [
  "Three small PRs, each with its tests.",
  "Checkout passes in all four browsers.",
  "The legacy app and the new one now answer the same.",
  "400 rows, zero real people.",
  "That lives in src/billing. Here is why.",
  "Morning brief: two things need you.",
  "Release checklist: 11 of 12 done.",
  "Nightly CI is green again.",
];

export const TEAM = {
  eyebrow: "How it works",
  title: "Give it a goal. It builds the team.",
  body: "Your bot turns one request into a plan, starts teammates for the parts that can run side by side, follows each one and reports back with what actually happened.",
  ask: "Get the checkout flow ready for Friday's release.",
  reply:
    "On it. Three teammates are starting; I will bring you the release call.",
  lanes: [
    {
      name: "Teammate 1 · tests",
      lines: [
        "read KT: checkout architecture",
        "wrote 14 e2e cases",
        "run suite · 2 failed",
        "fixed card form race",
        "run suite · all passed",
      ],
    },
    {
      name: "Teammate 2 · data",
      lines: [
        "import schema.prisma",
        "4 entities, 9 rules",
        "generate 400 rows",
        "validate · 78 of 78 checks",
        "loaded into fresh DB",
      ],
    },
    {
      name: "Teammate 3 · release",
      lines: [
        "open release checklist",
        "changelog drafted",
        "bump version 2.4.0",
        "waiting on approval",
        "ready to ship",
      ],
    },
  ],
};

export const BUILD = {
  eyebrow: "Make it yours",
  title: "Designed by you in thirty seconds.",
  body: "Eight bodies, any colours, five kinds of eyes, accessories, an aura and a voice. Then five personality dials for how it talks. Try it here.",
  labels: {
    body: "Body",
    colours: "Colours",
    eyes: "Eyes",
    accessory: "Accessory",
    aura: "Aura",
    mood: "Mood",
  },
  name: "Your bot",
  cta: "Build it for real",
  shuffle: "Surprise me",
};

export const MOOD_WORDS: Record<BotMood, string> = {
  idle: "Ready",
  happy: "Happy",
  thinking: "Thinking",
  working: "Working",
  celebrating: "Celebrating",
  alert: "Needs you",
  confused: "Confused",
  sleeping: "Asleep",
};

export const MODULES = {
  eyebrow: "Powers",
  title: "Every Neo module. One chat.",
  body: "A bot drives the same modules you do, through the same services the pages use. Switch off anything a bot should not touch.",
  items: [
    {
      id: "conversations",
      name: "Conversations",
      body: "Starts, reads and messages agent conversations.",
    },
    {
      id: "knowledge",
      name: "Knowledge",
      body: "Reads the architecture docs before it plans.",
    },
    {
      id: "testing",
      name: "Test",
      body: "Starts test projects and reads real results.",
    },
    {
      id: "synth",
      name: "Synth",
      body: "Generates safe, realistic test data.",
    },
    {
      id: "modernize",
      name: "Modernize",
      body: "Runs and follows legacy-to-modern projects.",
    },
    {
      id: "rag",
      name: "RAG",
      body: "Searches team knowledge and cites its answers.",
    },
    {
      id: "automations",
      name: "Automations",
      body: "Creates, switches and runs schedules and triggers.",
    },
    {
      id: "agentops",
      name: "AgentOps",
      body: "Watches runs, spend and approvals.",
    },
    { id: "brain", name: "Brain", body: "Reads what the project has learned." },
    { id: "usage", name: "Usage", body: "Reads token and cost totals." },
    { id: "team", name: "Team", body: "Sees the active team and its members." },
    {
      id: "app",
      name: "App",
      body: "Opens pages, sets the theme, talks to other bots.",
    },
  ] satisfies { id: BotModule; name: string; body: string }[],
};

export const CONTROL = {
  eyebrow: "You stay in charge",
  title: "It only stops you for the calls that matter.",
  body: "Each bot has its own autonomy level and budget. Anything that needs you lands on its deck as a card, ready in one click. On approve, Neo runs the action itself, not the model.",
  needsYou: "Needs you",
  approve: "Approve",
  decline: "Not now",
  approved: "Approved. Neo ran it.",
  declined: "Skipped. Nothing ran.",
  cards: [
    {
      kind: "Approval",
      title: "Pause the nightly release automation",
      detail:
        "Two nights of red CI in a row. Pausing until the flaky test is fixed.",
    },
    {
      kind: "Approval",
      title: "Start a Test project for acme/storefront",
      detail: "Sprint ends Friday; checkout has no end-to-end suite yet.",
    },
  ],
  levels: [
    {
      id: "ask_first",
      name: "Ask first",
      body: "Reads freely. Every change waits for your click.",
    },
    {
      id: "balanced",
      name: "Balanced",
      body: "Everyday changes go ahead. Risky ones wait for you.",
    },
    {
      id: "autonomous",
      name: "Autonomous",
      body: "Runs the job end to end inside its modules and budget.",
    },
  ],
};

export const RHYTHM = {
  eyebrow: "Always on",
  title: "Keeps the work moving while you sleep.",
  body: "Bots set up schedules and GitHub triggers through Neo Automations, so the job keeps happening without anyone asking.",
  everyWeekday: "Weekdays",
  everyDay: "Every day",
  everyHour: "Every hour",
  event: { name: "Test every pull request", when: "On each pull request" },
};

export const CHARACTER = {
  eyebrow: "Character",
  title: "A personality you set. A level it earns.",
  body: "Bots show what they are doing with their face, speak in the voice you pick, and level up only from work Neo watched them finish. The model cannot award itself XP.",
  ranks: ["Rookie", "Apprentice", "Specialist", "Veteran", "Legend"],
};

export const CREW = {
  eyebrow: "Starters",
  title: "A bot for every job.",
  body: "Start from a ready-made bot and change anything, or build one from a blank sheet.",
  owns: "Owns",
  use: "Start with",
};

export const GUARDRAILS = {
  eyebrow: "Built to be trusted",
  title: "Rules the bot cannot talk its way past.",
  items: [
    {
      title: "Enforced by Neo, not the prompt",
      body: "Module limits, approvals and budgets are checked in the app before anything runs.",
    },
    {
      title: "A budget that actually stops it",
      body: "Once a bot has spent its budget, everything except reading stops.",
    },
    {
      title: "Memory goes through review",
      body: "What a bot wants to remember waits in the Neo Brain queue until a person approves it. Secrets are refused.",
    },
    {
      title: "Every action on the record",
      body: "Each bot keeps an activity log of what it ran, what it was refused and what you decided.",
    },
  ],
};

export const BOTS_CTA = {
  title: "Hire your first bot today.",
  subtitle: "Pick a starter, give it a job, and watch it work.",
  cta: "Build your bot",
  secondary: "Back to Neo",
};
