import { I18nKey } from "#/i18n/declaration";
import type { BotPresence } from "#/stores/bots-live-store";
import type { BotCheckInOutcome } from "#/api/bot-check-in-service";
import type {
  BotAccessory,
  BotAura,
  BotAutonomy,
  BotCheckIn,
  BotEyes,
  BotModule,
  BotMood,
  BotRank,
  BotSpecies,
  MissionStatus,
  PersonalityTrait,
  TeammateStatus,
} from "#/lib/bots/model";

/** Translation keys for every enum the bot screens show. */

export const SPECIES_LABEL: Record<BotSpecies, I18nKey> = {
  orb: I18nKey.BOTS$SPECIES_ORB,
  robot: I18nKey.BOTS$SPECIES_ROBOT,
  cat: I18nKey.BOTS$SPECIES_CAT,
  fox: I18nKey.BOTS$SPECIES_FOX,
  owl: I18nKey.BOTS$SPECIES_OWL,
  ghost: I18nKey.BOTS$SPECIES_GHOST,
  alien: I18nKey.BOTS$SPECIES_ALIEN,
  octo: I18nKey.BOTS$SPECIES_OCTO,
};

export const EYES_LABEL: Record<BotEyes, I18nKey> = {
  round: I18nKey.BOTS$EYES_ROUND,
  visor: I18nKey.BOTS$EYES_VISOR,
  sleepy: I18nKey.BOTS$EYES_SLEEPY,
  star: I18nKey.BOTS$EYES_STAR,
  pixel: I18nKey.BOTS$EYES_PIXEL,
};

export const ACCESSORY_LABEL: Record<BotAccessory, I18nKey> = {
  none: I18nKey.BOTS$ACCESSORY_NONE,
  antenna: I18nKey.BOTS$ACCESSORY_ANTENNA,
  headphones: I18nKey.BOTS$ACCESSORY_HEADPHONES,
  crown: I18nKey.BOTS$ACCESSORY_CROWN,
  glasses: I18nKey.BOTS$ACCESSORY_GLASSES,
  halo: I18nKey.BOTS$ACCESSORY_HALO,
  cap: I18nKey.BOTS$ACCESSORY_CAP,
  bow: I18nKey.BOTS$ACCESSORY_BOW,
};

export const AURA_LABEL: Record<BotAura, I18nKey> = {
  none: I18nKey.BOTS$AURA_NONE,
  glow: I18nKey.BOTS$AURA_GLOW,
  rings: I18nKey.BOTS$AURA_RINGS,
  sparkles: I18nKey.BOTS$AURA_SPARKLES,
};

export const MOOD_LABEL: Record<BotMood, I18nKey> = {
  idle: I18nKey.BOTS$MOOD_IDLE,
  happy: I18nKey.BOTS$MOOD_HAPPY,
  thinking: I18nKey.BOTS$MOOD_THINKING,
  working: I18nKey.BOTS$MOOD_WORKING,
  celebrating: I18nKey.BOTS$MOOD_CELEBRATING,
  alert: I18nKey.BOTS$MOOD_ALERT,
  confused: I18nKey.BOTS$MOOD_CONFUSED,
  sleeping: I18nKey.BOTS$MOOD_SLEEPING,
};

export const TRAIT_LABEL: Record<
  PersonalityTrait,
  { name: I18nKey; low: I18nKey; high: I18nKey }
> = {
  humor: {
    name: I18nKey.BOTS$TRAIT_HUMOR,
    low: I18nKey.BOTS$TRAIT_HUMOR_LOW,
    high: I18nKey.BOTS$TRAIT_HUMOR_HIGH,
  },
  warmth: {
    name: I18nKey.BOTS$TRAIT_WARMTH,
    low: I18nKey.BOTS$TRAIT_WARMTH_LOW,
    high: I18nKey.BOTS$TRAIT_WARMTH_HIGH,
  },
  directness: {
    name: I18nKey.BOTS$TRAIT_DIRECTNESS,
    low: I18nKey.BOTS$TRAIT_DIRECTNESS_LOW,
    high: I18nKey.BOTS$TRAIT_DIRECTNESS_HIGH,
  },
  energy: {
    name: I18nKey.BOTS$TRAIT_ENERGY,
    low: I18nKey.BOTS$TRAIT_ENERGY_LOW,
    high: I18nKey.BOTS$TRAIT_ENERGY_HIGH,
  },
  detail: {
    name: I18nKey.BOTS$TRAIT_DETAIL,
    low: I18nKey.BOTS$TRAIT_DETAIL_LOW,
    high: I18nKey.BOTS$TRAIT_DETAIL_HIGH,
  },
};

export const MODULE_LABEL: Record<
  BotModule,
  { name: I18nKey; description: I18nKey }
