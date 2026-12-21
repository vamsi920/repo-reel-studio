/**
 * All landing-page copy lives here as plain exported values, not inline JSX
 * literals — keeps the marketing page's strings in one reviewable place and
 * sidesteps eslint's `i18next/no-literal-string` (jsx-only mode: literals
 * inside JSX are flagged, references to a variable are not). This page isn't
 * run through i18next itself yet; if/when the marketing site needs real
 * localization, these become the source for new translation.json keys.
 *
 * Every number on the page comes from Neo's published case studies
 * (`case-studies/chat`, `case-studies/tokens`); keep them in sync when those
 * are re-measured, and never add a figure that was not measured.
 */

/** Primary button label for a returning, signed-in user. */
export const CONSOLE_CTA = "Console";

export const NAV = {
  wordmark: "Neo",
  cta: "Try Neo",
  links: [
    { href: "/meet-bots", label: "Bots", badge: "New" },
    { href: "#how", label: "What it does" },
    { href: "#platform", label: "Platform" },
    { href: "#studios", label: "Studios" },
    { href: "#trust", label: "Trust" },
  ],
};

export const HERO = {
  eyebrow: "The digital developer for enterprise teams",
  titleLead: "Meet Neo.",
  titleTail: "Your digital developer.",
  subtitle:
    "Neo joins your team like a senior engineer. It learns your codebase, builds features, fixes bugs, writes the tests, modernizes legacy apps, generates test data and runs the routine work around the clock — in a governed sandbox, with every change waiting for your approval.",
  cta: "Try Neo",
  secondaryCta: "Meet Neo Bots",
  ctaSub: "Enterprise-grade models included. No API keys, nothing to install.",
};

/**
 * The hero's 3D map. A codebase drawn as a star map: each folder below is a
 * cluster, each file a point. The agent's four phases are shown under it.
 */
export const CONSTELLATION = {
  ariaLabel:
    "A codebase drawn as a star map. Neo reads the files, edits the ones a task needs, turns the tests green and ships the change.",
  repo: "acme/storefront",
  live: "Live",
  task: "Fix the flaky checkout test",
  hoverHint: "Move your pointer through the map",
  shipLabel: "PR #482 · ready for your review",
  phases: [
    {
      label: "Learn",
      line: "Reading the repository and mapping how it fits together",
      stat: "184 files mapped",
    },
    {
      label: "Build",
      line: "Editing the files the task needs",
      stat: "2 files changed",
    },
    {
      label: "Prove",
      line: "Running the tests until every one passes",
      stat: "214 tests passing",
    },
    {
      label: "Ship",
      line: "Opening a pull request for your review",
      stat: "PR #482 opened",
    },
  ],
  editFiles: ["src/checkout/useCartTotals.ts", "src/checkout/CartSummary.tsx"],
  fileWords: [
    "index",
    "types",
    "utils",
    "hooks",
    "client",
    "store",
    "schema",
    "router",
    "service",
    "config",
    "helpers",
    "errors",
    "model",
    "view",
  ],
  clusters: [
    {
      path: "src/checkout",
      ext: "ts",
      files: [
        "useCartTotals.ts",
        "CartSummary.tsx",
        "pricing.ts",
        "coupons.ts",
      ],
    },
    {
      path: "src/auth",
      ext: "ts",
      files: ["session.ts", "refresh.ts", "useUser.ts"],
    },
    { path: "src/api", ext: "ts", files: ["orders.ts", "payments.ts"] },
    {
      path: "tests",
      ext: "test.ts",
      isTest: true,
      files: ["checkout.test.ts", "cart.test.ts", "pricing.test.ts"],
    },
    {
      path: "src/catalog",
      ext: "tsx",
      files: ["ProductCard.tsx", "search.ts"],
    },
    { path: "services/billing", ext: "go", files: ["invoice.go", "stripe.go"] },
    { path: "src/ui", ext: "tsx", files: ["Button.tsx", "Modal.tsx"] },
    { path: "db/migrations", ext: "sql", files: ["0042_orders.sql"] },
  ] as {
    path: string;
    ext: string;
    files: string[];
    isTest?: boolean;
  }[],
};

/** The section that shows the real product under the hero. */
export const SHOWCASE = {
  eyebrow: "Inside Neo",
  title: "Every step on screen. Every change waits for you.",
  subtitle:
    "The same work, as you see it in Neo: the commands it runs, the edit it makes, the tests it passes and the pull request it opens.",
};

