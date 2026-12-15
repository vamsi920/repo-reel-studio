// "Introducing Neo Bots": a light, calm 75-second launch film.
// Shape: logo, "Introducing", a headline with bots inline, then short
// chapters ("Bots that ... for you"), each followed by the bot doing that
// job in a real-looking piece of product UI, and a celebration at the end.
import React from "react";
import { AbsoluteFill, Audio, Sequence, interpolate, staticFile, useCurrentFrame } from "remotion";
import { BotAvatar } from "../bots/bot-avatar";
import { BOT_PALETTES, BOT_SPECIES, type BotLook } from "../bots/model";
import {
  BLUE,
  Bubble,
  Card,
  Check,
  Chip,
  Confetti,
  CREW,
  Cursor,
  INK,
  MUTED,
  Mascot,
  NeoIcon,
  SHADOW,
  Shot,
  Typed,
  Words,
  bot,
  clamp,
  useIn,
  type Line,
} from "./ui";

// ---------------------------------------------------------------- opening

function Logo() {
  const frame = useCurrentFrame();
  const out = interpolate(frame, [52, 66], [1, 0], clamp);
  return (
    <Shot dur={70} zoom={[1, 1.02]} fadeIn={0}>
      <AbsoluteFill style={{ display: "grid", placeItems: "center", opacity: out, transform: `scale(${0.9 + out * 0.1})` }}>
        <NeoIcon size={230} at={4} />
      </AbsoluteFill>
    </Shot>
  );
}

function Introducing() {
  return (
    <Shot dur={70}>
      <Words lines={[{ tokens: ["Introducing"], color: "#a3a8b0", weight: 600, size: 120 }]} at={2} />
    </Shot>
  );
}

function Headline() {
  const lines: Line[] = [
    { tokens: ["Neo", "Bots", { bot: "Atlas" }, "are"] },
    { tokens: ["your", { bot: "Forge" }, "always-on"] },
    { tokens: ["AI", { bot: "Sentinel" }, "teammates"] },
  ];
  return (
    <Shot dur={175} zoom={[1, 1.04]}>
      <Words lines={lines} at={4} stagger={6} size={140} />
    </Shot>
  );
}

function MeetAtlas() {
  return (
    <Shot dur={100} zoom={[1.02, 1.08]}>
      <Mascot look={bot("Atlas").look} name="Atlas" status="Your chief of staff" done at={2} size={340} y={-40} />
    </Shot>
  );
}

// ------------------------------------------------------------- the ask

function Chat() {
  return (
    <Shot dur={110} zoom={[1, 1.03]}>
      <Mascot look={bot("Atlas").look} name="Atlas" at={0} size={150} y={-330} />
      <div style={{ position: "absolute", left: 420, right: 420, top: 400, display: "flex", flexDirection: "column", gap: 26 }}>
        <Bubble me at={8}>Release week is a lot.</Bubble>
        <Bubble at={34}>I can run it. What should I take off your plate?</Bubble>
      </div>
    </Shot>
  );
}

function Ask() {
  const frame = useCurrentFrame();
  const sent = frame > 70;
  const press = frame > 66 && frame < 72;
  return (
    <Shot dur={95} zoom={[1.06, 1.1]}>
      <Card at={0} style={{ left: 360, top: 470, width: 1200, height: 130, borderRadius: 999, display: "flex", alignItems: "center", padding: "0 26px 0 44px", gap: 26 }}>
        <span style={{ fontSize: 54, color: MUTED, fontWeight: 400 }}>+</span>
        <span style={{ flex: 1, fontSize: 40, fontWeight: 600 }}>
          <Typed text="Get checkout ready for Friday's release" at={8} cps={30} caret={!sent} />
        </span>
        <span style={{ width: 84, height: 84, borderRadius: 99, background: sent ? BLUE : "#dbe6ff", display: "grid", placeItems: "center", transform: `scale(${press ? 0.88 : 1})` }}>
          <svg width={40} height={40} viewBox="0 0 24 24">
            <path d="M12 19V5M5 12l7-7 7 7" stroke={sent ? "#fff" : BLUE} strokeWidth={2.6} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      </Card>
    </Shot>
  );
}

// ------------------------------------------------------------ the plan

