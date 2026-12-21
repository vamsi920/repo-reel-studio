/**
 * The `{{field}}` interpolator used to turn a manifest's templated URL, header
 * and body strings into real requests.
 *
 * The load-bearing rule is in `interpolatePath`: a secret field may never be
 * substituted into a URL. URLs end up in access logs, proxy logs, browser
 * history and error reports; a credential in a query string has effectively
 * been published. Manifest authors cannot opt out of this, because the check
 * lives here rather than in a review guideline.
 */

export class TemplateError extends Error {
  readonly code: string;

  constructor(code: string, message?: string) {
    super(message ?? code);
    this.code = code;
  }
}

export interface TemplateContext {
  /** Non-secret values: hosts, regions, index names, ids. */
  config: Record<string, string>;
  /** Secret values. Permitted in headers and bodies only. */
  credentials: Record<string, string>;
  /** Caller-supplied operation parameters, already allowlisted. */
  params: Record<string, string>;
}

const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

function lookup(name: string, context: TemplateContext, allowSecrets: boolean): string {
  if (name in context.params) return context.params[name];
  if (name in context.config) return context.config[name];
  if (name in context.credentials) {
    if (!allowSecrets) {
      throw new TemplateError(
        "secret_in_url",
        `refusing to interpolate the secret field "${name}" into a URL`,
      );
    }
    return context.credentials[name];
  }
  throw new TemplateError("unknown_placeholder", `unknown placeholder "${name}"`);
}

// `encodeURI` deliberately leaves `/` unescaped -- some manifest operations
// (e.g. hashicorp-vault's `{{path}}`, an allowlisted caller-supplied param)
// legitimately interpolate a multi-segment value. But it also leaves `?`,
// `#`, `.` and `..` unescaped, and connections-proxy's `payload.params` is
// otherwise-untrusted per-request input from any org member: a `path` value
// of `../../../sys/policies` (or one containing `?`/`#`) lets an interpolated
// value walk out of the pathTemplate's own structure into a different
// endpoint or append unintended query/fragment content on the same host --
// defeating the declared-`operations` allowlist that is this proxy's entire
// authorization model (see this file's top comment), using whatever shared
// org credential the connection holds. Every path-segment placeholder value
// is checked for that before being interpolated; a config-only caller (the
// OAuth token/identity URLs, which pass `params: {}`) is never affected.
function assertSafePathSegmentValue(name: string, value: string): void {
  if (/[?#]/.test(value)) {
    throw new TemplateError(
      "invalid_path_value",
      `refusing to interpolate "${name}" into a URL path: contains a query/fragment delimiter`,
    );
  }
  if (value.split("/").some((segment) => segment === "." || segment === "..")) {
    throw new TemplateError(
      "invalid_path_value",
      `refusing to interpolate "${name}" into a URL path: contains a path-traversal segment`,
    );
  }
}

/** Interpolates a URL path or query. Secrets are refused outright. */
export function interpolatePath(template: string, context: TemplateContext): string {
  return template.replace(PLACEHOLDER, (_match, name: string) => {
    const value = lookup(name, context, false);
    assertSafePathSegmentValue(name, value);
    return encodeURI(value);
  });
}

/** Interpolates a header or body. Secrets are permitted here. */
export function interpolateValue(template: string, context: TemplateContext): string {
  return template.replace(PLACEHOLDER, (_match, name: string) =>
    lookup(name, context, true),
  );
}

export function interpolateHeaders(
  headers: Record<string, string> | undefined,
  context: TemplateContext,
): Record<string, string> {
  if (!headers) return {};
  return Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [
      key,
      interpolateValue(value, context),
    ]),
  );
}

/**
 * Addresses a self-hosted override must never resolve to.
 *
 * Host override fields exist so a customer can point a connector at their own
 * GitLab. Without this list the same field aims the server-side proxy at
 * 169.254.169.254 and reads the deployment's cloud credentials back out. The
 * browser checks this too, for immediate feedback; this copy is the one that
 * actually protects anything.
 */
const BLOCKED_HOST_PATTERNS: RegExp[] = [
  /(^|\.)localhost$/i,
  /^127\./,
  /^0\.0\.0\.0$/,
  /^\[?::1\]?$/i,
  /^169\.254\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /\.internal$/i,
  /\.local$/i,
  /^metadata(\.|$)/i,
];

/** Cloud metadata services: no provider lives there, loopback or not. */
const METADATA_HOST_PATTERNS: RegExp[] = [/^169\.254\./, /^metadata(\.|$)/i];

/** Providers legitimately reached on loopback, beside the workload. */
const LOOPBACK_ALLOWED_PROVIDERS = new Set([
  "ollama",
  "litellm",
  "qdrant",
  "postgres",
  // `baseUrlEnv`-resolved: a local Supabase stack's SUPABASE_URL is
  // http://127.0.0.1:54321, not attacker-controlled input.
  "supabase-storage",
  "supabase-postgres",
  "supabase-pgvector",
]);

/**
 * Expands a bracket-free IPv6 literal (as `URL.hostname` renders it, e.g.
 * `::ffff:a9fe:a9fe` or `fe80::1`) into its 8 16-bit groups, or `null` if it
 * isn't a well-formed IPv6 address.
 */
