import React from "react";
import type { BotLook, BotMood } from "./model";
const cn = (...c: Array<string | false | undefined>) => c.filter(Boolean).join(" ");
import "./bots.css";

/**
 * The bot's face: a small SVG rig drawn from its look (species, colours,
 * eyes, accessory, aura) and animated by its mood. Everything is vector and
 * CSS-driven, so a gallery of bots costs nothing and it renders the same in
 * the desktop shell. Motion stops under `prefers-reduced-motion`.
 */

const INK = "#0f172a";
const GOLD = "#fbbf24";
const LEFT_EYE_X = 46;
const RIGHT_EYE_X = 74;
const EYE_Y = 62;

const HAPPY_MOODS: ReadonlySet<BotMood> = new Set(["happy", "celebrating"]);

function Body({ look, fill }: { look: BotLook; fill: string }) {
  switch (look.species) {
    case "robot":
      return (
        <g>
          <rect
            x="16"
            y="54"
            width="10"
            height="18"
            rx="4"
            fill={look.secondary}
          />
          <rect
            x="94"
            y="54"
            width="10"
            height="18"
            rx="4"
            fill={look.secondary}
          />
          <rect x="24" y="30" width="72" height="64" rx="18" fill={fill} />
          <rect
            x="34"
            y="44"
            width="52"
            height="38"
            rx="12"
            fill="#ffffff"
            opacity="0.16"
          />
        </g>
      );
    case "cat":
      return (
        <g>
          <path d="M27 50 L32 16 L54 36 Z" fill={fill} />
          <path d="M93 50 L88 16 L66 36 Z" fill={fill} />
          <path
            d="M33 40 L35 25 L46 35 Z"
            fill={look.secondary}
            opacity="0.8"
          />
          <path
            d="M87 40 L85 25 L74 35 Z"
            fill={look.secondary}
            opacity="0.8"
          />
          <ellipse cx="60" cy="68" rx="37" ry="32" fill={fill} />
          <g
            stroke={INK}
            strokeWidth="1.4"
            strokeLinecap="round"
            opacity="0.35"
          >
            <path d="M22 72 L36 74" />
            <path d="M22 80 L36 78" />
            <path d="M98 72 L84 74" />
            <path d="M98 80 L84 78" />
          </g>
        </g>
      );
    case "fox":
      return (
        <g>
          <path d="M24 54 L28 10 L54 36 Z" fill={fill} />
          <path d="M96 54 L92 10 L66 36 Z" fill={fill} />
          <path d="M31 42 L33 22 L45 35 Z" fill={INK} opacity="0.3" />
          <path d="M89 42 L87 22 L75 35 Z" fill={INK} opacity="0.3" />
          <path
            d="M22 58 Q60 18 98 58 Q94 92 60 104 Q26 92 22 58 Z"
            fill={fill}
          />
          <path
            d="M36 76 Q60 62 84 76 Q78 96 60 104 Q42 96 36 76 Z"
            fill="#ffffff"
            opacity="0.85"
          />
        </g>
      );
    case "owl":
      return (
        <g>
          <path d="M30 40 L28 18 L48 30 Z" fill={fill} />
          <path d="M90 40 L92 18 L72 30 Z" fill={fill} />
          <circle cx="60" cy="66" r="37" fill={fill} />
          <circle
            cx={LEFT_EYE_X}
            cy={EYE_Y}
            r="14"
            fill="#ffffff"
            opacity="0.92"
          />
          <circle
            cx={RIGHT_EYE_X}
            cy={EYE_Y}
            r="14"
            fill="#ffffff"
            opacity="0.92"
          />
          <path d="M55 72 L65 72 L60 80 Z" fill={GOLD} />
        </g>
      );
    case "ghost":
      return (
        <path
          d="M26 102 V62 a34 34 0 0 1 68 0 V102 l-11.3 -9 -11.4 9 -11.3 -9 -11.3 9 -11.4 -9 Z"
          fill={fill}
        />
      );
    case "alien":
      return (
        <g>
          <g stroke={look.secondary} strokeWidth="3" strokeLinecap="round">
            <path d="M44 30 L36 14" />
            <path d="M76 30 L84 14" />
          </g>
          <circle cx="36" cy="13" r="4" fill={look.secondary} />
          <circle cx="84" cy="13" r="4" fill={look.secondary} />
          <path
            d="M60 22 C94 22 100 58 86 82 C78 96 68 106 60 106 C52 106 42 96 34 82 C20 58 26 22 60 22 Z"
            fill={fill}
          />
        </g>
      );
    case "octo":
      return (
        <path
          d="M24 66 a36 36 0 0 1 72 0 v20 q0 12 -9 12 t-9 -9 q0 9 -9 9 t-9 -9 q0 9 -9 9 t-9 -9 q0 9 -9 9 t-9 -12 Z"
          fill={fill}
        />
      );
    case "orb":
    default:
      return (
        <g>
          <circle cx="60" cy="64" r="37" fill={fill} />
          <ellipse
            cx="46"
            cy="44"
            rx="14"
            ry="8"
            fill="#ffffff"
            opacity="0.22"
          />
        </g>
      );
  }
}

