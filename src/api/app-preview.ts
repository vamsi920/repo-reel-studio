/**
 * Opens an app the agent started on the hosted server.
 *
 * The agent says `http://localhost:8765`, which in the visitor's browser is
 * their own computer. On the hosted server Neo asks the gateway for a private
 * link to that port instead (`scripts/agent-access/preview.mjs`). With a
 * backend on the visitor's own machine localhost links already work.
 */
import { USER_SESSION_MARKER, usesUserSessions } from "./agent-server-config";
import { getActiveBackend } from "./backend-registry/active-store";
import { isHostedBackend } from "./hosted-session";
import { isLoopbackHost } from "#/utils/is-loopback-host";
import { displayErrorToast } from "#/utils/custom-toast-handlers";
import i18n from "#/i18n";
import { I18nKey } from "#/i18n/declaration";

/** The app's port and path, or null when the link needs no help. */
export function hostedAppTarget(
  link: string,
): { port: number; path: string } | null {
  if (!usesUserSessions()) return null;
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(url.protocol)) return null;
  if (!isLoopbackHost(url.hostname) && url.hostname !== "0.0.0.0") return null;
  const { port } = url;
  if (!port || !isHostedBackend(getActiveBackend().backend.host)) return null;
  return {
    port: Number(port),
    path: `${url.pathname}${url.search}${url.hash}`,
  };
}

export async function openHostedApp(target: {
  port: number;
  path: string;
}): Promise<void> {
  // Opened before the request: a browser blocks a tab opened after one.
  const tab = window.open("about:blank", "_blank");
  if (tab) tab.opener = null;
  try {
    const { host } = getActiveBackend().backend;
    const response = await fetch(new URL("/api/neo-preview", host), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Session-API-Key": USER_SESSION_MARKER,
      },
      body: JSON.stringify(target),
    });
    if (response.status === 409) {
      throw new Error(
        i18n.t(I18nKey.BROWSER$APP_NOT_RUNNING, { port: target.port }),
      );
    }
    if (!response.ok) throw new Error(i18n.t(I18nKey.BROWSER$APP_NOT_OPENED));
    const { path } = (await response.json()) as { path: string };
    const link = new URL(path, host).href;
    if (tab) tab.location.replace(link);
    else window.location.assign(link);
  } catch (error) {
    tab?.close();
    displayErrorToast(
      error instanceof TypeError || !(error instanceof Error)
        ? i18n.t(I18nKey.BROWSER$APP_NOT_OPENED)
        : error.message,
    );
  }
}

/** Props that make an `<a>` open the agent's app; empty for other links. */
export function hostedAppLinkProps(link: string): {
  onClick?: (event: { preventDefault: () => void }) => void;
  onAuxClick?: (event: { button: number; preventDefault: () => void }) => void;
} {
  const target = hostedAppTarget(link);
  if (!target) return {};
  return {
    onClick: (event) => {
      event.preventDefault();
      void openHostedApp(target);
    },
    onAuxClick: (event) => {
      if (event.button !== 1) return;
      event.preventDefault();
      void openHostedApp(target);
    },
  };
}
