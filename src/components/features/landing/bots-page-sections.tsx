import React from "react";
import { Link } from "react-router";
import {
  AnimatePresence,
  motion,
  useInView,
  useReducedMotion,
} from "framer-motion";
import {
  Activity,
  ArrowRight,
  BookOpen,
  Brain,
  Check,
  Database,
  FlaskConical,
  Gauge,
  GitPullRequest,
  LayoutGrid,
  Lock,
  MessagesSquare,
  RefreshCw,
  Search,
  ShieldCheck,
  Shuffle,
  Timer,
  Users,
  Wallet,
  Workflow,
  X,
  type LucideIcon,
} from "lucide-react";
import { BotAvatar } from "#/components/features/bots/bot-avatar";
import {
  BOT_ACCESSORIES,
  BOT_AURAS,
  BOT_EYES,
  BOT_MOODS,
  BOT_PALETTES,
  BOT_SPECIES,
  type BotLook,
  type BotModule,
  type BotMood,
} from "#/lib/bots/model";
import { CREW_TEMPLATES, useTicker } from "./bots-page-hero";
import {
  BOTS_APP_PATH,
  BOTS_CTA,
  BUILD,
  CHARACTER,
  CONTROL,
  CREW,
  GUARDRAILS,
  MODULES,
  MOOD_WORDS,
  RHYTHM,
  TEAM,
} from "./bots-page-copy";

const EASE = [0.22, 1, 0.36, 1] as const;
const MIDDLE_DOT = " · ";

const MODULE_ICON: Record<BotModule, LucideIcon> = {
  conversations: MessagesSquare,
  knowledge: BookOpen,
  testing: FlaskConical,
  synth: Database,
  modernize: RefreshCw,
  rag: Search,
  automations: Workflow,
  agentops: Activity,
  brain: Brain,
  usage: Gauge,
  team: Users,
  app: LayoutGrid,
};

const MODULE_NAME = Object.fromEntries(
  MODULES.items.map((item) => [item.id, item.name]),
) as Record<BotModule, string>;

function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function SectionHead({
  eyebrow,
  title,
  body,
  dark = false,
  center = false,
}: {
  eyebrow: string;
  title: string;
  body?: string;
  dark?: boolean;
  center?: boolean;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-80px" }}
      transition={{ duration: 0.7, ease: EASE }}
      className={center ? "mx-auto max-w-3xl text-center" : "max-w-3xl"}
    >
      <span
        className={
          dark
            ? "text-[12px] font-semibold tracking-[0.18em] text-[#a5b4fc] uppercase"
            : "lp-eyebrow"
        }
      >
        {eyebrow}
      </span>
      <h2 className="mt-4 text-[clamp(2rem,4.8vw,3.8rem)] leading-[1.03] font-semibold tracking-[-0.04em]">
        {title}
      </h2>
      {body && (
        <p
          className={`mt-4 text-lg leading-relaxed ${
            dark ? "text-[rgba(255,255,255,0.68)]" : "text-[var(--lp-ink-2)]"
          } ${center ? "mx-auto max-w-2xl" : "max-w-2xl"}`}
        >
          {body}
        </p>
      )}
    </motion.div>
  );
}

/* ── Goal to team ─────────────────────────────────────────────────────── */

function Lane({
  name,
  lines,
  delay,
  running,
}: {
  name: string;
  lines: string[];
  delay: number;
  running: boolean;
}) {
  const reduce = useReducedMotion();
  const [shown, setShown] = React.useState(reduce ? lines.length : 0);
  React.useEffect(() => {
    if (!running || reduce) return undefined;
    let step = 0;
    let timer = 0;
    const tick = () => {
      step = step >= lines.length + 3 ? 0 : step + 1;
      setShown(Math.min(step, lines.length));
      timer = window.setTimeout(tick, 900);
    };
    timer = window.setTimeout(tick, delay);
    return () => window.clearTimeout(timer);
  }, [running, reduce, delay, lines.length]);
  const done = shown >= lines.length;
  return (
    <div className="flex min-h-[230px] flex-col rounded-2xl border border-[var(--lp-line)] bg-[#fff] p-4 shadow-[var(--lp-shadow)]">
      <div className="flex items-center justify-between">
        <span className="text-[13px] font-semibold text-[var(--lp-ink)]">
          {name}
        </span>
        <span
          className={`h-2 w-2 rounded-full ${done ? "bg-[#34d399]" : "lp-pulse bg-[#fbbf24]"}`}
        />
      </div>
      <ul className="lp-mono mt-3 space-y-1.5 text-[12.5px]">
        {lines.slice(0, shown).map((line, i) => (
          <motion.li
            key={line}
            initial={{ opacity: 0, x: -6 }}
            animate={{ opacity: 1, x: 0 }}
            className={
              i === lines.length - 1
                ? "text-[var(--lp-green)]"
                : "text-[var(--lp-ink-2)]"
            }
          >
            {line}
          </motion.li>
        ))}
        {!done && <li className="lp-caret text-[var(--lp-ink-3)]" />}
      </ul>
    </div>
  );
}