/** The product window under the hero headline. */
export const WINDOW = {
  url: "neo.neodevx.com/conversations",
  botsTitle: "Your bots",
  bots: [
    { id: "software-factory", status: "3 PRs ready for review" },
    { id: "qa-captain", status: "Testing checkout" },
    { id: "chief-of-staff", status: "2 need you" },
  ],
  nav: [
    "Conversations",
    "Knowledge",
    "Automations",
    "AgentOps",
    "Modernize",
    "Synth",
  ],
  title: "Fix the flaky checkout test",
  repo: "acme/storefront · main",
  prompt:
    "The checkout test fails about one run in five on CI. Find out why, fix it and open a PR.",
  steps: [
    "Read KT docs: checkout architecture",
    "Reproduced the failure in the sandbox (3 of 15 runs)",
    "Found a race in useCartTotals() — totals resolve after render",
    "Edited src/checkout/useCartTotals.ts",
    "Ran the suite 25× — 0 failures",
  ],
  diffFile: "src/checkout/useCartTotals.ts",
  diffRemoved: "  const totals = useMemo(() => sum(items), []);",
  diffAdded: "  const totals = useMemo(() => sum(items), [items]);",
  result: "PR #482 opened · 214 passed · waiting for your review",
  terminalTitle: "terminal",
  terminal: [
    "$ npm test -- checkout --repeat 25",
    "PASS src/checkout/CartSummary.test.tsx",
    "Tests: 214 passed, 214 total",
    "$ gh pr create --fill",
  ],
  status: "Live",
  cost: "$0.18 · 41k tokens",
};

export const STACK = {
  eyebrow: "Works with the stack you already run",
  items: [
    "TypeScript",
    "Python",
    "Java",
    "Go",
    "Rust",
    "React",
    "Node.js",
    "Kubernetes",
    "PostgreSQL",
    "Docker",
    "GitHub",
    "GitLab",
    "Jira",
    "Linear",
    "Slack",
    "Snowflake",
  ],
};

/** The scroll-filled manifesto. Words wrapped in *asterisks* get the accent. */
export const STATEMENT = {
  eyebrow: "A teammate, not a tool",
  text: "Copilots finish your *line.* Neo finishes the *job.* It learns how your systems fit together, carries work from idea to reviewed change, and remembers what it learned — so every task starts where the last one ended.",
};

export type StoryVisual = "learn" | "build" | "prove" | "automate" | "control";

export interface StoryStep {
  visual: StoryVisual;
  number: string;
  title: string;
  description: string;
  /** Short label for the card header. */
  label: string;
  items: string[];
  /** One highlighted line under the items. */
  footer: string;
}

export const STORY: {
  eyebrow: string;
  title: string;
  steps: StoryStep[];
} = {
  eyebrow: "What Neo does",
  title: "One digital developer. The whole software lifecycle.",
  steps: [
    {
      visual: "learn",
      number: "01",
      title: "Learns your codebase",
      label: "Knowledge · acme/storefront",
      description:
        "Point Neo at a repository and it maps the architecture, writes the docs and records a narrated walkthrough — so it, and every new hire, starts with real context.",
      items: [
        "Architecture overview",
        "Checkout & payments flow",
        "Auth and session lifecycle",
        "Data model · 14 tables",
      ],
      footer: "Watch KT · 11-minute walkthrough of the real code",
    },
    {
      visual: "build",
      number: "02",
      title: "Builds, fixes and refactors",
      label: "Conversation · Add SSO session refresh",
      description:
        "Features, bug fixes, refactors and dependency upgrades — written with real commands, real edits and a real browser in its own sandbox, streamed as it works.",
      items: [
        '$ rg -n "expiresAt" src/auth',
        "edit  src/auth/session.ts  +38 −6",
        "edit  src/auth/session.test.ts  +71",
        "$ npm test -- auth",
      ],
      footer: "Tests: 48 passed, 48 total",
    },
    {
      visual: "prove",
      number: "03",
      title: "Proves it works",
      label: "Verification",
      description:
        "Writes tests that fail when behaviour breaks, generates realistic, privacy-safe test data, and replays old and new apps side by side to prove a migration changed nothing.",
      items: [
        "Mutation check · new test fails on the old bug",
        "Synthetic dataset · 400 rows · 78/78 checks",
        "Replay parity · 14/14 steps identical",
      ],
      footer: "Evidence attached to the change",
    },
    {
      visual: "automate",
      number: "04",
      title: "Runs the routine, 24/7",
      label: "Automations",
      description:
        "Failed CI, nightly upgrades, new issues, webhooks from your own systems — Neo picks up recurring work on its own and ends every run with a result you can verify.",
      items: [
        "CI failed on main · fix opened",
        "Nightly dependency bump · PR ready",
        "New issue labelled bug · triaged",
      ],
      footer: "RESULT: https://github.com/acme/web/pull/913",
    },
    {
      visual: "control",
      number: "05",
      title: "You stay in control",
      label: "Review",
      description:
        "Every command is logged, every run has a budget, risky steps wait for approval, and changes arrive as diffs you review. Nothing merges itself.",
      items: [
        "Unit tests · passed",
        "Type check · clean",
        "Budget · $0.18 of $2.00",
      ],
      footer: "Approve & merge",
    },
  ],
};