function eyeInk(look: BotLook): string {
  return look.eyes === "visor" ? look.secondary : INK;
}

function OneEye({
  x,
  look,
  mood,
  side,
}: {
  x: number;
  look: BotLook;
  mood: BotMood;
  side: "left" | "right";
}) {
  const ink = eyeInk(look);
  if (mood === "sleeping") {
    return (
      <path
        d={`M${x - 6} ${EYE_Y} q6 5 12 0`}
        stroke={ink}
        strokeWidth="2.6"
        strokeLinecap="round"
        fill="none"
      />
    );
  }
  if (HAPPY_MOODS.has(mood)) {
    return (
      <path
        d={`M${x - 6} ${EYE_Y + 2} q6 -9 12 0`}
        stroke={ink}
        strokeWidth="3"
        strokeLinecap="round"
        fill="none"
      />
    );
  }
  let scale = 1;
  if (mood === "alert") scale = 1.25;
  if (mood === "working") scale = 0.85;
  if (mood === "confused" && side === "right") scale = 0.7;
  const shift = mood === "thinking" ? { dx: 2, dy: -2.5 } : { dx: 0, dy: 0 };
  const cx = x + shift.dx;
  const cy = EYE_Y + shift.dy;
  switch (look.eyes) {
    case "sleepy":
      return (
        <g>
          <ellipse
            cx={cx}
            cy={cy + 1}
            rx={5 * scale}
            ry={4 * scale}
            fill={ink}
          />
          <rect
            x={cx - 7}
            y={cy - 7}
            width="14"
            height="6"
            fill="currentColor"
            opacity="0"
          />
          <path
            d={`M${cx - 7} ${cy - 2} h14`}
            stroke={ink}
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        </g>
      );
    case "star": {
      const r = 7 * scale;
      const q = r * 0.3;
      return (
        <path
          d={`M${cx} ${cy - r} L${cx + q} ${cy - q} L${cx + r} ${cy} L${cx + q} ${cy + q} L${cx} ${cy + r} L${cx - q} ${cy + q} L${cx - r} ${cy} L${cx - q} ${cy - q} Z`}
          fill={ink}
        />
      );
    }
    case "pixel": {
      const s = 9 * scale;
      return (
        <rect
          x={cx - s / 2}
          y={cy - s / 2}
          width={s}
          height={s}
          rx="1.5"
          fill={ink}
        />
      );
    }
    case "visor":
      return <circle cx={cx} cy={cy} r={3.6 * scale} fill={ink} />;
    case "round":
    default:
      return (
        <g>
          <ellipse cx={cx} cy={cy} rx={5 * scale} ry={6.5 * scale} fill={ink} />
          <circle cx={cx + 1.6} cy={cy - 2.2} r={1.6 * scale} fill="#ffffff" />
        </g>
      );
  }
}

