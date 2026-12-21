import type { MCPServerConfig } from "#/types/mcp-server";
import { REDACTED_MCP_SECRET_VALUE } from "#/utils/mcp-config";

/**
 * Minimum length for a config value to be treated as a redactable secret.
 * Shorter strings are too likely to collide with ordinary words in an
 * error message and would mangle it without hiding anything meaningful.
 */
const MIN_SECRET_LENGTH = 4;

const SECRETLIKE_NAME =
  /token|key|secret|auth|pass|pwd|credential|cookie|\bpat\b/i;

/** `--flag=value`, `NAME=value` or `Header: value`. */
const NAMED_ARGUMENT = /^([\w.-]+)(?:=|:\s+)([\s\S]+)$/;

/** A long run of letters and digits with nothing to say what it is. */
const OPAQUE_ARGUMENT =
  /^(?=[^\s]*\d)(?=[^\s]*[A-Za-z])[A-Za-z0-9_+=.~-]{16,}$/;

/** Words and numbers, as in `context-server-2025`: a name, not a key. */
const READABLE_SLUG = /^(?:[a-z]+|v?\d+)(?:[_.~-](?:[a-z]+|v?\d+))*$/i;

const AUTH_SCHEME = /^(?:Bearer|Basic|Token|ApiKey)\s+/i;

/**
 * Token shapes that may appear in backend error text even when the browser
 * never held the plaintext value (stored secrets round-trip encrypted and
 * are decrypted server-side, so a spawn/connect error can echo them back).
 */
const GENERIC_SECRET_PATTERNS: RegExp[] = [
  // GitHub personal access tokens (classic and fine-grained).
  /\bgh[pousr]_[A-Za-z0-9]{16,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  // Slack workspace tokens (xoxb-, xoxp-, xoxs-, ...).
  /\bxox[a-z](?:-[A-Za-z0-9]+)+/g,
  // Linear API keys.
  /\blin_api_[A-Za-z0-9]{10,}\b/g,
  // JWT-shaped values (three base64url segments starting with "eyJ").
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g,
];

// "Bearer <token>" keeps its prefix so the message stays readable.
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;

function addValue(values: Set<string>, value: unknown): void {
  if (typeof value !== "string") return;
  if (value.length < MIN_SECRET_LENGTH) return;
  if (value === REDACTED_MCP_SECRET_VALUE) return;
  values.add(value);
  // A server may repeat the token without the scheme in front of it.
  const token = value.replace(AUTH_SCHEME, "");
  if (token.length >= MIN_SECRET_LENGTH) values.add(token);
}

function addRecordValues(
  values: Set<string>,
  record: Record<string, unknown> | null | undefined,
): void {
  for (const value of Object.values(record ?? {})) {
    addValue(values, value);
  }
}

function addUrlSecrets(values: Set<string>, rawUrl: string | undefined): void {
  if (!rawUrl) return;
  try {
    const url = new URL(rawUrl);
    addValue(values, url.username);
    addValue(values, url.password);
    addValue(values, decodeURIComponent(url.username));
    addValue(values, decodeURIComponent(url.password));
    url.searchParams.forEach((value, name) => {
      if (!SECRETLIKE_NAME.test(name)) return;
      addValue(values, value);
      addValue(values, encodeURIComponent(value));
    });
    // Hosted servers (Zapier, Composio, ...) put the key in the address.
    url.pathname.split("/").forEach((segment) => {
      const decoded = decodeURIComponent(segment);
      if (!OPAQUE_ARGUMENT.test(decoded) || READABLE_SLUG.test(decoded)) return;
      addValue(values, segment);
      addValue(values, decoded);
    });
  } catch {
    // Not a parseable URL — nothing to collect.
  }
}

/**
 * Arguments are free text, so only those that carry a secret by their name or
 * look are collected: masking every one would hide the package and the paths
 * the message is about.
 */
function addArgumentSecrets(values: Set<string>, args: string[] = []): void {
  args.forEach((arg, index) => {
    const flag = args[index - 1] ?? "";
    const [, name = "", value = ""] = NAMED_ARGUMENT.exec(arg) ?? [];
    if (SECRETLIKE_NAME.test(name)) addValue(values, value);
    else if (
      !arg.startsWith("-") &&
      ((/^--?[\w-]+$/.test(flag) && SECRETLIKE_NAME.test(flag)) ||
        OPAQUE_ARGUMENT.test(arg))
    ) {
      addValue(values, arg);
    }
    addUrlSecrets(values, value.includes("://") ? value : arg);
  });
}

function addAuthSecrets(
  values: Set<string>,
  auth: MCPServerConfig["auth"],
): void {
  if (!auth) return;
  switch (auth.strategy) {
    case "api_key":
    case "bearer":
      addValue(values, auth.value);
      break;
    case "basic":
      addValue(values, auth.username);
      addValue(values, auth.password);
      break;
    case "header":
      addRecordValues(values, auth.headers);
      break;
    case "oauth2":
      addValue(values, auth.authentication?.client_secret);
      addRecordValues(values, auth.state?.tokens);
      break;
    default:
      break;
  }
}

/**
 * Collect every secret VALUE a server config may carry, longest first so
 * replacing a shorter secret can never split a longer one that contains it.
 */
export function collectMcpSecretValues(server: MCPServerConfig): string[] {
  const values = new Set<string>();
  addRecordValues(values, server.env);
  addRecordValues(values, server.headers);
  addAuthSecrets(values, server.auth);
  addUrlSecrets(values, server.url);
  addArgumentSecrets(values, server.args);
  return [...values].sort((a, b) => b.length - a.length);
}

/**
 * Scrub secrets from MCP test/probe error text before it is displayed.
 * Replaces every known secret value from the given server config(s), then
 * applies generic token patterns as a safety net for plaintext the browser
 * never saw (e.g. values decrypted server-side and echoed in an error).
 */
export function redactMcpSecrets(
  text: string,
  ...servers: (MCPServerConfig | undefined)[]
): string {
  if (!text) return text;
  let redacted = text;
  for (const server of servers) {
    if (!server) continue;
    for (const value of collectMcpSecretValues(server)) {
      redacted = redacted.split(value).join(REDACTED_MCP_SECRET_VALUE);
    }
  }
  redacted = redacted.replace(
    BEARER_PATTERN,
    `Bearer ${REDACTED_MCP_SECRET_VALUE}`,
  );
  for (const pattern of GENERIC_SECRET_PATTERNS) {
    redacted = redacted.replace(pattern, REDACTED_MCP_SECRET_VALUE);
  }
  return redacted;
}
