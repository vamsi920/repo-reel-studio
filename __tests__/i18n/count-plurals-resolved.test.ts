import { createInstance } from "i18next";
import { beforeAll, describe, expect, it } from "vitest";
import translations from "#/i18n/translation.json";
import {
  synthDocumentSummary,
  synthEntitySummary,
  synthModelSummary,
} from "#/components/features/synth/count-summaries";

// Resolves the shipped English strings through a real i18next instance, the
// way a caller passing a numeric `count` does, so "1 steps" cannot come back.
const i18n = createInstance();

beforeAll(async () => {
  await i18n.init({
    lng: "en",
    interpolation: { escapeValue: false },
    resources: {
      en: {
        translation: Object.fromEntries(
          Object.entries(translations).map(([key, value]) => [key, value.en]),
        ),
      },
    },
  });
});

describe("count strings in English", () => {
  it.each([
    ["THINKING_GRAPH$CLUSTER", "1 step", "2 steps"],
    ["THINKING_GRAPH$PANEL_DONE", "1 step", "2 steps"],
    ["THINKING_GRAPH$EARLIER_STEPS", "1 earlier step", "2 earlier steps"],
    ["EVENT_GROUP$ACTIONS_COMPLETED", "1 action ", "2 actions "],
    [
      "CONVERSATION$CONFIRM_DELETE_ALL_DESC",
      "1 conversation?",
      "2 conversations?",
    ],
    [
      "CONVERSATION$CONFIRM_DELETE_OLDER_DESC",
      "1 older conversation?",
      "2 older conversations?",
    ],
    ["CONVERSATION$TAGS_OVERFLOW_ARIA", "1 more tag", "2 more tags"],
    [
      "HOME$REMOVE_WORKSPACE_PARENT_CONFIRMATION",
      "1 child workspace?",
      "2 child workspaces?",
    ],
    [
      "RECOMMENDED_AUTOMATIONS$REQUIRED_REMAINING",
      "1 required MCP ",
      "2 required MCPs ",
    ],
    [
      "FEATURED_AUTOMATIONS$RUN_ACTIVITY_LABEL",
      "1 recent run",
      "2 recent runs",
    ],
    ["SYNTH$IMPORTED", "1 entity.", "2 entities."],
    ["SYNTH$PII_FIELDS", "1 field ", "2 fields "],
    ["SYNTH$ROWS_PLANNED", "1 row ", "2 rows "],
    ["SYNTH$ROWS_COUNT", "1 row", "2 rows"],
    ["SYNTH$FAILED_CHECKS", "1 check ", "2 checks "],
    ["SYNTH$ROWS_LOADED", "1 row ", "2 rows "],
    ["SYNTH$PII_DIRECT", "1 direct identifier", "2 direct identifiers"],
    ["SYNTH$MASK_UNKNOWN_COLUMNS", "1 column is not", "2 columns are not"],
    ["SYNTH$MASK_FREE_TEXT", "1 personal detail ", "2 personal details "],
    ["SYNTH$DOC_PII_REMOVED", "1 personal value ", "2 personal values "],
    ["TESTING$SECURITY_FINDINGS", "1 finding ", "2 findings "],
    ["TESTING$A11Y_VIOLATIONS", "1 violation ", "2 violations "],
    ["TESTING$TREND_TITLE", "1 run", "2 runs"],
    ["RAG$FILES_SELECTED", "1 file ", "2 files "],
    ["BOTS$MODULE_COUNT", "1 module", "2 modules"],
    ["BACKEND$HEALTH_FAILED_DETAIL", "1 attempt.", "2 attempts."],
    ["DOWNLOAD$FOUND_FILES", "1 file...", "2 files..."],
    ["SYNTH$RELATION_COUNT", "1 relation", "2 relations"],
    ["SYNTH$PII_QUASI", "1 quasi-identifier", "2 quasi-identifiers"],
    ["USAGE$ACTIVITY_HEARD_AGAIN", "(1 conversation)", "(2 conversations)"],
    ["USAGE$ACTIVITY_FACTS_ADDED", "1 validated fact ", "2 validated facts "],
    ["USAGE$LAST_WRITE_RECORDS", "1 record", "2 records"],
    ["USAGE$ACTIVITY_SUPERSEDED", "1 earlier record", "2 earlier records"],
  ])("%s", (key, one, two) => {
    const singular = i18n.t(key, { count: 1 });

    expect(singular).toContain(one);
    expect(singular).not.toContain(`${one.trimEnd()}s`);
    expect(i18n.t(key, { count: 2 })).toContain(two);
    // "record(s)" contains "1 record" but is still the wrong singular.
    expect(`${singular} ${i18n.t(key, { count: 2 })}`).not.toContain("(s)");
  });
});

describe("Synth count summaries in English", () => {
  it("counts one entity, relation, field and rule in the singular", () => {
    const t = i18n.t.bind(i18n) as unknown as Parameters<
      typeof synthModelSummary
    >[0];

    expect(synthModelSummary(t, { entities: 1, relations: 1, rules: 1 })).toBe(
      "1 entity · 1 relation · 1 rule",
    );
    expect(synthEntitySummary(t, { fields: 1, relations: 2 })).toBe(
      "1 field · 2 relations",
    );
    expect(synthDocumentSummary(t, { entities: 2, fields: 1, rules: 1 })).toBe(
      "2 entities · 1 field · 1 rule",
    );
  });
});