function Eyes({ look, mood }: { look: BotLook; mood: BotMood }) {
  return (
    <g>
      {look.eyes === "visor" ? (
        <rect
          x="32"
          y="52"
          width="56"
          height="20"
          rx="10"
          fill={INK}
          opacity="0.92"
        />
      ) : null}
      <g className="nb-eyes">
        <OneEye x={LEFT_EYE_X} look={look} mood={mood} side="left" />
        <OneEye x={RIGHT_EYE_X} look={look} mood={mood} side="right" />
      </g>
    </g>
  );
}

function Mouth({ mood, speaking }: { mood: BotMood; speaking: boolean }) {
  if (speaking) {
    return (
      <ellipse className="nb-talk" cx="60" cy="82" rx="6" ry="4" fill={INK} />
    );
  }
  const stroke = {
    stroke: INK,
    strokeWidth: 2.6,
    strokeLinecap: "round" as const,
    fill: "none",
  };
  switch (mood) {
    case "happy":
    case "celebrating":
      return <path d="M51 78 q9 11 18 0 Z" fill={INK} />;
    case "thinking":
      return <path d="M56 83 h7" {...stroke} />;
    case "working":
      return <path d="M54 82 h12" {...stroke} />;
    case "alert":
      return <ellipse cx="60" cy="83" rx="3.4" ry="4.4" fill={INK} />;
    case "confused":
      return <path d="M52 83 q4 -5 8 0 t8 0" {...stroke} />;
    case "sleeping":
      return <ellipse cx="60" cy="83" rx="2.6" ry="2.2" fill={INK} />;
    case "idle":
    default:
      return <path d="M53 80 q7 6 14 0" {...stroke} />;
  }
}

function Accessory({ look }: { look: BotLook }) {
  switch (look.accessory) {
    case "antenna":
      return (
        <g>
          <path
            d="M60 30 V14"
            stroke={INK}
            strokeWidth="3"
            strokeLinecap="round"
            opacity="0.55"
          />
          <circle
            className="nb-pulse"
            cx="60"
            cy="11"
            r="5"
            fill={look.secondary}
          />
        </g>
      );
    case "headphones":
      return (
        <g>
          <path
            d="M24 64 a36 36 0 0 1 72 0"
            stroke={INK}
            strokeWidth="5"
            strokeLinecap="round"
            fill="none"
            opacity="0.85"
          />
          <rect x="15" y="56" width="13" height="22" rx="6" fill={INK} />
          <rect x="92" y="56" width="13" height="22" rx="6" fill={INK} />
        </g>
      );
    case "crown":
      return (
        <path
          d="M42 32 L44 14 L53 25 L60 10 L67 25 L76 14 L78 32 Z"
          fill={GOLD}
          stroke="#b45309"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
      );
    case "glasses":
      return (
        <g stroke={INK} strokeWidth="2.4" fill="none">
          <circle cx={LEFT_EYE_X} cy={EYE_Y} r="11" />
          <circle cx={RIGHT_EYE_X} cy={EYE_Y} r="11" />
          <path d="M57 62 h6" />
        </g>
      );
    case "halo":
      return (
        <ellipse
          className="nb-pulse"
          cx="60"
          cy="14"
          rx="19"
          ry="5.5"
          stroke={GOLD}
          strokeWidth="3.4"
          fill="none"
        />
      );
    case "cap":
      return (
        <g>
          <path d="M30 40 a30 22 0 0 1 60 0 Z" fill={look.secondary} />
          <path d="M84 38 h20 q2 0 0 4 l-20 -1 Z" fill={INK} opacity="0.8" />
        </g>
      );
    case "bow":
      return (
        <g>
          <path d="M80 28 L64 20 L66 38 Z" fill={look.secondary} />
          <path d="M80 28 L96 20 L94 38 Z" fill={look.secondary} />
          <circle cx="80" cy="28" r="4" fill={INK} opacity="0.7" />
        </g>
      );
    case "none":
    default:
      return null;
  }
}