const PLAN = [
  { who: "Sentinel", task: "Write and run the checkout tests", run: 40, done: 120 },
  { who: "Pixel", task: "Seed realistic test data", run: 55, done: 105 },
  { who: "Comet", task: "Draft the release notes", run: 70, done: 140 },
  { who: "Kraken", task: "Watch the pipeline", run: 85, done: 150 },
];

function Plan() {
  const frame = useCurrentFrame();
  const allDone = frame > 150;
  return (
    <Shot dur={185} zoom={[1, 1.05]} pan={[0, -40]}>
      <Mascot look={bot("Atlas").look} name="Atlas" status={allDone ? "Team is on it" : "Starting a team"} done={allDone} at={0} size={230} x={-560} y={-20} mood={allDone ? "happy" : "working"} />
      <Card at={6} style={{ left: 720, top: 200, width: 960, padding: "44px 48px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <div style={{ fontSize: 26, fontWeight: 700, color: MUTED, letterSpacing: "0.06em" }}>RELEASE PLAN</div>
            <div style={{ fontSize: 46, fontWeight: 800, marginTop: 4 }}>Checkout v2 · Friday</div>
          </div>
          <Chip tone={allDone ? "green" : "blue"}>{allDone ? "On track" : "Planning"}</Chip>
        </div>
        <div style={{ marginTop: 30, display: "flex", flexDirection: "column", gap: 14 }}>
          {PLAN.map((row, i) => {
            const show = interpolate(frame, [20 + i * 8, 34 + i * 8], [0, 1], clamp);
            const state = frame >= row.done ? "done" : frame >= row.run ? "run" : "queued";
            return (
              <div key={row.who} style={{ display: "flex", alignItems: "center", gap: 22, padding: "16px 22px", borderRadius: 24, background: "#f7f8fa", opacity: show, transform: `translateY(${(1 - show) * 20}px)` }}>
                <BotAvatar look={bot(row.who).look} mood={state === "done" ? "celebrating" : state === "run" ? "working" : "idle"} size={64} still />
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 32, fontWeight: 700 }}>{row.task}</div>
                  <div style={{ fontSize: 24, color: MUTED, fontWeight: 600 }}>{row.who}</div>
                </div>
                {state === "done" ? <Chip tone="green">Done</Chip> : state === "run" ? <Chip tone="amber">Working</Chip> : <Chip>Queued</Chip>}
              </div>
            );
          })}
        </div>
      </Card>
    </Shot>
  );
}

// ------------------------------------------------------------ chapters

function Chapter({ who, middle, last, dur = 110 }: { who: string; middle: string; last: string; dur?: number }) {
  return (
    <Shot dur={dur} zoom={[1, 1.04]}>
      <Words
        lines={[
          { tokens: ["Bots that"], size: 150 },
          { tokens: [{ bot: who }, middle], size: 72, weight: 600 },
          { tokens: [last], size: 150 },
        ]}
        at={2}
        stagger={7}
      />
    </Shot>
  );
}

// --------------------------------------------------------------- tests

const TESTS = ["adds an item to the cart", "applies a promo code", "validates the card form", "saves the shipping address", "handles a declined card", "completes 3-D Secure", "sends the confirmation email", "supports guest checkout"];
const FLAKY = [2, 4];
const FIXED_AT = 118;

