import { describe, expect, it } from "vitest";
import { createInstance } from "i18next";
import { stripBidiOverrides } from "#/utils/strip-bidi-overrides";

describe("interpolated values", () => {
  it("cannot reverse the sentence around them, and are not HTML-escaped", async () => {
    const instance = createInstance();
    await instance.init({
      lng: "en",
      resources: {
        en: {
          translation: { del: 'Delete "{{name}}"? This cannot be undone.' },
        },
      },
      interpolation: { escapeValue: true, escape: stripBidiOverrides },
    });

    expect(instance.t("del", { name: "~/a <b>‮abc" })).toBe(
      'Delete "~/a <b>abc"? This cannot be undone.',
    );
  });
});
