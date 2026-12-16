import { describe, expect, it } from "vitest";
import { AUTOMATION_INTERFACE } from "@openhands/extensions/automations";
import { I18nKey } from "#/i18n/declaration";
import {
  manifestCopyKey,
  translateManifestCopy,
} from "#/manifests/automation-interface-copy";
import translations from "#/i18n/translation.json";

const NOT_COPY = new Set([
  "page",
  "icon",
  "metric",
  "id",
  "value",
  "default",
  "type",
]);

/** Every caption the published manifest shows to a person. */
function collectCopy(node: unknown, key = ""): string[] {
  if (NOT_COPY.has(key)) return [];
  if (typeof node === "string") return [node];
  if (typeof node !== "object" || node === null) return [];
  return Object.entries(node).flatMap(([childKey, child]) =>
    collectCopy(child, Array.isArray(node) ? "" : childKey),
  );
}

describe("automation interface copy", () => {
  it("has a translation for every caption the published manifest ships", () => {
    const { navigation, pages, attributes } = AUTOMATION_INTERFACE;
    const captions = collectCopy({ navigation, pages, attributes });

    const wrong = captions.filter((caption) => {
      const key = manifestCopyKey(caption);
      return (
        !key ||
        (translations as Record<string, { en: string }>)[key].en !== caption
      );
    });

    expect(captions.length).toBeGreaterThan(40);
    expect(wrong).toEqual([]);
  });

  it("passes placeholder values to the translation", () => {
    const t = (key: string, options?: Record<string, string | number>) =>
      `${key} ${JSON.stringify(options)}`;

    expect(translateManifestCopy(t, "{{active}} active", { active: 3 })).toBe(
      `${I18nKey.AUTOMATIONS$DASHBOARD$ACTIVE_COUNT} {"active":3}`,
    );
  });

  it("shows a caption upstream reworded as published", () => {
    const t = (key: string) => key;

    expect(translateManifestCopy(t, "{{active}} humming", { active: 3 })).toBe(
      "3 humming",
    );
  });
});
