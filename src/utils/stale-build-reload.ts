/**
 * A tab that stays open across a release still asks for the old build's files,
 * and each release removes them. React Router reloads the page for a missing
 * route file; everything loaded with React.lazy (terminal, dialogs, viewers)
 * crashed instead. Vite reports every failed on-demand load as
 * `vite:preloadError`: when the file is really gone, reload onto the new build.
 */

const RELOADED_AT_KEY = "neo-stale-build-reloaded-at";
/** One reload per window, so a broken release cannot loop the page. */
const RELOAD_WINDOW_MS = 60_000;
const ASSET_PATH = /\/assets\/[^\s"')]+/;

function missingAsset(error: unknown): string | null {
  const message = error instanceof Error ? error.message : String(error);
  const named = ASSET_PATH.exec(message)?.[0];
  if (named) return named;
  // Safari does not name the file. The page's own files share its fate.
  const own = document.querySelector<HTMLLinkElement>('link[href*="/assets/"]');
  return own?.getAttribute("href") ?? null;
}

async function isGone(asset: string): Promise<boolean> {
  try {
    const response = await fetch(asset, { method: "HEAD", cache: "no-store" });
    return response.status === 404;
  } catch {
    // Offline or blocked: the file may still be there, so keep the page.
    return false;
  }
}

function reloadedRecently(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOADED_AT_KEY) ?? 0);
    if (Date.now() - last < RELOAD_WINDOW_MS) return true;
    sessionStorage.setItem(RELOADED_AT_KEY, String(Date.now()));
    return false;
  } catch {
    // Without storage a loop could not be stopped, so do not start one.
    return true;
  }
}

export async function handlePreloadError(
  error: unknown,
  reload: () => void = () => window.location.reload(),
): Promise<void> {
  const asset = missingAsset(error);
  if (!asset || !(await isGone(asset))) return;
  if (!reloadedRecently()) reload();
}

export function installStaleBuildReload(): void {
  window.addEventListener("vite:preloadError", (event) => {
    void handlePreloadError(event.payload);
  });
}
