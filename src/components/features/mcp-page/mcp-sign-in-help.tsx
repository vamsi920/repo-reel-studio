import React from "react";
import { useTranslation } from "react-i18next";
import { I18nKey } from "#/i18n/declaration";
import McpService from "#/api/mcp-service/mcp-service.api";

/**
 * Shown while a tool's sign-in is open. Providers send the user back to an
 * address on the agent's own machine; when that is not this computer the last
 * page cannot load, though its address holds everything needed to finish.
 */
export function McpSignInHelp({ jobId, url }: { jobId: string; url: string }) {
  const { t } = useTranslation("openhands");
  const [address, setAddress] = React.useState("");
  const [state, setState] = React.useState<"idle" | "sending" | "failed">(
    "idle",
  );

  const finish = async () => {
    setState("sending");
    try {
      const status = await McpService.submitOAuthCallback(
        jobId,
        address.trim(),
      );
      // On success the waiting form sees it and closes this by itself.
      setState(status.status === "failed" ? "failed" : "sending");
    } catch {
      setState("failed");
    }
  };

  return (
    <div
      data-testid="mcp-sign-in-help"
      className="flex flex-col gap-2 rounded-lg border border-[var(--oh-border)] p-3 text-xs text-[var(--text-secondary)]"
    >
      <p>
        {t(I18nKey.MCP$SIGN_IN_WAITING)}{" "}
        <a href={url} target="_blank" rel="noreferrer" className="underline">
          {t(I18nKey.MCP$SIGN_IN_OPEN_AGAIN)}
        </a>
      </p>
      <label className="flex flex-col gap-1">
        {t(I18nKey.MCP$SIGN_IN_PASTE)}
        <span className="flex gap-2">
          <input
            data-testid="mcp-sign-in-address"
            type="url"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-[var(--border-color)] bg-transparent px-2 py-1 text-[var(--text-primary)]"
          />
          <button
            type="button"
            data-testid="mcp-sign-in-finish"
            disabled={!/^https?:\/\//.test(address.trim())}
            onClick={() => void finish()}
            className="ame-btn-secondary ame-btn-xs"
          >
            {t(I18nKey.MCP$SIGN_IN_FINISH)}
          </button>
        </span>
      </label>
      {state === "failed" ? (
        <p role="alert" className="text-red-500">
          {t(I18nKey.MCP$SIGN_IN_FAILED)}
        </p>
      ) : null}
    </div>
  );
}