function Tests() {
  const frame = useCurrentFrame();
  const shown = Math.min(TESTS.length, Math.max(0, Math.floor((frame - 18) / 9)));
  const fixed = frame >= FIXED_AT;
  const failed = fixed ? 0 : FLAKY.filter((i) => i < shown).length;
  const passed = shown - failed;
  return (
    <Shot dur={165} zoom={[1, 1.06]} pan={[0, 30]} tint="left">
      <Mascot look={bot("Sentinel").look} name="Sentinel" status={fixed ? "All tests passing" : failed ? "Fixing the card form" : "Running tests"} done={fixed} at={0} size={230} x={-560} y={-20} mood={fixed ? "celebrating" : failed ? "thinking" : "working"} />
      <Card at={4} style={{ left: 720, top: 150, width: 960, padding: "40px 48px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ fontSize: 44, fontWeight: 800 }}>checkout.e2e</div>
          <div style={{ display: "flex", gap: 12 }}>
            <Chip tone="green">{passed} passed</Chip>
            {failed > 0 && <Chip tone="red">{failed} failed</Chip>}
          </div>
        </div>
        <div style={{ height: 10, borderRadius: 99, background: "#eef0f3", marginTop: 22, overflow: "hidden" }}>
          <div style={{ width: `${(shown / TESTS.length) * 100}%`, height: "100%", background: failed ? "#f59e0b" : "#22c55e" }} />
        </div>
        <div style={{ marginTop: 22 }}>
          {TESTS.slice(0, shown).map((t, i) => {
            const bad = FLAKY.includes(i) && !fixed;
            return (
              <div key={t} style={{ display: "flex", alignItems: "center", gap: 18, padding: "11px 0", fontSize: 31, fontWeight: 600, color: bad ? "#b91c1c" : INK }}>
                {bad ? (
                  <svg width={30} height={30} viewBox="0 0 24 24"><circle cx="12" cy="12" r="11" fill="#ef4444" /><path d="M8 8l8 8M16 8l-8 8" stroke="#fff" strokeWidth={2.6} strokeLinecap="round" /></svg>
                ) : (
                  <Check size={30} />
                )}
                {t}
              </div>
            );
          })}
        </div>
      </Card>
    </Shot>
  );
}

// ------------------------------------------------------------ approval

function Approve() {
  const frame = useCurrentFrame();
  const click = 108;
  const approved = frame >= click + 2;
  const cx = interpolate(frame, [40, click - 8], [1560, 1238], { ...clamp, easing: (t) => 1 - (1 - t) ** 3 });
  const cy = interpolate(frame, [40, click - 8], [1000, 838], { ...clamp, easing: (t) => 1 - (1 - t) ** 3 });
  const pressed = frame >= click - 2 && frame < click + 4;
  const items = [
    { t: "Checkout v2", s: "All 8 tests passing", who: "Sentinel" },
    { t: "Test data", s: "400 rows, every rule checked", who: "Pixel" },
    { t: "Release notes", s: "Ready to publish", who: "Comet" },
  ];
  return (
    <Shot dur={190} zoom={[1, 1.07]} pan={[0, -20]}>
      <Card at={4} style={{ left: 460, top: 280, width: 1000, padding: "120px 52px 44px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 18, fontSize: 44, fontWeight: 800 }}>
          <svg width={46} height={46} viewBox="0 0 24 24"><path d="M5 19c4-1 7-4 9-8l3-6-6 3c-4 2-7 5-8 9" stroke={INK} strokeWidth={2} fill="none" strokeLinejoin="round" /><circle cx="14.5" cy="9.5" r="1.6" fill={INK} /></svg>
          Comet wants to ship to production
        </div>
        <div style={{ fontSize: 28, color: MUTED, fontWeight: 600, marginTop: 8 }}>Check what's going out before you approve.</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 16, marginTop: 28 }}>
          {items.map((it) => (
            <div key={it.t} style={{ borderRadius: 24, background: "#f7f8fa", padding: "20px 22px", display: "flex", gap: 14, alignItems: "center" }}>
              <BotAvatar look={bot(it.who).look} mood="happy" size={56} still />
              <div>
                <div style={{ fontSize: 28, fontWeight: 700 }}>{it.t}</div>
                <div style={{ fontSize: 22, color: MUTED, fontWeight: 600 }}>{it.s}</div>
              </div>
            </div>
          ))}
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 30, fontSize: 32, fontWeight: 700 }}>
          <span>Release</span>
          <span>v2.4.0</span>
        </div>
        <div style={{ display: "flex", gap: 18, marginTop: 26 }}>
          <span style={{ flex: 1, textAlign: "center", padding: "22px 0", borderRadius: 999, background: "#eef0f3", fontSize: 32, fontWeight: 700 }}>Not now</span>
          <span style={{ flex: 1, textAlign: "center", padding: "22px 0", borderRadius: 999, background: approved ? "#16a34a" : BLUE, color: "#fff", fontSize: 32, fontWeight: 700, transform: `scale(${pressed ? 0.95 : 1})` }}>
            {approved ? "Approved ✓" : "Approve"}
          </span>
        </div>
      </Card>
      <Mascot look={bot("Comet").look} name="Comet" status={approved ? "Shipping v2.4.0" : "Waiting for you"} done={approved} at={0} size={170} y={-300} mood={approved ? "celebrating" : "alert"} />
      {frame > 36 && <Cursor x={cx} y={cy} pressed={pressed} />}
    </Shot>
  );
}

function Shipped() {
  const frame = useCurrentFrame();
  const crew = ["Sentinel", "Pixel", "Atlas", "Comet", "Kraken"];
  return (
    <Shot dur={100} zoom={[1.02, 1.08]}>
      <Confetti at={0} />
      <AbsoluteFill style={{ display: "flex", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 40 }}>
        {crew.map((n, i) => {
          const hop = Math.abs(Math.sin((frame + i * 6) / 6)) * 50;
          const p = interpolate(frame, [i * 4, i * 4 + 12], [0, 1], clamp);
          return (
            <div key={n} style={{ transform: `translateY(${-hop}px) scale(${p})`, filter: "drop-shadow(0 20px 22px rgba(17,24,39,0.15))" }}>
              <BotAvatar look={bot(n).look} mood="celebrating" size={i === 2 ? 290 : 220} still />
            </div>
          );
        })}
      </AbsoluteFill>
    </Shot>
  );
}

// --------------------------------------------------------------- night

function Night() {
  const frame = useCurrentFrame();
  const fixed = frame > 120;
  return (
    <Shot dur={190} zoom={[1, 1.04]}>
      <Mascot look={bot("Kraken").look} name="Kraken" status={fixed ? "Production is healthy" : "Watching production"} done={fixed} at={0} size={150} y={-340} mood={fixed ? "happy" : "alert"} />
      <div style={{ position: "absolute", left: 380, right: 380, top: 330, display: "flex", flexDirection: "column", gap: 24 }}>
        <Bubble at={10} width={900}>
          <span style={{ color: "#b45309" }}>⚠</span> 2:14 AM. The payments deploy failed its health check.
        </Bubble>
        <Bubble at={44} width={900}>I rolled it back and opened a fix. Merge it once the tests pass?</Bubble>
        <Bubble me at={90}>Yes, merge it.</Bubble>
      </div>
      {fixed && (
        <div style={{ position: "absolute", left: 0, right: 0, top: 880, display: "flex", justifyContent: "center" }}>
          <FixedPill at={120} />
        </div>
      )}
    </Shot>
  );
}

function FixedPill({ at }: { at: number }) {
  const p = useIn(at, 14, 150);
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 14, padding: "16px 32px", borderRadius: 999, background: "#fff", boxShadow: SHADOW, fontSize: 34, fontWeight: 700, transform: `scale(${p})` }}>
      <Check size={34} /> Fixed by 2:31 AM. You slept through it.
    </div>
  );
}

