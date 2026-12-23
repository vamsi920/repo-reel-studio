import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import translationChecker from "../../scripts/check-translation-completeness.cjs";

const {
  IDENTICAL_VALUE_ALLOWLIST,
  getSupportedLanguageCodes,
  checkTranslations,
} = translationChecker;

type TranslationMap = Record<string, Record<string, string>>;

const translationJson: TranslationMap = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, "../../src/i18n/translation.json"),
    "utf-8",
  ),
);

const supportedLanguageCodes = getSupportedLanguageCodes();

const getPlaceholders = (value: string) =>
  (value.match(/{{\s*[^}]+}}/g) ?? []).sort();

describe("checkTranslations", () => {
  const languages = ["en", "fr", "ja"];

  it("reports languages missing from a key", () => {
    const { missingTranslations } = checkTranslations(
      { SOME$KEY: { en: "Hello", fr: "Bonjour" } },
      languages,
    );

    expect(missingTranslations).toEqual({ SOME$KEY: ["ja"] });
  });

  it("reports languages not in the supported list", () => {
    const { extraLanguages } = checkTranslations(
      {
        SOME$KEY: { en: "Hello", fr: "Bonjour", ja: "こんにちは", xx: "Hello" },
      },
      languages,
    );

    expect(extraLanguages).toEqual({ SOME$KEY: ["xx"] });
  });

  it("flags keys where every non-English value is the English value", () => {
    const { untranslatedKeys } = checkTranslations(
      { SOME$KEY: { en: "Hello", fr: "Hello", ja: "Hello" } },
      languages,
    );

    expect(untranslatedKeys).toEqual({ SOME$KEY: "Hello" });
  });

  it("does not flag allowlisted keys with identical values", () => {
    const { untranslatedKeys } = checkTranslations(
      {
        BRANDING$OPENHANDS: {
          en: "OpenHands",
          fr: "OpenHands",
          ja: "OpenHands",
        },
      },
      languages,
    );

    expect(untranslatedKeys).toEqual({});
  });

  it("does not flag keys translated in at least one language", () => {
    // Cognates legitimately match English in some languages (e.g. "Terminal"
    // in French); only the copied-everywhere pattern signals a missing
    // translation.
    const { untranslatedKeys } = checkTranslations(
      { SOME$KEY: { en: "Terminal", fr: "Terminal", ja: "ターミナル" } },
      languages,
    );

    expect(untranslatedKeys).toEqual({});
  });
});

