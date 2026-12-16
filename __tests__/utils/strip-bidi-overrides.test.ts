import { describe, expect, it } from "vitest";
import { stripBidiOverrides } from "#/utils/strip-bidi-overrides";

describe("stripBidiOverrides", () => {
  it("removes every embedding, override and isolate, and keeps direction marks and joined emoji", () => {
    const controls = "\u202A\u202B\u202C\u202D\u202E\u2066\u2067\u2068\u2069";
    const kept = "\u200Eabc\u200F \u{1F469}\u200D\u{1F4BB}";

    expect(stripBidiOverrides(`${controls}${kept}`)).toBe(kept);
  });
});