function expandIPv6(address: string): number[] | null {
  const halves = address.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  if (halves.length === 1 && head.length !== 8) return null;
  const missing = 8 - (head.length + tail.length);
  if (missing < 0) return null;
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  if (groups.length !== 8) return null;
  const nums = groups.map((group) => Number.parseInt(group, 16));
  return nums.some((n) => Number.isNaN(n) || n < 0 || n > 0xffff) ? null : nums;
}

/**
 * Same intent as `BLOCKED_HOST_PATTERNS`, for IPv6. `URL.hostname` gives us a
 * canonical compressed hex form (`new URL("http://[::ffff:127.0.0.1]/").hostname
 * === "[::ffff:7f00:1]"`), so this checks the numeric address rather than
 * pattern-matching text -- an IPv4-mapped, link-local, unique-local or
 * loopback address reaches the exact same internal network the IPv4 patterns
 * above exist to block, just spelled differently.
 */
function isBlockedIPv6(hostname: string, patterns = BLOCKED_HOST_PATTERNS): boolean {
  if (!hostname.startsWith("[") || !hostname.endsWith("]")) return false;
  const groups = expandIPv6(hostname.slice(1, -1));
  if (!groups) return false;
  const [a, , , , , f, g, h] = groups;
  if (groups.slice(0, 5).every((n) => n === 0) && f === 0xffff) {
    // ::ffff:0:0/96 IPv4-mapped -- recheck the embedded address as IPv4.
    const ipv4 = `${(g >> 8) & 0xff}.${g & 0xff}.${(h >> 8) & 0xff}.${h & 0xff}`;
    return patterns.some((pattern) => pattern.test(ipv4));
  }
  if ((a & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if (patterns !== BLOCKED_HOST_PATTERNS) return false;
  if (groups.every((n) => n === 0)) return true; // ::
  if (groups.slice(0, 7).every((n) => n === 0) && groups[7] === 1) return true; // ::1
  if ((a & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  return false;
}

export function assertHostAllowed(urlString: string, providerId: string): void {
  let url: URL;
  try {
    url = new URL(urlString);
  } catch {
    throw new TemplateError("invalid_url");
  }
  // `localhost.` and `db.internal.` are the same names, fully qualified.
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  const patterns = LOOPBACK_ALLOWED_PROVIDERS.has(providerId)
    ? METADATA_HOST_PATTERNS
    : BLOCKED_HOST_PATTERNS;
  if (patterns.some((pattern) => pattern.test(host)) || isBlockedIPv6(host, patterns)) {
    throw new TemplateError("blocked_host", `refusing to call ${host}`);
  }
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 5;

/**
 * `fetch` for a host a customer typed in. Left to itself `fetch` follows
 * redirects, so an allowed host could send this server on to a blocked
 * address; here every hop is checked. The credential is for the host it was
 * entered for: another host gets a bare read, and never a write.
 */
export async function fetchAllowed(
  url: string,
  init: RequestInit,
  providerId: string,
): Promise<Response> {
  let target = url;
  let request = init;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    assertHostAllowed(target, providerId);
    const response = await fetch(target, { ...request, redirect: "manual" });
    const location = response.headers.get("location");
    if (!REDIRECT_STATUSES.has(response.status) || !location) return response;

    const next = new URL(location, target);
    const isRead = (request.method ?? "GET") === "GET";
    if (next.origin !== new URL(target).origin) {
      if (!isRead) return response;
      request = { ...request, headers: { Accept: "application/json" } };
    } else if (!isRead && response.status <= 303) {
      // What browsers and `fetch` do: the answer to a write is read back.
      request = { ...request, method: "GET", body: undefined };
    }
    target = next.toString();
  }
  throw new TemplateError("too_many_redirects");
}

/**
 * Resolves a manifest's base URL, honouring a self-hosted host override.
 *
 * `baseUrlEnv` is a last resort, for connectors that reuse this deployment's
 * own infrastructure (e.g. its own Supabase project) instead of a vendor's
 * public API or a user-supplied host: there is no literal to hardcode since
 * it differs per install, and nothing for the user to type in either.
 */
export function resolveBaseUrl(
  manifest: {
    id: string;
    baseUrl?: string;
    baseUrlEnv?: string;
    hostOverride?: { field: string; baseUrlTemplate: string };
  },
  context: TemplateContext,
): string {
  const overrideField = manifest.hostOverride?.field;
  const overrideValue = overrideField ? context.config[overrideField] : undefined;

  const base =
    overrideValue && manifest.hostOverride
      ? interpolatePath(manifest.hostOverride.baseUrlTemplate, context)
      : (manifest.baseUrl ??
        (manifest.baseUrlEnv ? readEnvVar(manifest.baseUrlEnv) : undefined));

  if (!base) throw new TemplateError("no_base_url");
  assertHostAllowed(base, manifest.id);
  return base.replace(/\/+$/, "");
}

/**
 * `Deno.env` in production; falls back to `process.env` so this file stays
 * importable under Vitest (`__tests__/lib/environment/probe-runner.test.ts`
 * loads it outside a Deno runtime).
 */
function readEnvVar(name: string): string | undefined {
  const denoEnv = (globalThis as { Deno?: { env: { get(name: string): string | undefined } } })
    .Deno?.env;
  if (denoEnv) return denoEnv.get(name);
  return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.[
    name
  ];
}
