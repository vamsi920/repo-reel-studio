import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";

// The CodeGraph toolbar, the RAG collections and the Synth project cards
// pass `{ count }` to these keys, so i18next picks the `_one` / `_other` form when it exists. Without the pair,
// a one-node level read "1 nodes" and a single-child folder "Explore 1
// components". Lock the plural forms down at the source of truth
// (translation.json), since the test environment's i18next mock returns keys.
describe("count plurals", () => {
  const translationPath = path.join(
    __dirname,
    "../../src/i18n/translation.json",
  );
  const translation = JSON.parse(
    fs.readFileSync(translationPath, "utf-8"),
  ) as Record<string, Record<string, string>>;

  it.each([
    ["CODEGRAPH$NODES", "{{count}} node", "{{count}} nodes"],
    [
      "CODEGRAPH$EXPLORE",
      "Explore {{count}} component",
      "Explore {{count}} components",
    ],
    ["RAG$SOURCE_COUNT", "{{count}} source", "{{count}} sources"],
    ["RAG$DOCUMENT_COUNT", "{{count}} document", "{{count}} documents"],
    ["RAG$PASSAGE_COUNT", "{{count}} passage", "{{count}} passages"],
    ["SYNTH$ENTITY_COUNT", "{{count}} entity", "{{count}} entities"],
    ["SYNTH$RUN_COUNT", "{{count}} run", "{{count}} runs"],
    ["SYNTH$FIELD_COUNT", "{{count}} field", "{{count}} fields"],
    ["SYNTH$RULE_COUNT", "{{count}} rule", "{{count}} rules"],
    [
      "SYNTH$REQUIREMENT_COUNT",
      "{{count}} requirement",
      "{{count}} requirements",
    ],
    [
      "RECOMMENDED_AUTOMATIONS$MISSING_CONNECT",
      "{{count}} MCP to connect before launch",
      "{{count}} MCPs to connect before launch",
    ],
  ])("%s has singular and plural English forms", (key, one, other) => {
    expect(translation[`${key}_one`]?.en).toBe(one);
    expect(translation[`${key}_other`]?.en).toBe(other);
  });

  it("ships the plural pair in every locale the base key has", () => {
    for (const key of [
      "CODEGRAPH$NODES",
      "CODEGRAPH$EXPLORE",
      "RAG$SOURCE_COUNT",
      "RAG$DOCUMENT_COUNT",
      "RAG$PASSAGE_COUNT",
      "SYNTH$ENTITY_COUNT",
      "SYNTH$RUN_COUNT",
      "SYNTH$FIELD_COUNT",
      "SYNTH$RULE_COUNT",
      "SYNTH$REQUIREMENT_COUNT",
      "RECOMMENDED_AUTOMATIONS$MISSING_CONNECT",
    ]) {
      const locales = Object.keys(translation[key]);
      expect(Object.keys(translation[`${key}_one`])).toEqual(locales);
      expect(Object.keys(translation[`${key}_other`])).toEqual(locales);
    }
  });
});