// ------------------------------------------------------------- builder

const NOVA: BotLook = { species: "fox", primary: "#7c5cff", secondary: "#22d3ee", eyes: "star", accessory: "headphones", aura: "sparkles" };
const SPIN: BotLook[] = BOT_SPECIES.map((species, i) => ({
  species,
  primary: BOT_PALETTES[(i * 3) % BOT_PALETTES.length].primary,
  secondary: BOT_PALETTES[(i * 3) % BOT_PALETTES.length].secondary,
  eyes: "round",
  accessory: "none",
  aura: "none",
}));

function Builder() {
  const frame = useCurrentFrame();
  const settle = 120;
  const step = Math.floor(frame / 12);
  const look = frame < settle ? SPIN[step % SPIN.length] : NOVA;
  const pop = frame < settle ? 1 + 0.06 * Math.exp(-(frame % 12) / 3) : 1 + 0.08 * Math.exp(-(frame - settle) / 5);
  const tags = [
    { t: "Body · Fox", x: -560, y: -220, at: 20 },
    { t: "Eyes · Star", x: 560, y: -220, at: 40 },
    { t: "Headphones", x: -600, y: 120, at: 60 },
    { t: "Sparkles", x: 600, y: 120, at: 80 },
    { t: "Playful, concise", x: -380, y: 330, at: 100 },
    { t: "Owns: release checks", x: 420, y: 330, at: 110 },
  ];
  return (
    <Shot dur={200} zoom={[1, 1.05]}>
      <div style={{ position: "absolute", left: 960, top: 470, transform: `translate(-50%,-50%) scale(${pop})`, filter: "drop-shadow(0 26px 30px rgba(17,24,39,0.16))" }}>
        <BotAvatar look={look} mood={frame > settle ? "celebrating" : "happy"} size={440} still />
      </div>
      {tags.map((tag) => (
        <Tag key={tag.t} {...tag} />
      ))}
      <div style={{ position: "absolute", left: 0, right: 0, top: 730, display: "flex", justifyContent: "center" }}>
        <NamePill at={settle} />
      </div>
    </Shot>
  );
}

