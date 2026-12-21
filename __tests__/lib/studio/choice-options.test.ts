import { describe, expect, it } from "vitest";
import { withoutCatchAllOptions } from "#/lib/studio/choice-options";

const options = (...labels: string[]) => labels.map((label) => ({ label }));

describe("withoutCatchAllOptions", () => {
  it.each(["Something else", "Other", "Other (please specify)", "other…"])(
    'drops the agent\'s own "%s" when the card adds one',
    (label) => {
      expect(withoutCatchAllOptions(options("Postgres", label), true)).toEqual(
        options("Postgres"),
      );
    },
  );

  it("keeps real answers, and the catch-all when the card adds none", () => {
    const real = options("Other databases stay as they are", "None of these");
    expect(withoutCatchAllOptions(real, true)).toEqual(real);
    const own = options("Postgres", "Other");
    expect(withoutCatchAllOptions(own, false)).toEqual(own);
    expect(withoutCatchAllOptions(options("Other"), true)).toHaveLength(1);
  });
});
