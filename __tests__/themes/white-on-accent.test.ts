// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "../../src");

describe("labels on accent-coloured fills", () => {
  // neo-tokens.css points `text-white` at dark ink in the light theme, so on a
  // solid accent fill it must be the literal `text-[#ffffff]`.
  it("never uses text-white on a solid primary or blue background", () => {
    const offenders = readdirSync(SRC, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file))
      .filter((file) =>
        /(?:^|[\s"'`])bg-(?:\[var\(--primary-500\)\]|blue-600)(?=[\s"'`])[^"'`\n]*\btext-white\b/m.test(
          readFileSync(join(SRC, file), "utf8"),
        ),
      );
    expect(offenders).toEqual([]);
  });
});
