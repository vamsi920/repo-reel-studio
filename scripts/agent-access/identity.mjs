/**
 * Proves who is calling the shared agent server.
 *
 * People: a Supabase access token, checked with Supabase itself so a signed
 * out, deleted or banned account stops working (a locally verified signature
 * would keep working until it expired). Browser elements that cannot send a
 * header (iframes, images): a short cookie signed here, good for reading
 * workspace files and nothing else.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import { OWNER_TENANT, isTenantId } from "./tenants.mjs";

export const WORKSPACE_COOKIE = "oh_workspace_session_key";
const WORKSPACE_COOKIE_SECONDS = 12 * 60 * 60;
const VERIFIED_FOR_MS = 60_000;
const REJECTED_FOR_MS = 10_000;
const MAX_CACHED = 5000;

export function safeEqual(a, b) {
  const digest = (value) => createHash("sha256").update(String(value)).digest();
  return timingSafeEqual(digest(a), digest(b));
}

const list = (value) =>
  (value ?? "")
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean);

/** The claims of a JWT, unverified: only used to skip obvious nonsense. */
function readClaims(token) {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

export class Identity {
  constructor({ env, fetchImpl = fetch, now = Date.now }) {
    this.url = (env.SUPABASE_URL ?? "").replace(/\/+$/, "");
    this.publishableKey = env.SUPABASE_PUBLISHABLE_KEY ?? "";
    this.owners = new Set(list(env.NEO_OWNER_EMAILS));
    // Empty means everyone who may have an account; an entry is an address or
    // a domain written as "@example.com".
    this.allowed = list(env.NEO_ACCESS_EMAILS);
    this.cookieSecret = env.NEO_COOKIE_SECRET ?? "";
    this.fetch = fetchImpl;
    this.now = now;
    this.cache = new Map();
  }

  get configured() {
    return Boolean(this.url && this.publishableKey && this.cookieSecret);
  }

  /**
   * `{ tenant, expiresAt }`, or `{ status, detail }` when refused. Never
   * includes the token in anything it returns or throws.
   */
  async verify(token) {
    const refused = { status: 401, detail: "Sign in to use Neo." };
    if (!token || token.length > 8192) return refused;
    const claims = readClaims(token);
    const expiresAt = Number(claims?.exp) * 1000;
    if (!(expiresAt > this.now())) return refused;

    const cacheKey = createHash("sha256").update(token).digest("hex");
    const cached = this.cache.get(cacheKey);
    if (cached && cached.until > this.now()) return cached.answer;

    // One question to Supabase however many requests arrive together.
    const answer = this.ask(token, expiresAt, refused);
    this.remember(cacheKey, answer, this.now() + REJECTED_FOR_MS);
    const result = await answer;
    if (result.status === 503) this.cache.delete(cacheKey);
    else if (result.tenant) {
      this.remember(
        cacheKey,
        result,
        Math.min(expiresAt, this.now() + VERIFIED_FOR_MS),
      );
    }
    return result;
  }

  remember(key, answer, until) {
    if (this.cache.size >= MAX_CACHED) {
      this.cache.delete(this.cache.keys().next().value);
    }
    this.cache.set(key, { answer, until });
  }

  async ask(token, expiresAt, refused) {
    let response;
    try {
      response = await this.fetch(`${this.url}/auth/v1/user`, {
        headers: {
          apikey: this.publishableKey,
          Authorization: `Bearer ${token}`,
        },
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      return { status: 503, detail: "Sign-in could not be checked." };
    }
    if (response.status >= 500 || response.status === 429) {
      return { status: 503, detail: "Sign-in could not be checked." };
    }
    if (!response.ok) return refused;
    const user = await response.json().catch(() => null);
    const confirmed = user?.email_confirmed_at ?? user?.confirmed_at;
    if (
      !user ||
      user.is_anonymous ||
      !user.email ||
      !confirmed ||
      !isTenantId(user.id)
    ) {
      return refused;
    }
    const email = user.email.toLowerCase();
    const isOwner = this.owners.has(email);
    if (
      !isOwner &&
      this.allowed.length > 0 &&
      !this.allowed.some((entry) =>
        entry.startsWith("@") ? email.endsWith(entry) : email === entry,
      )
    ) {
      return { status: 403, detail: "This account has no access to Neo." };
    }
    return { tenant: isOwner ? OWNER_TENANT : user.id, expiresAt };
  }

  sign(text) {
    return createHmac("sha256", this.cookieSecret)
      .update(text)
      .digest("base64url");
  }

  workspaceCookie(tenant) {
    const text = `${tenant}.${this.now() + WORKSPACE_COOKIE_SECONDS * 1000}`;
    return [
      `${WORKSPACE_COOKIE}=${text}.${this.sign(text)}`,
      `Max-Age=${WORKSPACE_COOKIE_SECONDS}`,
      "Path=/api/conversations",
      "HttpOnly",
      "Secure",
      "SameSite=None",
      "Partitioned",
    ].join("; ");
  }

  static clearedWorkspaceCookie() {
    return `${WORKSPACE_COOKIE}=; Max-Age=0; Path=/api/conversations; HttpOnly; Secure; SameSite=None; Partitioned`;
  }

  /** The tenant a workspace cookie was made for, or null. */
  tenantOfCookie(header) {
    for (const pair of (header ?? "").split(/;\s*/)) {
      if (pair.startsWith(`${WORKSPACE_COOKIE}=`)) {
        const value = pair.slice(WORKSPACE_COOKIE.length + 1);
        const [tenant, until, signature] = value.split(".");
        if (
          signature &&
          safeEqual(signature, this.sign(`${tenant}.${until}`)) &&
          Number(until) > this.now() &&
          isTenantId(tenant)
        ) {
          return tenant;
        }
      }
    }
    return null;
  }
}