describe("translation.json", () => {
  it("exposes the supported language codes including English", () => {
    expect(supportedLanguageCodes).toContain("en");
    expect(supportedLanguageCodes.length).toBeGreaterThan(1);
  });

  it("has complete, translated coverage for every key", () => {
    const { missingTranslations, extraLanguages, untranslatedKeys } =
      checkTranslations(translationJson, supportedLanguageCodes);

    expect(missingTranslations).toEqual({});
    expect(extraLanguages).toEqual({});
    // Regression for #1218: English values copied across all languages.
    expect(untranslatedKeys).toEqual({});
  });

  it("has no stale entries in the identical-value allowlist", () => {
    const staleKeys = [...IDENTICAL_VALUE_ALLOWLIST].filter(
      (key) => !(key in translationJson),
    );

    expect(staleKeys).toEqual([]);
  });

  it("keeps the keys from #1218 translated", () => {
    const keys = [
      "SETTINGS$SAVE_AND_RECONNECT",
      "SETTINGS$MCP_ERROR_URL_DUPLICATE",
      "SETTINGS$MCP_ERROR_ENV_INVALID_FORMAT",
    ];

    keys.forEach((key) => {
      const translations = translationJson[key];
      expect(translations, `missing key ${key}`).toBeDefined();
      ["ja", "zh-CN", "fr"].forEach((lang) => {
        expect(
          translations[lang],
          `${key} is not translated for ${lang}`,
        ).not.toBe(translations.en);
      });
    });
  });

  it("keeps ordinary-word sidebar labels translated, not allowlisted as brand names", () => {
    // Regression: these four were previously English-copied-everywhere and
    // silenced via IDENTICAL_VALUE_ALLOWLIST rather than translated.
    // SIDEBAR$AGENTOPS is intentionally excluded -- "AgentOps" is a product
    // name, matching AGENTOPS$TITLE's own allowlisted convention.
    const keys = [
      "SIDEBAR$SECURITY",
      "SIDEBAR$ENVIRONMENT",
      "SIDEBAR$KNOWLEDGE",
      "SIDEBAR$USAGE",
    ];

    keys.forEach((key) => {
      expect(
        IDENTICAL_VALUE_ALLOWLIST.has(key),
        `${key} should not be allowlisted`,
      ).toBe(false);
      const translations = translationJson[key];
      expect(translations, `missing key ${key}`).toBeDefined();
      ["ja", "zh-CN", "fr"].forEach((lang) => {
        expect(
          translations[lang],
          `${key} is not translated for ${lang}`,
        ).not.toBe(translations.en);
      });
    });
  });

  it("translates the command menu, Automations, Security and Usage in every language", () => {
    // Regression: these were English copied into some or all languages. The
    // completeness check above only catches a value copied into all of them.
    const prefixes = ["COMMAND_MENU", "AUTOMATIONS", "SECURITY", "USAGE"];
    // Product names, symbols and technical terms kept in English.
    const sameEverywhere = ["Tarball", "⌘K", "Ask Neo", "CI", "Bots"];
    // Words that really are spelled the same in these languages.
    const sameIn: Record<string, string[]> = {
      Name: ["de"],
      Chats: ["de", "es"],
      Dashboard: ["de"],
      Tokens: ["ca", "de", "es", "fr", "pt"],
      Prompt: ["de", "it", "pt"],
      Cost: ["ca"],
      Configuration: ["fr"],
      Output: ["it"],
      Error: ["ca", "es"],
      Notification: ["fr"],
      Plugins: ["de", "fr", "no", "pt"],
      Trigger: ["it"],
      Filter: ["de", "no"],
      Navigation: ["de", "fr"],
      Actions: ["fr"],
      Beta: ["ca", "de", "es", "it", "no", "pt", "tr"],
      Secrets: ["ca", "fr"],
      Risk: ["tr"],
      Info: ["de", "fr", "it", "no"],
      Mode: ["ca", "fr"],
      Tests: ["de", "fr"],
      Documentation: ["fr"],
      "vs.": ["ca", "de", "es", "it", "pt", "tr"],
      Instructions: ["fr"],
      Repository: ["de", "it"],
      Model: ["ca", "tr"],
      "Pull Requests": ["ca", "de", "es", "fr", "pt"],
      Branch: ["de", "it"],
      Status: ["de", "no"],
      Limits: ["de"],
      "Webhook URL": ["ja", "zh-CN", "zh-TW"],
      Webhook: [
        "ar",
        "ca",
        "de",
        "es",
        "fr",
        "it",
        "ja",
        "no",
        "pt",
        "tr",
        "zh-CN",
        "zh-TW",
      ],
    };
    const untranslated: string[] = [];

    Object.entries(translationJson).forEach(([key, translations]) => {
      const english = translations.en;
      if (
        !prefixes.includes(key.split("$")[0]) ||
        sameEverywhere.includes(english)
      ) {
        return;
      }
      Object.entries(translations).forEach(([lang, value]) => {
        if (
          lang !== "en" &&
          value === english &&
          !sameIn[english]?.includes(lang)
        ) {
          untranslated.push(`${key} (${lang})`);
        }
      });
    });

    expect(untranslated).toEqual([]);
  });

  it("translates connector and health check copy in every language", () => {
    // Regression: these were English copied into every language and silenced
    // in IDENTICAL_VALUE_ALLOWLIST. Only brand names and placeholders belong
    // there. Latin-script languages share words like "Host" with English, so
    // only languages with their own script are compared key by key.
    const ownScript = ["ja", "zh-CN", "zh-TW", "ko-KR", "ar", "uk"];
    const untranslated = Object.entries(translationJson).flatMap(
      ([key, translations]) =>
        /^(CONNECTOR|PROBE)\$/.test(key) && !IDENTICAL_VALUE_ALLOWLIST.has(key)
          ? ownScript
              .filter((lang) => translations[lang] === translations.en)
              .map((lang) => `${key} (${lang})`)
          : [],
    );
    const allowlistedSentences = [...IDENTICAL_VALUE_ALLOWLIST].filter(
      (key) =>
        /^(CONNECTOR|PROBE)\$/.test(key) &&
        translationJson[key]?.en.endsWith("."),
    );

    expect(untranslated).toEqual([]);
    expect(allowlistedSentences).toEqual([]);
  });

  it("preserves interpolation placeholders in every translation", () => {
    const mismatches: string[] = [];

    Object.entries(translationJson).forEach(([key, translations]) => {
      const expected = getPlaceholders(translations.en ?? "").join(",");

      Object.entries(translations).forEach(([lang, value]) => {
        if (lang === "en") {
          return;
        }
        if (getPlaceholders(value).join(",") !== expected) {
          mismatches.push(`${key} (${lang})`);
        }
      });
    });

    expect(mismatches).toEqual([]);
  });
});