function Tag({ t, x, y, at }: { t: string; x: number; y: number; at: number }) {
  const frame = useCurrentFrame();
  const p = useIn(at, 14, 160);
  const float = Math.sin((frame + at) / 14) * 8;
  return (
    <div style={{ position: "absolute", left: 960 + x, top: 470 + y + float, transform: `translate(-50%,-50%) scale(${p})`, padding: "16px 30px", borderRadius: 999, background: "#fff", boxShadow: SHADOW, fontSize: 32, fontWeight: 700, display: "flex", alignItems: "center", gap: 12 }}>
      <Check size={28} color={BLUE} /> {t}
    </div>
  );
}

function NamePill({ at }: { at: number }) {
  const p = useIn(at, 200, 140);
  return (
    <div style={{ background: "#fff", borderRadius: 999, padding: "14px 44px 16px", boxShadow: SHADOW, textAlign: "center", opacity: p, transform: `translateY(${(1 - p) * 20}px)` }}>
      <div style={{ fontSize: 52, fontWeight: 800 }}>
        <Typed text="Nova" at={at + 6} cps={8} caret={false} />
      </div>
      <div style={{ fontSize: 28, color: MUTED, fontWeight: 600 }}>Your release buddy</div>
    </div>
  );
}

// ------------------------------------------------------------- modules

const MODULES = [
  { t: "Test", x: -640, y: -300 },
  { t: "Knowledge", x: 30, y: -350 },
  { t: "Synth data", x: 640, y: -280 },
  { t: "Automations", x: -760, y: -20 },
  { t: "AgentOps", x: 760, y: 10 },
  { t: "Modernize", x: -600, y: 280 },
  { t: "RAG", x: 40, y: 340 },
  { t: "Brain", x: 620, y: 300 },
];

function Modules() {
  const frame = useCurrentFrame();
  return (
    <Shot dur={130} zoom={[1, 1.06]}>
      {[[-330, -160, 70], [360, -190, 90], [-300, 170, 60], [330, 180, 80], [-900, -330, 50], [900, -330, 60], [-880, 330, 70], [880, 330, 50]].map(([x, y, s], i) => {
        const p = interpolate(frame, [10 + i * 5, 24 + i * 5], [0, 1], clamp);
        return (
          <div key={i} style={{ position: "absolute", left: 960 + x, top: 540 + y, transform: `translate(-50%,-50%) scale(${p})`, width: s, height: s, borderRadius: 99, border: `${s * 0.09}px solid ${BLUE}`, display: "grid", placeItems: "center", background: "#fff" }}>
            <svg width={s * 0.55} height={s * 0.55} viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" stroke={BLUE} strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </div>
        );
      })}
      {MODULES.map((m, i) => {
        const p = interpolate(frame, [20 + i * 6, 36 + i * 6], [0, 1], { ...clamp, easing: (t) => 1 - (1 - t) ** 3 });
        return (
          <div key={m.t} style={{ position: "absolute", left: 960 + m.x * p, top: 540 + m.y * p, transform: "translate(-50%,-50%)", opacity: p, padding: "16px 30px", borderRadius: 999, background: "#fff", boxShadow: SHADOW, fontSize: 34, fontWeight: 700, display: "flex", alignItems: "center", gap: 12 }}>
            <Check size={30} color={BLUE} /> {m.t}
          </div>
        );
      })}
      <div style={{ position: "absolute", left: 960, top: 540, transform: "translate(-50%,-50%)", padding: "22px 44px", borderRadius: 999, background: "#fff", boxShadow: SHADOW, fontSize: 46, fontWeight: 800, display: "flex", alignItems: "center", gap: 16 }}>
        <Check size={42} color={BLUE} /> Every Neo module, one chat
      </div>
    </Shot>
  );
}