export type PlatformVisual =
  | "agent"
  | "knowledge"
  | "agentops"
  | "automations"
  | "routing"
  | "anywhere";

export const PLATFORM = {
  eyebrow: "The platform",
  title: "Everything an engineering org needs to put agents to work.",
  subtitle:
    "Not a chatbot bolted onto an IDE. A governed workspace where agents investigate, build, test and report — and where you can see exactly what they did.",
  items: [
    {
      visual: "agent" as PlatformVisual,
      title: "A developer that finishes the job",
      description:
        "Terminal, file editor and browser in an isolated sandbox. Neo answers from your checked-out code with file and line references, and proves a test fails when the behaviour breaks.",
      tags: ["Bash", "File edits", "Browser", "Sub-agents"],
    },
    {
      visual: "knowledge" as PlatformVisual,
      title: "Knowledge that stays",
      description:
        "Architecture docs generated for every repository, plus a narrated, screencast-style tutorial that walks a new engineer through the real code.",
      tags: ["KT docs", "Watch KT"],
    },
    {
      visual: "agentops" as PlatformVisual,
      title: "AgentOps Control Tower",
      description:
        "Every run, tool call, token and dollar, live. Budgets that halt a run and approvals that block it — enforced server-side.",
      tags: ["Live spans", "Budgets", "Audit"],
    },
    {
      visual: "automations" as PlatformVisual,
      title: "Automations that report back",
      description:
        "Schedules, GitHub events and webhooks. Neo opens the PR, then ends every run with a result you can verify.",
      tags: ["Cron", "GitHub", "Webhooks"],
    },
    {
      visual: "routing" as PlatformVisual,
      title: "Auto model routing",
      description:
        "Picks the right model for each request, downshifts on budget and fails over when a provider has a bad day.",
      tags: ["Auto", "Fallback"],
    },
    {
      visual: "anywhere" as PlatformVisual,
      title: "Runs where you need it",
      description:
        "In the browser, as a Mac or Windows app, or self-hosted inside your VPC with your own models.",
      tags: ["Web", "macOS", "Windows", "VPC"],
    },
  ],
  agentLines: [
    'rg -n "retryPolicy" src/',
    "view src/payments/retry.ts:40-88",
    "edit src/payments/retry.ts",
    "npm test -- payments",
  ],
  kt: ["Overview", "Checkout flow", "Auth & sessions", "Data model"],
  ktVideo: "Watch KT · 11 min",
  opsRuns: [
    { name: "Nightly dependency bump", cost: "$0.42", state: "done" },
    { name: "Fix CI on main", cost: "$0.17", state: "running" },
    { name: "Refactor billing client", cost: "$1.90", state: "approval" },
  ],
  opsStates: { done: "Done", running: "Running", approval: "Needs approval" },
  automationTrigger: "On workflow_run.failure",
  automationResult: "RESULT: https://github.com/acme/web/pull/913",
  routingModels: ["Fast", "Balanced", "Frontier"],
  routingLabel: "Auto",
  anywhere: ["Web", "Mac", "Windows", "Your VPC"],
};

/** Neo Bots: the starter lineup itself comes from the product's templates. */
export const BOTS = {
  eyebrow: "New · Neo Bots",
  title: "Build a bot that owns the job. Then build another.",
  subtitle:
    "Give it a face, a personality and a mission. It plans the work, runs a team of agents across every Neo module, and brings you only the calls that need a human.",
  points: [
    {
      title: "Yours to design",
      body: "Eight bodies, any colours, eyes, accessories, an aura, a voice and five personality dials. Keep as many bots as you have jobs.",
    },
    {
      title: "Runs every module",
      body: "Conversations, Knowledge, Test, Synth, Modernize, RAG, Automations and AgentOps, all from one chat. Switch off what a bot should not touch.",
    },
    {
      title: "Works as a team",
      body: "A bot splits a big job across teammates that work in parallel, follows each one, and reports back with what actually happened.",
    },
    {
      title: "You stay in charge",
      body: "Each bot has its own modules, autonomy level and budget. Risky moves wait for your one-click approval, and anything it wants to remember goes through review first.",
    },
  ],
  cta: "Build your bot",
  more: "See everything bots can do",
  ctaSub: "Start from a ready-made bot or build one from scratch.",
};

