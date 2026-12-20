import defaults from "../../../config/defaults.json";
import { isDesktopApp } from "#/utils/utils";

/** Most addresses one invite request accepts (the database enforces it too). */
export const MAX_INVITE_EMAILS = 50;

export const INVITE_ROUTE_PREFIX = "/invite/";

/**
 * Where a signed-out visitor was heading when the sign-in gate stopped them.
 * Only invitation links are remembered: an invitation is the one page a
 * brand-new person reaches before they have an account.
 */
export const POST_LOGIN_PATH_KEY = "neo-post-login-path";

/** Leaves out the characters an unquoted address cannot contain. */
const EMAIL_PATTERN =
  /^[^@\s<>()[\]\\",;:]+@[^@\s<>()[\]\\",;:]+\.[^@\s<>()[\]\\",;:]+$/;

export function isValidEmail(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length <= 254 && EMAIL_PATTERN.test(trimmed);
}

export interface ParsedInviteEmails {
  /** Lower-cased, de-duplicated, in the order typed. */
  valid: string[];
  /** Entries that are not email addresses, as typed. */
  invalid: string[];
}

/**
 * Splits what someone typed or pasted into the invite box. Accepts commas,
 * semicolons, spaces and new lines, and the `Name <address>` form mail
 * clients copy.
 */
export function parseInviteEmails(raw: string): ParsedInviteEmails {
  const valid: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();

  raw
    .split(/[\s,;]+/)
    .map((part) => part.trim().replace(/^<|>$/g, ""))
    .filter(Boolean)
    .forEach((part) => {
      const email = part.toLowerCase();
      if (seen.has(email)) return;
      seen.add(email);
      if (isValidEmail(email)) valid.push(email);
      // A display name ("Ada Lovelace <ada@x.com>") splits into words that
      // are not addresses; only something shaped like an address attempt is
      // worth reporting back.
      else if (email.includes("@")) invalid.push(part);
    });

  return { valid, invalid };
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The origin an invitation link should carry. Normally the page's own. The
 * desktop app in local mode serves its screens from this computer
 * (`localhost`), an address nobody else can open, so a link made there points
 * at the hosted app instead -- same database, same invitation.
 */
export function inviteLinkOrigin(
  location: { origin: string; hostname: string } | undefined = typeof window !==
  "undefined"
    ? window.location
    : undefined,
  desktop: boolean = isDesktopApp(),
): string {
  if (!location) return "";
  if (desktop && LOOPBACK_HOSTS.has(location.hostname)) {
    return defaults.desktop.remoteAppUrl.replace(/\/+$/, "");
  }
  return location.origin;
}

export function buildInviteLink(token: string, origin?: string): string {
  const base = origin ?? inviteLinkOrigin();
  return `${base}${INVITE_ROUTE_PREFIX}${encodeURIComponent(token)}`;
}

export function isInvitePath(pathname: string): boolean {
  return (
    pathname.startsWith(INVITE_ROUTE_PREFIX) &&
    pathname.length > INVITE_ROUTE_PREFIX.length
  );
}

/** Pages a signed-out visitor may land on; never worth returning to. */
const NO_RETURN_PATHS = new Set(["/", "/login", "/logout", "/reset-password"]);

/**
 * A path inside this app: starts with one "/", no protocol-relative "//"
 * and no backslash (browsers read "/\\host" as another origin).
 */
function isInAppPath(path: string): boolean {
  return (
    path.startsWith("/") &&
    !path.startsWith("//") &&
    !path.includes("\\") &&
    !NO_RETURN_PATHS.has(path.split(/[?#]/, 1)[0])
  );
}

/**
 * Remembers where a signed-out visitor was going (an invitation, a shared
 * conversation, a settings page) so sign-in takes them back there.
 */
export function rememberPostLoginPath(pathname: string, search = ""): void {
  const target = `${pathname}${search}`;
  if (!isInAppPath(target)) return;
  try {
    window.sessionStorage.setItem(POST_LOGIN_PATH_KEY, target);
  } catch {
    // Storage unavailable: the visitor lands on the home screen instead, and
    // an invitation still shows up in the app (it is addressed to the email).
  }
}

/** Returns the remembered in-app path once, then forgets it. */
export function consumePostLoginPath(): string | null {
  try {
    const stored = window.sessionStorage.getItem(POST_LOGIN_PATH_KEY);
    window.sessionStorage.removeItem(POST_LOGIN_PATH_KEY);
    return stored && isInAppPath(stored) ? stored : null;
  } catch {
    return null;
  }
}
