/**
 * Whether this page is being reloaded, closed or navigated away from.
 *
 * A request cut off by the page going away fails just like a request the
 * server refused. Code that reports failures to the agent must tell the two
 * apart: a Neo Test run started a moment before a reload was recorded as
 * "install_failed" and the agent was told the folder was not writable or not
 * a git checkout (seen on the local stack, 2026-12-27).
 *
 * `beforeunload` comes first, before the browser cuts off any request;
 * `pagehide` covers the cases without it. A page restored from the
 * back/forward cache is not leaving any more. A `beforeunload` another
 * handler cancelled leaves no trace, so the mark only counts for a few
 * seconds.
 */

export const PAGE_LEAVING_GRACE_MS = 10_000;

let leavingAt: number | null = null;

if (typeof window !== "undefined") {
  const mark = () => {
    leavingAt = Date.now();
  };
  window.addEventListener("beforeunload", mark);
  window.addEventListener("pagehide", mark);
  window.addEventListener("pageshow", () => {
    leavingAt = null;
  });
}

export function isPageLeaving(now: number = Date.now()): boolean {
  return leavingAt !== null && now - leavingAt < PAGE_LEAVING_GRACE_MS;
}