function Aura({ look, glowId }: { look: BotLook; glowId: string }) {
  switch (look.aura) {
    case "glow":
      return (
        <circle
          className="nb-glow"
          cx="60"
          cy="64"
          r="56"
          fill={`url(#${glowId})`}
        />
      );
    case "rings":
      return (
        <g
          className="nb-rings"
          fill="none"
          stroke={look.secondary}
          strokeWidth="1.6"
        >
          <ellipse cx="60" cy="64" rx="56" ry="20" opacity="0.55" />
          <ellipse
            cx="60"
            cy="64"
            rx="52"
            ry="14"
            opacity="0.3"
            transform="rotate(60 60 64)"
          />
        </g>
      );
    case "sparkles":
      return (
        <g fill={look.secondary}>
          <path
            className="nb-twinkle"
            d="M14 26 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2 Z"
          />
          <path
            className="nb-twinkle nb-twinkle-2"
            d="M104 34 l1.6 4 4 1.6 -4 1.6 -1.6 4 -1.6 -4 -4 -1.6 4 -1.6 Z"
          />
          <path
            className="nb-twinkle nb-twinkle-3"
            d="M100 96 l1.4 3.4 3.4 1.4 -3.4 1.4 -1.4 3.4 -1.4 -3.4 -3.4 -1.4 3.4 -1.4 Z"
          />
        </g>
      );
    case "none":
    default:
      return null;
  }
}

export interface BotAvatarProps {
  look: BotLook;
  mood?: BotMood;
  /** Animates the mouth; used while the bot's voice or reply is running. */
  speaking?: boolean;
  /** Pixel size of the square. */
  size?: number;
  /** Accessible name; the avatar is decorative when omitted. */
  label?: string;
  /** Freezes the idle motion (lists with many avatars, tests). */
  still?: boolean;
  className?: string;
}

export function BotAvatar({
  look,
  mood = "idle",
  speaking = false,
  size = 96,
  label,
  still = false,
  className,
}: BotAvatarProps) {
  const uid = React.useId().replace(/:/g, "");
  const bodyId = `nb-body-${uid}`;
  const glowId = `nb-glow-${uid}`;
  return (
    <svg
      data-testid="bot-avatar"
      data-species={look.species}
      data-mood={mood}
      data-speaking={speaking ? "true" : "false"}
      viewBox="0 0 120 120"
      width={size}
      height={size}
      role={label ? "img" : "presentation"}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn("nb-avatar", still && "nb-still", className)}
    >
      <defs>
        <linearGradient id={bodyId} x1="0.15" y1="0" x2="0.85" y2="1">
          <stop offset="0" stopColor={look.secondary} />
          <stop offset="0.55" stopColor={look.primary} />
          <stop offset="1" stopColor={look.primary} />
        </linearGradient>
        <radialGradient id={glowId}>
          <stop offset="0.35" stopColor={look.primary} stopOpacity="0.45" />
          <stop offset="1" stopColor={look.primary} stopOpacity="0" />
        </radialGradient>
      </defs>
      <Aura look={look} glowId={glowId} />
      <ellipse
        className="nb-shadow"
        cx="60"
        cy="112"
        rx="24"
        ry="4"
        fill={INK}
        opacity="0.16"
      />
      <g className="nb-character">
        <Body look={look} fill={`url(#${bodyId})`} />
        <Eyes look={look} mood={mood} />
        <Mouth mood={mood} speaking={speaking} />
        <Accessory look={look} />
        {mood === "sleeping" ? (
          <path
            className="nb-zzz"
            d="M92 26 h9 l-9 10 h9"
            stroke={look.secondary}
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        ) : null}
      </g>
    </svg>
  );
}
