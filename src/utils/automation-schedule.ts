import { I18nKey } from "#/i18n/declaration";
import type { Automation } from "#/types/automation";

export type SchedulePresetKind = "daily" | "weekdays" | "weekly";

export interface PresetSchedule {
  kind: SchedulePresetKind;
  hour: number;
  minute: number;
  weekday?: number;
}

export interface CustomSchedule {
  kind: "custom";
  raw: string;
  hour?: number;
  minute?: number;
}

export type ParsedSchedule = PresetSchedule | CustomSchedule;

const SINGLE_INT = /^(\d+)$/;

function parseSingleInt(
  field: string,
  min: number,
  max: number,
): number | null {
  const match = field.match(SINGLE_INT);
  if (!match) return null;
  const value = Number(match[1]);
  if (Number.isNaN(value) || value < min || value > max) return null;
  return value;
}

export function parseCronSchedule(
  cron: string | undefined | null,
): ParsedSchedule {
  const raw = (cron ?? "").trim();
  if (!raw) return { kind: "custom", raw: "" };

  const fields = raw.split(/\s+/);
  if (fields.length !== 5) return { kind: "custom", raw };

  const [minuteField, hourField, domField, monthField, dowField] = fields;

  const minute = parseSingleInt(minuteField, 0, 59);
  const hour = parseSingleInt(hourField, 0, 23);

  if (minute === null || hour === null) {
    return { kind: "custom", raw };
  }
  if (domField !== "*" || monthField !== "*") {
    return { kind: "custom", raw, hour, minute };
  }

  if (dowField === "*" || dowField === "0-6") {
    return { kind: "daily", hour, minute };
  }
  if (dowField === "1-5") {
    return { kind: "weekdays", hour, minute };
  }
  const weekday = parseSingleInt(dowField, 0, 6);
  if (weekday !== null) {
    return { kind: "weekly", hour, minute, weekday };
  }
  return { kind: "custom", raw, hour, minute };
}

const CRON_FIELD = /^[\d*,/-]+$/;

/**
 * A five-field cron expression made of numbers, `*`, `,`, `-` and `/`. Names
 * (MON, JAN) and macros (@daily) are rejected, because the edit modal and the
 * schedule summaries only understand numeric fields.
 */
export function isValidCronExpression(raw: string): boolean {
  const fields = raw.trim().split(/\s+/);
  return fields.length === 5 && fields.every((f) => CRON_FIELD.test(f));
}

export function buildCronSchedule(input: PresetSchedule): string {
  const { kind, hour, minute, weekday } = input;
  switch (kind) {
    case "daily":
      return `${minute} ${hour} * * *`;
    case "weekdays":
      return `${minute} ${hour} * * 1-5`;
    case "weekly":
      return `${minute} ${hour} * * ${weekday ?? 1}`;
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}

/**
 * Re-time a cron expression the presets cannot express (a monthly "0 9 1 * *",
 * a list of weekdays, …) without disturbing the rest of it. Only the minute
 * and hour fields are replaced, and only when both are single integers — the
 * same condition under which `parseCronSchedule` reports a `hour`/`minute` for
 * a custom schedule. Returns null when the time is not a plain field pair
 * ("0 9,17 * * *"), because substituting one hour there would silently drop
 * the other run.
 */
export function replaceCronTime(
  cron: string,
  hour: number,
  minute: number,
): string | null {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const [minuteField, hourField, ...rest] = fields;
  if (
    parseSingleInt(minuteField, 0, 59) === null ||
    parseSingleInt(hourField, 0, 23) === null
  ) {
    return null;
  }
  return [String(minute), String(hour), ...rest].join(" ");
}

export function formatTimeOfDay(hour: number, minute: number): string {
  const hh = String(hour).padStart(2, "0");
  const mm = String(minute).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function parseTimeOfDay(
  value: string,
): { hour: number; minute: number } | null {
  const match = value.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (
    Number.isNaN(hour) ||
    Number.isNaN(minute) ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59
  ) {
    return null;
  }
  return { hour, minute };
}

export function formatEventOn(on: string | string[] | undefined): string {
  if (!on) return "—";
  if (Array.isArray(on)) return on.join(", ");
  return on;
}

type Translate = (key: I18nKey, options?: Record<string, unknown>) => string;

/** Minute-only cron ("5 * * * *"), what the create form writes for "Hourly". */
const HOURLY_CRON = /^(\d+) \* \* \* \*$/;
/** A Sunday; cron's weekday 0 is Sunday too. */
const REFERENCE_SUNDAY_UTC = Date.UTC(2023, 0, 1);
const DAY_MS = 24 * 60 * 60 * 1000;

function describeCron(
  cron: string | undefined,
  locale: string,
  t: Translate,
): string | null {
  const hourlyMinute = cron?.trim().replace(/\s+/g, " ").match(HOURLY_CRON);
  if (hourlyMinute && Number(hourlyMinute[1]) <= 59) {
    return t(I18nKey.AUTOMATIONS$SCHEDULE_HOURLY_AT, {
      minute: hourlyMinute[1].padStart(2, "0"),
    });
  }

  const parsed = parseCronSchedule(cron);
  if (parsed.kind === "custom") return null;

  const { kind, hour, minute } = parsed;
  const weekdayOffset = kind === "weekly" ? (parsed.weekday ?? 0) : 0;
  const moment = new Date(
    REFERENCE_SUNDAY_UTC +
      weekdayOffset * DAY_MS +
      (hour * 60 + minute) * 60 * 1000,
  );
  const time = new Intl.DateTimeFormat(locale, {
    timeStyle: "short",
    timeZone: "UTC",
  }).format(moment);

  if (kind === "daily")
    return t(I18nKey.AUTOMATIONS$SCHEDULE_DAILY_AT, { time });
  if (kind === "weekdays")
    return t(I18nKey.AUTOMATIONS$SCHEDULE_WEEKDAYS_AT, { time });
  const weekday = new Intl.DateTimeFormat(locale, {
    weekday: "long",
    timeZone: "UTC",
  }).format(moment);
  return t(I18nKey.AUTOMATIONS$SCHEDULE_WEEKLY_AT, { weekday, time });
}

/** How a bot records a cron trigger: "0 9 * * 1-5 (Europe/Paris)". */
const RECORDED_CRON = /^((?:\S+ ){4}\S+) \(([^()]+)\)$/;

/** The same words for a bot's recorded trigger; event triggers stay as is. */
export function describeRecordedTrigger(
  recorded: string,
  locale: string | undefined,
  t: Translate,
): string {
  const [, schedule, timezone] = recorded.match(RECORDED_CRON) ?? [];
  if (!schedule) return recorded;
  return (
    describeSchedule(
      { trigger: { type: "cron", schedule }, timezone },
      locale,
      t,
    ) ?? recorded
  );
}

/**
 * A schedule in the reader's language with its time zone, e.g. "Every day at
 * 9:00 AM (Europe/Paris)". Covers the shapes the create form offers; any other
 * schedule shows the service's own description, else the raw cron. Null when
 * the trigger has no schedule at all.
 */
export function describeSchedule(
  automation: Pick<Automation, "trigger" | "timezone">,
  locale: string | undefined,
  t: Translate,
): string | null {
  const { trigger } = automation;
  const schedule =
    describeCron(trigger.schedule, locale || "en", t) ||
    trigger.schedule_human ||
    trigger.schedule;
  if (!schedule) return null;
  // The app writes the zone onto the trigger; older records carry it on the
  // automation. Without it the schedule reads as if it were in local time.
  const timezone = automation.timezone ?? trigger.timezone;
  return timezone ? `${schedule} (${timezone})` : schedule;
}