// ---------------------------------------------------------------- close

function GetItDone() {
  return (
    <Shot dur={110} zoom={[1, 1.05]}>
      <Confetti at={0} count={160} />
      <Words lines={[{ tokens: ["Your", "bots"] }, { tokens: ["get", "it", "done"] }]} at={4} stagger={5} size={160} jiggle />
    </Shot>
  );
}

function Loop() {
  return (
    <Shot dur={110} zoom={[1, 1.03]}>
      <Words
        lines={[
          { tokens: ["Bots that"], size: 150 },
          { tokens: ["keep you in the loop"], size: 72, weight: 600 },
        ]}
        at={2}
        stagger={8}
      />
      <div style={{ position: "absolute", left: 0, right: 0, top: 770, display: "flex", justifyContent: "center" }}>
        <NeoIcon size={130} at={30} />
      </div>
    </Shot>
  );
}

function EndCard() {
  const frame = useCurrentFrame();
  const url = useIn(40, 14, 150);
  return (
    <Shot dur={160} zoom={[1, 1.03]} fadeOut={0}>
      <div style={{ position: "absolute", left: 0, right: 0, top: 190, display: "flex", justifyContent: "center", gap: 30 }}>
        {CREW.map((c, i) => {
          const p = interpolate(frame, [i * 3, i * 3 + 14], [0, 1], { ...clamp, easing: (t) => 1 - (1 - t) ** 3 });
          const bob = Math.sin((frame + i * 9) / 12) * 8;
          return (
            <div key={c.id} style={{ transform: `translateY(${(1 - p) * 60 + bob}px) scale(${p})` }}>
              <BotAvatar look={c.look} mood="happy" size={130} still />
            </div>
          );
        })}
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: 430, display: "flex", justifyContent: "center", alignItems: "center", gap: 40 }}>
        <NeoIcon size={170} at={10} />
        <Wordmark at={14} />
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: 690, textAlign: "center", fontSize: 44, fontWeight: 600, color: MUTED, opacity: interpolate(frame, [28, 44], [0, 1], clamp) }}>
        Build a teammate. Give it a goal.
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: 790, display: "flex", justifyContent: "center" }}>
        <div style={{ background: INK, color: "#fff", borderRadius: 999, padding: "22px 54px", fontSize: 42, fontWeight: 700, transform: `scale(${url})` }}>neo.neodevx.com/bots</div>
      </div>
    </Shot>
  );
}

function Wordmark({ at }: { at: number }) {
  const p = useIn(at, 200, 120);
  return (
    <div style={{ fontSize: 190, fontWeight: 800, letterSpacing: "-0.045em", lineHeight: 1, opacity: p, transform: `translateX(${(1 - p) * -40}px)`, filter: `blur(${(1 - p) * 10}px)` }}>
      Neo Bots
    </div>
  );
}

// ------------------------------------------------------------ timeline

const SCENES: Array<[React.FC, number]> = [
  [Logo, 70],
  [Introducing, 70],
  [Headline, 175],
  [MeetAtlas, 100],
  [Chat, 110],
  [Ask, 95],
  [Plan, 185],
  [() => <Chapter who="Sentinel" middle="test your code" last="for you" />, 105],
  [Tests, 165],
  [Approve, 190],
  [Shipped, 100],
  [() => <Chapter who="Kraken" middle="watch production" last="while you sleep" />, 110],
  [Night, 190],
  [() => <Chapter who="Pixel" middle="you design" last="yourself" />, 105],
  [Builder, 200],
  [Modules, 130],
  [GetItDone, 110],
  [Loop, 110],
  [EndCard, 160],
];
const OVERLAP = 8;
export const LAUNCH_FRAMES = SCENES.reduce((s, [, d]) => s + d - OVERLAP, OVERLAP);

export function Launch() {
  let at = 0;
  return (
    <AbsoluteFill style={{ background: "#fff" }}>
      <Audio src={staticFile("launch.wav")} />
      {SCENES.map(([Scene, dur], i) => {
        const from = at;
        at += dur - OVERLAP;
        return (
          <Sequence key={i} from={from} durationInFrames={dur}>
            <Scene />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
}