export function BotsTeamSection() {
  const ref = React.useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { margin: "-120px" });
  const lead = CREW_TEMPLATES.find((tpl) => tpl.id === "chief-of-staff");
  return (
    <section id="team" className="bg-[#fff] px-4 pt-24 pb-28 md:pt-28 md:pb-36">
      <div ref={ref} className="mx-auto max-w-6xl">
        <SectionHead
          eyebrow={TEAM.eyebrow}
          title={TEAM.title}
          body={TEAM.body}
        />
        <div className="mt-14 grid gap-6 lg:grid-cols-[1fr_2fr]">
          <div className="flex flex-col gap-4">
            <div className="self-end rounded-2xl rounded-br-md bg-[#d9e6ff] px-4 py-3 text-[15px] text-[var(--lp-ink)]">
              {TEAM.ask}
            </div>
            <div className="flex items-end gap-3">
              {lead && (
                <BotAvatar
                  look={lead.look}
                  mood={inView ? "working" : "idle"}
                  speaking={inView}
                  size={72}
                  label={lead.name}
                />
              )}
              <div className="rounded-2xl rounded-bl-md bg-[#eef0f3] px-4 py-3 text-[15px] text-[var(--lp-ink)]">
                {TEAM.reply}
              </div>
            </div>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            {TEAM.lanes.map((lane, i) => (
              <Lane
                key={lane.name}
                name={lane.name}
                lines={lane.lines}
                delay={400 + i * 350}
                running={inView}
              />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/* ── Builder demo ─────────────────────────────────────────────────────── */

function Chips<T extends string>({
  label,
  values,
  value,
  onPick,
  testId,
}: {
  label: string;
  values: readonly T[];
  value: T;
  onPick: (next: T) => void;
  testId: string;
}) {
  return (
    <div>
      <div className="text-xs font-semibold tracking-wide text-[var(--lp-ink-3)] uppercase">
        {label}
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {values.map((item) => (
          <button
            key={item}
            type="button"
            data-testid={`${testId}-${item}`}
            aria-pressed={item === value}
            onClick={() => onPick(item)}
            className={`rounded-full border px-3 py-1 text-[13px] transition-colors ${
              item === value
                ? "border-[var(--lp-ink)] bg-[var(--lp-ink)] text-[#fff]"
                : "border-[var(--lp-line-strong)] bg-[#fff] text-[var(--lp-ink-2)] hover:border-[var(--lp-ink-3)]"
            }`}
          >
            {titleCase(item)}
          </button>
        ))}
      </div>
    </div>
  );
}

function randomOf<T>(list: readonly T[]): T {
  return list[Math.floor(Math.random() * list.length)];
}

export function BotsBuildSection() {
  const start = CREW_TEMPLATES[0];
  const [look, setLook] = React.useState<BotLook>(start.look);
  const [mood, setMood] = React.useState<BotMood>("happy");
  const update = (patch: Partial<BotLook>) =>
    setLook((prev) => ({ ...prev, ...patch }));
  const shuffle = () => {
    const palette = randomOf(BOT_PALETTES);
    setLook({
      species: randomOf(BOT_SPECIES),
      primary: palette.primary,
      secondary: palette.secondary,
      eyes: randomOf(BOT_EYES),
      accessory: randomOf(BOT_ACCESSORIES),
      aura: randomOf(BOT_AURAS),
    });
    setMood(randomOf(["happy", "celebrating", "working", "thinking"] as const));
  };
  return (
    <section id="build" className="px-4 py-28 md:py-36">
      <div className="mx-auto max-w-6xl">
        <SectionHead
          eyebrow={BUILD.eyebrow}
          title={BUILD.title}
          body={BUILD.body}
        />
        <div
          data-testid="bots-build-demo"
          className="mt-12 grid overflow-hidden rounded-[32px] border border-[var(--lp-line)] bg-[#fff] shadow-[var(--lp-shadow-lg)] lg:grid-cols-[1fr_1.2fr]"
        >
          <div
            className="relative flex flex-col items-center justify-center gap-4 p-10"
            style={{
              background: `radial-gradient(circle at 50% 40%, ${look.secondary}55, ${look.primary}22 45%, #f8fafc 80%)`,
            }}
          >
            <motion.div
              key={`${look.species}-${look.primary}`}
              initial={{ scale: 0.85, rotate: -4 }}
              animate={{ scale: 1, rotate: 0 }}
              transition={{ type: "spring", stiffness: 200, damping: 14 }}
            >
              <BotAvatar
                look={look}
                mood={mood}
                size={230}
                label={BUILD.name}
              />
            </motion.div>
            <div className="text-2xl font-semibold tracking-[-0.02em]">
              {BUILD.name}
            </div>
            <div className="flex flex-wrap justify-center gap-1.5">
              {BOT_MOODS.map((item) => (
                <button
                  key={item}
                  type="button"
                  aria-pressed={item === mood}
                  onClick={() => setMood(item)}
                  className={`rounded-full px-2.5 py-1 text-[12px] transition-colors ${
                    item === mood
                      ? "bg-[var(--lp-ink)] text-[#fff]"
                      : "bg-[rgba(255,255,255,0.7)] text-[var(--lp-ink-2)] hover:bg-[#fff]"
                  }`}
                >
                  {MOOD_WORDS[item]}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-6 p-8 md:p-10">
            <div>
              <div className="text-xs font-semibold tracking-wide text-[var(--lp-ink-3)] uppercase">
                {BUILD.labels.body}
              </div>
              <div className="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-8">
                {BOT_SPECIES.map((species) => (
                  <button
                    key={species}
                    type="button"
                    aria-label={titleCase(species)}
                    aria-pressed={species === look.species}
                    data-testid={`bots-build-species-${species}`}
                    onClick={() => update({ species })}
                    className={`flex items-center justify-center rounded-2xl border p-1 transition-all ${
                      species === look.species
                        ? "border-[var(--lp-ink)] bg-[var(--lp-bg)]"
                        : "border-transparent hover:bg-[var(--lp-bg)]"
                    }`}
                  >
                    <BotAvatar look={{ ...look, species }} size={44} still />
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div className="text-xs font-semibold tracking-wide text-[var(--lp-ink-3)] uppercase">
                {BUILD.labels.colours}
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                {BOT_PALETTES.map((palette) => (
                  <button
                    key={palette.id}
                    type="button"
                    aria-label={titleCase(palette.id)}
                    aria-pressed={palette.primary === look.primary}
                    onClick={() =>
                      update({
                        primary: palette.primary,
                        secondary: palette.secondary,
                      })
                    }
                    className={`h-8 w-8 rounded-full transition-transform hover:scale-110 ${
                      palette.primary === look.primary
                        ? "ring-2 ring-[var(--lp-ink)] ring-offset-2"
                        : ""
                    }`}
                    style={{
                      background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})`,
                    }}
                  />
                ))}
              </div>
            </div>
            <Chips
              label={BUILD.labels.eyes}
              values={BOT_EYES}
              value={look.eyes}
              onPick={(eyes) => update({ eyes })}
              testId="bots-build-eyes"
            />
            <Chips
              label={BUILD.labels.accessory}
              values={BOT_ACCESSORIES}
              value={look.accessory}
              onPick={(accessory) => update({ accessory })}
              testId="bots-build-accessory"
            />
            <Chips
              label={BUILD.labels.aura}
              values={BOT_AURAS}
              value={look.aura}
              onPick={(aura) => update({ aura })}
              testId="bots-build-aura"
            />
            <div className="mt-auto flex flex-wrap gap-3 pt-2">
              <Link
                to={BOTS_APP_PATH}
                className="lp-btn lp-btn-primary px-6 py-3 text-[15px]"
              >
                {BUILD.cta}
                <ArrowRight size={16} />
              </Link>
              <button
                type="button"
                data-testid="bots-build-shuffle"
                onClick={shuffle}
                className="lp-btn lp-btn-ghost px-6 py-3 text-[15px]"
              >
                <Shuffle size={16} />
                {BUILD.shuffle}
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ── Modules ──────────────────────────────────────────────────────────── */

export function BotsModulesSection() {
  return (
    <section id="modules" className="bg-[#fff] px-4 py-28 md:py-36">
      <div className="mx-auto max-w-6xl">
        <SectionHead
          eyebrow={MODULES.eyebrow}
          title={MODULES.title}
          body={MODULES.body}
        />
        <ul className="mt-12 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {MODULES.items.map((item, i) => {
            const Icon = MODULE_ICON[item.id];
            return (
              <motion.li
                key={item.id}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-40px" }}
                transition={{ duration: 0.5, delay: (i % 4) * 0.06 }}
                className="group rounded-2xl border border-[var(--lp-line)] bg-[var(--lp-bg)] p-5 transition-all hover:-translate-y-1 hover:bg-[#fff] hover:shadow-[var(--lp-shadow)]"
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#fff] text-[var(--lp-primary)] shadow-sm transition-colors group-hover:bg-[var(--lp-ink)] group-hover:text-[#fff]">
                  <Icon size={18} />
                </span>
                <div className="mt-4 font-semibold tracking-[-0.01em]">
                  {item.name}
                </div>
                <p className="mt-1 text-[14px] leading-snug text-[var(--lp-ink-2)]">
                  {item.body}
                </p>
              </motion.li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

/* ── Control ──────────────────────────────────────────────────────────── */

type CardState = "open" | "approved" | "declined";

export function BotsControlSection() {
  const [states, setStates] = React.useState<CardState[]>(
    CONTROL.cards.map(() => "open"),
  );
  const [level, setLevel] = React.useState(1);
  const atlas = CREW_TEMPLATES.find((tpl) => tpl.id === "chief-of-staff");
  const open = states.filter((state) => state === "open").length;
  const answer = (index: number, state: CardState) =>
    setStates((prev) => prev.map((s, i) => (i === index ? state : s)));
  return (
    <section id="control" className="px-4 py-28 md:py-36">
      <div className="mx-auto grid max-w-6xl items-center gap-14 lg:grid-cols-2">
        <div>
          <SectionHead
            eyebrow={CONTROL.eyebrow}
            title={CONTROL.title}
            body={CONTROL.body}
          />
          <div
            role="radiogroup"
            className="mt-10 grid gap-2"
            data-testid="bots-autonomy"
          >
            {CONTROL.levels.map((item, i) => (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={i === level}
                onClick={() => setLevel(i)}
                className={`flex items-start gap-3 rounded-2xl border p-4 text-left transition-all ${
                  i === level
                    ? "border-[var(--lp-ink)] bg-[#fff] shadow-[var(--lp-shadow)]"
                    : "border-[var(--lp-line)] hover:bg-[#fff]"
                }`}
              >
                <span
                  className={`mt-1 h-3 w-3 shrink-0 rounded-full border-2 ${
                    i === level
                      ? "border-[var(--lp-primary)] bg-[var(--lp-primary)]"
                      : "border-[var(--lp-ink-3)]"
                  }`}
                />
                <span>
                  <span className="block font-semibold">{item.name}</span>
                  <span className="block text-[14px] text-[var(--lp-ink-2)]">
                    {item.body}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="relative rounded-[28px] border border-[var(--lp-line)] bg-[#fff] p-6 shadow-[var(--lp-shadow-lg)]">
          <div className="flex items-center gap-4">
            {atlas && (
              <BotAvatar
                look={atlas.look}
                mood={open ? "alert" : "celebrating"}
                size={68}
                label={atlas.name}
              />
            )}
            <div>
              <div className="text-lg font-semibold">{atlas?.name}</div>
              <div className="flex items-center gap-2 text-sm text-[var(--lp-ink-2)]">
                {CONTROL.needsYou}
                <span className="rounded-full bg-[var(--lp-ink)] px-2 text-[12px] font-semibold text-[#fff]">
                  {open}
                </span>
              </div>
            </div>
          </div>
          <ul className="mt-6 space-y-3">
            {CONTROL.cards.map((card, i) => (
              <li
                key={card.title}
                data-testid={`bots-control-card-${i}`}
                className={`rounded-2xl border p-4 transition-colors ${
                  states[i] === "open"
                    ? "border-[#c4b5fd] bg-[#f5f3ff]"
                    : "border-[var(--lp-line)] bg-[var(--lp-bg)]"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="font-semibold">{card.title}</div>
                  <span className="shrink-0 rounded-full bg-[#ede9fe] px-2 py-0.5 text-[11px] font-semibold text-[#6d28d9]">
                    {card.kind}
                  </span>
                </div>
                <p className="mt-1 text-[14px] text-[var(--lp-ink-2)]">
                  {card.detail}
                </p>
                <AnimatePresence mode="wait">
                  {states[i] === "open" ? (
                    <motion.div
                      key="open"
                      exit={{ opacity: 0, y: -4 }}
                      className="mt-3 flex gap-2"
                    >
                      <button
                        type="button"
                        data-testid={`bots-control-approve-${i}`}
                        onClick={() => answer(i, "approved")}
                        className="lp-btn lp-btn-primary px-4 py-1.5 text-[13px]"
                      >
                        <Check size={14} />
                        {CONTROL.approve}
                      </button>
                      <button
                        type="button"
                        onClick={() => answer(i, "declined")}
                        className="lp-btn lp-btn-ghost px-4 py-1.5 text-[13px]"
                      >
                        <X size={14} />
                        {CONTROL.decline}
                      </button>
                    </motion.div>
                  ) : (
                    <motion.div
                      key="done"
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      className={`mt-3 text-[13px] font-medium ${
                        states[i] === "approved"
                          ? "text-[var(--lp-green)]"
                          : "text-[var(--lp-ink-3)]"
                      }`}
                    >
                      {states[i] === "approved"
                        ? CONTROL.approved
                        : CONTROL.declined}
                    </motion.div>
                  )}
                </AnimatePresence>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

/* ── Rhythm ───────────────────────────────────────────────────────────── */

function cronWords(cron: string): string {
  const [minute, hour, , , days] = cron.split(" ");
  const pad = (v: string) => v.padStart(2, "0");
  if (hour === "*") return RHYTHM.everyHour;
  const time = `${pad(hour)}:${pad(minute)}`;
  if (days === "1-5") return `${RHYTHM.everyWeekday} ${time}`;
  if (days === "*") return `${RHYTHM.everyDay} ${time}`;
  return cron;
}

export function BotsRhythmSection() {
  const scheduled = CREW_TEMPLATES.filter((tpl) => tpl.suggestedSchedule);
  return (
    <section className="bg-[#fff] px-4 py-28 md:py-36">
      <div className="mx-auto max-w-6xl">
        <SectionHead
          eyebrow={RHYTHM.eyebrow}
          title={RHYTHM.title}
          body={RHYTHM.body}
        />
        <ol className="relative mt-12 space-y-3 border-l border-[var(--lp-line-strong)] pl-8">
          {scheduled.map((tpl, i) => (
            <motion.li
              key={tpl.id}
              initial={{ opacity: 0, x: -16 }}
              whileInView={{ opacity: 1, x: 0 }}
              viewport={{ once: true, margin: "-40px" }}
              transition={{ duration: 0.5, delay: i * 0.06 }}
              className="relative flex flex-wrap items-center gap-3 rounded-2xl border border-[var(--lp-line)] bg-[var(--lp-bg)] p-4 sm:gap-4"
            >
              <span className="absolute top-1/2 -left-[41px] flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full bg-[#fff] ring-1 ring-[var(--lp-line-strong)]">
                <Timer size={11} className="text-[var(--lp-primary)]" />
              </span>
              <BotAvatar look={tpl.look} mood="working" size={44} still />
              <div className="min-w-[60%] flex-1 sm:min-w-0">
                <div className="font-semibold">
                  {tpl.suggestedSchedule?.name}
                </div>
                <div className="text-[13px] text-[var(--lp-ink-2)]">
                  {tpl.name}
                  {MIDDLE_DOT}
                  {tpl.owns}
                </div>
              </div>
              <span className="lp-mono rounded-full bg-[#fff] px-3 py-1 text-[12px] text-[var(--lp-ink-2)] ring-1 ring-[var(--lp-line)]">
                {cronWords(tpl.suggestedSchedule?.cron ?? "")}
              </span>
            </motion.li>
          ))}
          <li className="relative flex flex-wrap items-center gap-4 rounded-2xl border border-dashed border-[var(--lp-line-strong)] p-4">
            <span className="absolute top-1/2 -left-[41px] flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full bg-[#fff] ring-1 ring-[var(--lp-line-strong)]">
              <GitPullRequest size={11} className="text-[var(--lp-violet)]" />
            </span>
            <div className="min-w-[60%] flex-1 font-semibold sm:min-w-0">
              {RHYTHM.event.name}
            </div>
            <span className="lp-mono rounded-full bg-[#fff] px-3 py-1 text-[12px] text-[var(--lp-ink-2)] ring-1 ring-[var(--lp-line)]">
              {RHYTHM.event.when}
            </span>
          </li>
        </ol>
      </div>
    </section>
  );
}

/* ── Character ────────────────────────────────────────────────────────── */

export function BotsCharacterSection() {
  const moodIndex = useTicker(BOT_MOODS.length, 1600);
  const rankIndex = useTicker(CHARACTER.ranks.length, 2400);
  const mood = BOT_MOODS[moodIndex];
  const star = CREW_TEMPLATES.find((tpl) => tpl.id === "data-smith");
  const fill = (rankIndex + 1) / CHARACTER.ranks.length;
  const circumference = 2 * Math.PI * 120;
  return (
    <section className="overflow-hidden px-4 py-28 md:py-36">
      <div className="mx-auto grid max-w-6xl items-center gap-14 lg:grid-cols-2">
        <SectionHead
          eyebrow={CHARACTER.eyebrow}
          title={CHARACTER.title}
          body={CHARACTER.body}
        />
        <div className="relative mx-auto flex h-[300px] w-[300px] items-center justify-center">
          <svg
            aria-hidden
            viewBox="0 0 260 260"
            className="absolute inset-0 h-full w-full -rotate-90"
          >
            <circle
              cx="130"
              cy="130"
              r="120"
              fill="none"
              stroke="var(--lp-line-strong)"
              strokeWidth="6"
            />
            <motion.circle
              cx="130"
              cy="130"
              r="120"
              fill="none"
              stroke="url(#bots-xp)"
              strokeWidth="6"
              strokeLinecap="round"
              strokeDasharray={circumference}
              animate={{ strokeDashoffset: circumference * (1 - fill) }}
              transition={{ duration: 1, ease: EASE }}
            />
            <defs>
              <linearGradient id="bots-xp" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#10b981" />
                <stop offset="1" stopColor="#22d3ee" />
              </linearGradient>
            </defs>
          </svg>
          {star && (
            <BotAvatar
              look={star.look}
              mood={mood}
              speaking={mood === "happy" || mood === "working"}
              size={190}
              label={star.name}
            />
          )}
          <span className="absolute -bottom-2 rounded-full bg-[var(--lp-ink)] px-3 py-1 text-[13px] font-semibold text-[#fff]">
            {MOOD_WORDS[mood]}
          </span>
          <AnimatePresence mode="wait">
            <motion.span
              key={rankIndex}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className="absolute -top-3 rounded-full bg-[#ecfdf5] px-3 py-1 text-[13px] font-semibold text-[#047857] ring-1 ring-[#a7f3d0]"
            >
              {CHARACTER.ranks[rankIndex]}
            </motion.span>
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
}

/* ── Crew ─────────────────────────────────────────────────────────────── */

export function BotsCrewSection() {
  return (
    <section id="crew" className="bg-[#fff] px-4 py-28 md:py-36">
      <div className="mx-auto max-w-6xl">
        <SectionHead
          eyebrow={CREW.eyebrow}
          title={CREW.title}
          body={CREW.body}
        />
        <ul className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {CREW_TEMPLATES.map((tpl, i) => (
            <motion.li
              key={tpl.id}
              data-testid={`bots-crew-${tpl.id}`}
              initial={{ opacity: 0, y: 24 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: "-40px" }}
              transition={{ duration: 0.5, delay: (i % 4) * 0.06 }}
              className="group flex flex-col rounded-[24px] border border-[var(--lp-line)] p-5 transition-all hover:-translate-y-1 hover:shadow-[var(--lp-shadow-lg)]"
              style={{
                background: `linear-gradient(170deg, ${tpl.look.primary}1c 0%, ${tpl.look.secondary}12 40%, #ffffff 75%)`,
              }}
            >
              <div className="flex items-center gap-3">
                <BotAvatar
                  look={tpl.look}
                  mood="happy"
                  size={64}
                  label={tpl.name}
                />
                <div>
                  <div className="text-lg font-semibold tracking-[-0.02em]">
                    {tpl.name}
                  </div>
                  <div className="text-[13px] leading-snug text-[var(--lp-ink-2)]">
                    {tpl.tagline}
                  </div>
                </div>
              </div>
              <p className="mt-4 text-[14px] text-[var(--lp-ink)]">
                <span className="font-semibold">{CREW.owns}</span>
                {MIDDLE_DOT}
                {tpl.owns}
              </p>
              <div className="mt-3 flex flex-wrap gap-1">
                {tpl.modules.slice(0, 5).map((module) => (
                  <span
                    key={module}
                    className="rounded-full bg-[rgba(255,255,255,0.8)] px-2 py-0.5 text-[11.5px] text-[var(--lp-ink-2)] ring-1 ring-[var(--lp-line)]"
                  >
                    {MODULE_NAME[module]}
                  </span>
                ))}
              </div>
              <Link
                to={BOTS_APP_PATH}
                className="mt-5 inline-flex items-center gap-1.5 text-[14px] font-semibold text-[var(--lp-primary)]"
              >
                {`${CREW.use} ${tpl.name}`}
                <ArrowRight
                  size={14}
                  className="transition-transform group-hover:translate-x-1"
                />
              </Link>
            </motion.li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/* ── Guardrails ───────────────────────────────────────────────────────── */

const GUARD_ICONS: LucideIcon[] = [ShieldCheck, Wallet, Lock, Activity];

export function BotsGuardrailsSection() {
  return (
    <section className="px-4 py-28 md:py-36">
      <div className="mx-auto max-w-6xl">
        <SectionHead eyebrow={GUARDRAILS.eyebrow} title={GUARDRAILS.title} />
        <ul className="mt-12 grid gap-4 md:grid-cols-2">
          {GUARDRAILS.items.map((item, i) => {
            const Icon = GUARD_ICONS[i];
            return (
              <li
                key={item.title}
                className="flex gap-4 rounded-2xl border border-[var(--lp-line)] bg-[#fff] p-6"
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--lp-bg)] text-[var(--lp-primary)]">
                  <Icon size={18} />
                </span>
                <div>
                  <div className="font-semibold">{item.title}</div>
                  <p className="mt-1 text-[15px] leading-relaxed text-[var(--lp-ink-2)]">
                    {item.body}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

/* ── Closing band ─────────────────────────────────────────────────────── */

export function BotsCtaSection() {
  return (
    <section className="px-3 pb-24 md:px-4">
      <div className="relative overflow-hidden rounded-[36px] border border-[var(--lp-line)] bg-[#fff] px-6 py-24 text-center text-[var(--lp-ink)] shadow-[var(--lp-shadow-lg)] md:py-28">
        <div aria-hidden className="pointer-events-none absolute inset-0">
          <div
            className="lp-blob"
            style={{
              width: 520,
              height: 520,
              top: -240,
              left: "20%",
              background: "#c7d2fe",
              opacity: 0.55,
            }}
          />
          <div
            className="lp-blob"
            style={{
              width: 460,
              height: 460,
              bottom: -240,
              right: "15%",
              background: "#bae6fd",
              opacity: 0.6,
              animationDelay: "-8s",
            }}
          />
        </div>
        <div className="relative mx-auto max-w-3xl">
          <div className="flex justify-center -space-x-3 max-sm:[&_svg]:h-auto max-sm:[&_svg]:max-w-full">
            {CREW_TEMPLATES.map((tpl) => (
              <span key={tpl.id} className="min-w-0 rounded-full">
                <BotAvatar look={tpl.look} mood="happy" size={56} still />
              </span>
            ))}
          </div>
          <h2 className="mt-8 text-[clamp(2.2rem,5.5vw,4.5rem)] leading-[1.02] font-semibold tracking-[-0.04em]">
            {BOTS_CTA.title}
          </h2>
          <p className="mx-auto mt-5 max-w-xl text-lg text-[var(--lp-ink-2)]">
            {BOTS_CTA.subtitle}
          </p>
          <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
            <Link
              to={BOTS_APP_PATH}
              className="lp-btn bg-[var(--lp-ink)] px-8 py-4 text-[16px] text-[#fff] hover:bg-[var(--lp-primary-deep)]"
            >
              {BOTS_CTA.cta}
              <ArrowRight size={16} />
            </Link>
            <Link
              to="/"
              className="lp-btn border border-[var(--lp-line-strong)] bg-[#fff] px-8 py-4 text-[16px] text-[var(--lp-ink)] hover:border-[var(--lp-ink-3)]"
            >
              {BOTS_CTA.secondary}
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