> = {
  conversations: {
    name: I18nKey.BOTS$MODULE_CONVERSATIONS,
    description: I18nKey.BOTS$MODULE_CONVERSATIONS_DESC,
  },
  knowledge: {
    name: I18nKey.BOTS$MODULE_KNOWLEDGE,
    description: I18nKey.BOTS$MODULE_KNOWLEDGE_DESC,
  },
  testing: {
    name: I18nKey.BOTS$MODULE_TESTING,
    description: I18nKey.BOTS$MODULE_TESTING_DESC,
  },
  synth: {
    name: I18nKey.BOTS$MODULE_SYNTH,
    description: I18nKey.BOTS$MODULE_SYNTH_DESC,
  },
  modernize: {
    name: I18nKey.BOTS$MODULE_MODERNIZE,
    description: I18nKey.BOTS$MODULE_MODERNIZE_DESC,
  },
  rag: {
    name: I18nKey.BOTS$MODULE_RAG,
    description: I18nKey.BOTS$MODULE_RAG_DESC,
  },
  automations: {
    name: I18nKey.BOTS$MODULE_AUTOMATIONS,
    description: I18nKey.BOTS$MODULE_AUTOMATIONS_DESC,
  },
  agentops: {
    name: I18nKey.BOTS$MODULE_AGENTOPS,
    description: I18nKey.BOTS$MODULE_AGENTOPS_DESC,
  },
  brain: {
    name: I18nKey.BOTS$MODULE_BRAIN,
    description: I18nKey.BOTS$MODULE_BRAIN_DESC,
  },
  usage: {
    name: I18nKey.BOTS$MODULE_USAGE,
    description: I18nKey.BOTS$MODULE_USAGE_DESC,
  },
  team: {
    name: I18nKey.BOTS$MODULE_TEAM,
    description: I18nKey.BOTS$MODULE_TEAM_DESC,
  },
  app: {
    name: I18nKey.BOTS$MODULE_APP,
    description: I18nKey.BOTS$MODULE_APP_DESC,
  },
};

export const AUTONOMY_LABEL: Record<
  BotAutonomy,
  { name: I18nKey; description: I18nKey }
> = {
  ask_first: {
    name: I18nKey.BOTS$AUTONOMY_ASK_FIRST,
    description: I18nKey.BOTS$AUTONOMY_ASK_FIRST_DESC,
  },
  balanced: {
    name: I18nKey.BOTS$AUTONOMY_BALANCED,
    description: I18nKey.BOTS$AUTONOMY_BALANCED_DESC,
  },
  autonomous: {
    name: I18nKey.BOTS$AUTONOMY_AUTONOMOUS,
    description: I18nKey.BOTS$AUTONOMY_AUTONOMOUS_DESC,
  },
};

export const RANK_LABEL: Record<BotRank, I18nKey> = {
  rookie: I18nKey.BOTS$RANK_ROOKIE,
  apprentice: I18nKey.BOTS$RANK_APPRENTICE,
  operator: I18nKey.BOTS$RANK_OPERATOR,
  specialist: I18nKey.BOTS$RANK_SPECIALIST,
  veteran: I18nKey.BOTS$RANK_VETERAN,
  legend: I18nKey.BOTS$RANK_LEGEND,
};

export const MISSION_STATUS_LABEL: Record<MissionStatus, I18nKey> = {
  active: I18nKey.BOTS$MISSION_ACTIVE,
  blocked: I18nKey.BOTS$MISSION_BLOCKED,
  done: I18nKey.BOTS$MISSION_DONE,
  failed: I18nKey.BOTS$MISSION_FAILED,
};

export const TEAMMATE_STATUS_LABEL: Record<TeammateStatus, I18nKey> = {
  starting: I18nKey.BOTS$TEAMMATE_STARTING,
  working: I18nKey.BOTS$TEAMMATE_WORKING,
  idle: I18nKey.BOTS$TEAMMATE_IDLE,
  finished: I18nKey.BOTS$TEAMMATE_FINISHED,
  error: I18nKey.BOTS$TEAMMATE_ERROR,
  lost: I18nKey.BOTS$TEAMMATE_LOST,
};

/** "3 minutes ago" in the reader's language; empty for a bad date. */
export function relativeTime(iso: string, locale: string, now = Date.now()) {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "";
  const seconds = Math.round((then - now) / 1000);
  const steps: Array<[Intl.RelativeTimeFormatUnit, number]> = [
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60],
  ];
  let formatter: Intl.RelativeTimeFormat;
  try {
    formatter = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  } catch {
    formatter = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  }
  for (const [unit, size] of steps) {
    if (Math.abs(seconds) >= size)
      return formatter.format(Math.round(seconds / size), unit);
  }
  return formatter.format(0, "minute");
}

export function formatUsd(value: number): string {
  return `$${value.toFixed(value < 10 ? 2 : 0)}`;
}

export const PRESENCE_LABEL: Record<BotPresence, I18nKey> = {
  needs_you: I18nKey.BOTS$PRESENCE_NEEDS_YOU,
  working: I18nKey.BOTS$PRESENCE_WORKING,
  failed: I18nKey.BOTS$RUN_FAILED,
  ready: I18nKey.BOTS$PRESENCE_READY,
  checking: I18nKey.ONBOARDING$BACKEND_STATUS_CHECKING,
  new: I18nKey.BOTS$PRESENCE_NEW,
};

export const CHECK_IN_LABEL: Record<BotCheckIn, I18nKey> = {
  off: I18nKey.BOTS$CHECK_IN_OFF,
  hourly: I18nKey.BOTS$CHECK_IN_HOURLY,
  every_4h: I18nKey.BOTS$CHECK_IN_4H,
  daily: I18nKey.BOTS$CHECK_IN_DAILY,
  weekly: I18nKey.BOTS$CHECK_IN_WEEKLY,
};

export const CHECK_IN_OUTCOME_LABEL: Record<BotCheckInOutcome, I18nKey> = {
  sent: I18nKey.BOTS$CHECK_IN_SENT,
  over_budget: I18nKey.BOTS$CHECK_IN_OVER_BUDGET,
  paused_no_reply: I18nKey.BOTS$CHECK_IN_PAUSED,
  no_chat: I18nKey.BOTS$CHECK_IN_NO_CHAT,
};
