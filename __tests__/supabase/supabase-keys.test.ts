import { describe, expect, it } from "vitest";
import {
  supabasePublishableKey,
  supabaseSecretKey,
} from "../../supabase/functions/_shared/supabase-keys";

const env = (values: Record<string, string>) => (name: string) => values[name];

describe("Edge Function API keys", () => {
  it.each([
    ["the default key", '{"spare":"s2","default":"s1"}', "s1"],
    ["another key once default is deleted", '{"spare":"s2"}', "s2"],
    ["the legacy key when there is no new one", "{}", "legacy"],
    ["the legacy key when the value is not JSON", "oops", "legacy"],
  ])("uses %s", (_case, keys, expected) => {
    expect(
      supabaseSecretKey(
        env({
          SUPABASE_SECRET_KEYS: keys,
          SUPABASE_SERVICE_ROLE_KEY: "legacy",
        }),
      ),
    ).toBe(expected);
  });

  it("never hands out the secret key as the publishable one", () => {
    expect(() =>
      supabasePublishableKey(env({ SUPABASE_SECRET_KEYS: '{"default":"s1"}' })),
    ).toThrow("SUPABASE_PUBLISHABLE_KEYS");
  });
});
