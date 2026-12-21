/**
 * Hosts the `rag` Edge Function refuses to fetch (its `BLOCKED_HOSTS`; keep
 * the two lists equal). Checked here as well so a refusal is immediate and
 * leaves nothing behind. The function stays the guard: it re-checks every
 * redirect, which the browser cannot see.
 */
const PRIVATE_HOSTS: RegExp[] = [
  /(^|\.)localhost$/i,
  /^127\./,
  /^0\./,
  /^169\.254\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /\.internal$/i,
  /\.local$/i,
  /^metadata(\.|$)/i,
  /^\[/,
];

/** The address as a web page URL, or null when it is not one. */
export function parseWebUrl(address: string): URL | null {
  const text = address.trim();
  if (!/^https?:\/\/\S+$/i.test(text)) return null;
  try {
    return new URL(text);
  } catch {
    return null;
  }
}

export function isPrivateUrl(address: string): boolean {
  // `localhost.` is the same name, fully qualified.
  const host = parseWebUrl(address)?.hostname.replace(/\.$/, "");
  return Boolean(host && PRIVATE_HOSTS.some((pattern) => pattern.test(host)));
}
