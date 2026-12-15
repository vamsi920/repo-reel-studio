import { describe, it, expect } from "vitest";
import {
  buildCronSchedule,
  describeSchedule,
  parseCronSchedule,
  parseTimeOfDay,
  replaceCronTime,
  isValidCronExpression,
} from "#/utils/automation-schedule";
import translations from "#/i18n/translation.json";

const translate =
  (language: string) => (key: string, values?: Record<string, unknown>) =>
    (translations as Record<string, Record<string, string>>)[key][
      language
    ].replace(/{{(\w+)}}/g, (_, name) => String(values?.[name]));

const describeIn = (language: string, schedule: string) =>
  describeSchedule(
    { trigger: { type: "cron", schedule }, timezone: "Europe/Paris" },
    language,
    translate(language),
  )
    // Intl puts a narrow no-break space before AM/PM.
    ?.replace(/\u202f/g, " ");

describe("automation-schedule", () => {
  describe("describeSchedule", () => {
    it.each([
      ["en", "0 9 * * *", "Every day at 9:00 AM (Europe/Paris)"],
      ["en", "30 8 * * 1-5", "Every weekday at 8:30 AM (Europe/Paris)"],
      ["en", "5 14 * * 0", "Every Sunday at 2:05 PM (Europe/Paris)"],
      ["en", "5 * * * *", "Every hour at :05 (Europe/Paris)"],
      ["de", "0 14 * * 1", "Jeden Montag um 14:00 Uhr (Europe/Paris)"],
      ["en", "0 9 1 * *", "0 9 1 * * (Europe/Paris)"],
      ["en", "*/15 * * * *", "*/15 * * * * (Europe/Paris)"],
    ])("in %s reads %s as %s", (language, cron, expected) => {
      expect(describeIn(language, cron)).toBe(expected);
    });

    it("uses the service's description only when the cron has no plain form", () => {
      const trigger = {
        type: "cron",
        schedule: "0 9 1 * *",
        schedule_human: "Monthly on the 1st",
      };

      expect(describeSchedule({ trigger }, "en", translate("en"))).toBe(
        "Monthly on the 1st",
      );
    });
  });

  describe("parseCronSchedule", () => {
    it("decodes Daily / Weekdays / Weekly preset cron expressions", () => {
      // Arrange — three representative preset strings the edit modal
      // needs to round-trip into UI state.
      const cases = {
        daily: "0 9 * * *",
        weekdays: "30 8 * * 1-5",
        weekly: "0 14 * * 3",
      };

      // Act
      const daily = parseCronSchedule(cases.daily);
      const weekdays = parseCronSchedule(cases.weekdays);
      const weekly = parseCronSchedule(cases.weekly);

      // Assert
      expect(daily).toEqual({ kind: "daily", hour: 9, minute: 0 });
      expect(weekdays).toEqual({ kind: "weekdays", hour: 8, minute: 30 });
      expect(weekly).toEqual({
        kind: "weekly",
        hour: 14,
        minute: 0,
        weekday: 3,
      });
    });

    it("falls back to 'custom' for cron strings that don't match a preset", () => {
      // Arrange — schedules the UI must NOT silently rewrite when saving:
      // multi-value hour, monthly DOM, missing fields, garbage.
      const inputs = ["0 9,17 * * *", "0 9 1 * *", "every 5 minutes", ""];

      // Act
      const results = inputs.map(parseCronSchedule);

      // Assert — every non-preset stays as kind: "custom".
      expect(results.every((r) => r.kind === "custom")).toBe(true);
    });
  });

  describe("buildCronSchedule", () => {
    it("emits canonical cron strings for each preset kind", () => {
      // Act
      const daily = buildCronSchedule({ kind: "daily", hour: 9, minute: 0 });
      const weekdays = buildCronSchedule({
        kind: "weekdays",
        hour: 8,
        minute: 30,
      });
      const weekly = buildCronSchedule({
        kind: "weekly",
        hour: 14,
        minute: 0,
        weekday: 3,
      });

      // Assert
      expect(daily).toBe("0 9 * * *");
      expect(weekdays).toBe("30 8 * * 1-5");
      expect(weekly).toBe("0 14 * * 3");
    });
  });

  describe("parseTimeOfDay", () => {
    it("parses HH:MM and rejects out-of-range or malformed values", () => {
      // Act
      const valid = parseTimeOfDay("09:30");
      const invalidHour = parseTimeOfDay("24:00");
      const malformed = parseTimeOfDay("9-30");

      // Assert
      expect(valid).toEqual({ hour: 9, minute: 30 });
      expect(invalidHour).toBeNull();
      expect(malformed).toBeNull();
    });
  });
  describe("replaceCronTime", () => {
    it("swaps only the minute and hour fields of a custom cron", () => {
      // Arrange — monthly and multi-weekday schedules the presets cannot
      // express but whose time is still a plain field pair.
      // Act / Assert — day, month and weekday fields survive untouched.
      expect(replaceCronTime("0 9 1 * *", 10, 30)).toBe("30 10 1 * *");
      expect(replaceCronTime("15 7 * * 1,3,5", 18, 0)).toBe("0 18 * * 1,3,5");
      expect(replaceCronTime("  0 9 1 * *  ", 8, 5)).toBe("5 8 1 * *");
    });

    it("refuses when the time is not a single field pair", () => {
      // Arrange — a list hour, a step minute, and a non-cron string. Rewriting
      // "9,17" to one hour would silently drop the second run, so none of
      // these may produce a schedule.
      const inputs = ["0 9,17 * * *", "*/5 9 * * *", "every 5 minutes", ""];

      // Act / Assert
      inputs.forEach((input) => {
        expect(replaceCronTime(input, 10, 30)).toBeNull();
      });
    });
  });
});

describe("isValidCronExpression", () => {
  it.each([
    ["0 9 * * 1-5", true],
    ["*/15 * * * *", true],
    ["0 9,17 1 * *", true],
    ["0 9 * *", false],
    ["0 9 * * MON", false],
    ["@daily", false],
  ])("%s -> %s", (raw, expected) => {
    expect(isValidCronExpression(raw)).toBe(expected);
  });
});
