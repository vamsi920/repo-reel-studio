/**
 * The project's API keys, as the platform hands them to Edge Functions.
 *
 * `SUPABASE_SECRET_KEYS` / `SUPABASE_PUBLISHABLE_KEYS` are JSON objects keyed
 * by the name each key has in the dashboard. `default` wins; when it has been
 * deleted (a rotation) any other key of the same kind does the same job. The
 * legacy JWT keys are only a fallback for a project without the new ones.
 */
type ReadEnv = (name: string) => string | undefined;

function pickKey(readEnv: ReadEnv, name: string, legacyName: string): string {
  let keys: Record<string, string> = {};
  try {
    keys = JSON.parse(readEnv(name) || "{}") ?? {};
  } catch {
    // Not JSON: use the legacy key.
  }
  const key = keys.default || Object.values(keys).find(Boolean);
  const chosen = key || readEnv(legacyName);
  if (!chosen) throw new Error(`Neither ${name} nor ${legacyName} is set`);
  return chosen;
}

/** Bypasses RLS. Never return it to a browser. */
export function supabaseSecretKey(readEnv: ReadEnv): string {
  return pickKey(readEnv, "SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
}

export function supabasePublishableKey(readEnv: ReadEnv): string {
  return pickKey(readEnv, "SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
}