export const STUDIOS = {
  eyebrow: "Studios",
  title: "Whole jobs, not just prompts.",
  subtitle:
    "Purpose-built studios for the work that eats quarters. Chat on the left, a live workbench on the right, and checks Neo cannot talk its way past.",
  hint: "Scroll",
  items: [
    {
      name: "Neo ME",
      kicker: "Application modernization",
      description:
        "Understand, interview, specify, characterize, migrate, verify. Parity is measured by replaying both apps side by side — not claimed by the agent.",
      stats: ["Replay parity", "Store parity", "Checkpoints"],
      accent: "#0b81b7",
    },
    {
      name: "Neo Synth",
      kicker: "Synthetic data",
      description:
        "Realistic, validated datasets from your schema, a sample export or a requirements document. Personal data is detected per column and you decide how it is treated.",
      stats: [
        "Postgres · MySQL · Oracle",
        "PII catalog",
        "Same seed, same bytes",
      ],
      accent: "#0e9f8e",
    },
    {
      name: "Environment Setup",
      kicker: "Onboarding agent",
      description:
        "Learns your stack and delivery process, connects Jira, GitLab, Slack and private hosts, and verifies every credential before it calls a step done.",
      stats: ["Verified connections", "Private networks", "Org memory"],
      accent: "#5b6cf0",
    },
    {
      name: "Knowledge",
      kicker: "KT for every repo",
      description:
        "A DeepWiki-style map of each codebase with diagrams, and Watch KT: a narrated walkthrough of the real files that a new hire can actually sit through.",
      stats: ["Architecture pages", "Mermaid diagrams", "Narrated video"],
      accent: "#d9480f",
    },
  ],
};

export const ZOOM = {
  lead: "Nothing merges",
  tail: "without you.",
  caption:
    "Every command is gated, every edit is logged, every change lands as a diff you approve.",
};

export const TRUST = {
  eyebrow: "Trust & safety",
  items: [
    {
      title: "Policy guardrails",
      description:
        "Confirmation modes, budgets per run and per agent, and approvals that block the runtime until a person answers.",
    },
    {
      title: "Isolated sandboxes",
      description:
        "Each session runs in its own workspace. Generated docs and data stay out of your commits.",
    },
    {
      title: "A full audit trail",
      description:
        "Every read, edit, command and decision is recorded with timestamps and cost — and never the model's private reasoning.",
    },
    {
      title: "Your perimeter",
      description:
        "Deploy in your cloud or VPC. Secrets are scanned out of everything an agent records.",
    },
  ],
};

export const STATS = {
  eyebrow: "Measured, not claimed",
  title: "Numbers from our published benchmarks.",
  items: [
    {
      value: 98,
      suffix: "%",
      prefix: "",
      decimals: 0,
      label: "answer accuracy on real code questions",
      detail: "Blind-judged explain tasks on flask, hono and ky.",
    },
    {
      value: 18,
      suffix: "/18",
      prefix: "",
      decimals: 0,
      label: "generated tests catch the planted bug",
      detail:
        "Graded by mutation: a test that passes on broken code scores zero.",
    },
    {
      value: 0.21,
      suffix: "",
      prefix: "$",
      decimals: 2,
      label: "average model cost per task",
      detail: "Same task set, enterprise frontier model.",
    },
    {
      value: 37,
      suffix: "%",
      prefix: "",
      decimals: 0,
      label: "fewer tokens per task",
      detail: "From Neo's terse working style, with no loss in accuracy.",
    },
  ],
  footnote:
    "Measured on Gemini 4 Argon in Neo's chat and token case studies, October 2026.",
};

export const CTA_BAND = {
  title: "Hire your first digital developer today.",
  subtitle:
    "Open the console, give it a repo, a feature, a bug or a migration, and watch it work — governed, audited and ready to ship.",
  cta: "Try Neo",
  secondary: "Meet Neo Bots",
};

export const FOOTER = {
  wordmark: "Neo",
  tagline: "The digital developer for enterprise engineering teams.",
  columns: [
    {
      title: "Product",
      links: [
        { href: "/meet-bots", label: "Neo Bots" },
        { href: "/#platform", label: "Platform" },
        { href: "/#studios", label: "Studios" },
        { href: "/#how", label: "What it does" },
      ],
    },
    {
      title: "Company",
      links: [
        { href: "/#trust", label: "Trust & safety" },
        { href: "/login", label: "Sign in" },
      ],
    },
  ],
  copyright: "© 2026 NeoDevX",
};
