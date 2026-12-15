import { getActiveBackend } from "#/api/backend-registry/active-store";
import { isLoopbackHost } from "#/utils/is-loopback-host";

/**
 * Agent-server event timestamps are the SDK's `datetime.now().isoformat()`:
 * naive (no zone) and in the SERVER's local zone. `new Date(naive)` reads
 * them as browser-local, which is only right when the agent-server runs on
 * the browser's own machine. A hosted agent-server (e.g. Fly) runs in UTC,
 * so its naive timestamps must be read as UTC or studio logs mix zones.
 */

/** Ends with `Z` or a `±HH:MM` / `±HHMM` / `±HH` offset after the time. */
const ZONED_TIMESTAMP = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;
/** A date with a time part: only those are "naive local" per ECMAScript. */
const DATE_TIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;

function activeBackendHost(): string {
  try {
    return getActiveBackend().backend.host;
  } catch {
    return "";
  }
}

export interface AgentServerTimestampOptions {
  /** Host of the agent-server that produced the timestamp; defaults to the active backend. */
  backendHost?: string;
}

/**
 * Parse an agent-server timestamp. A zoned ISO string is taken as-is; a naive
 * one is browser-local when the agent-server is on loopback (same machine,
 * same clock and zone) and UTC otherwise.
 */
export function parseAgentServerTimestamp(
  value: string,
  options: AgentServerTimestampOptions = {},
): Date {
  const text = value.trim();
  if (!DATE_TIME.test(text) || ZONED_TIMESTAMP.test(text)) {
    return new Date(text);
  }
  const host = options.backendHost ?? activeBackendHost();
  if (isLoopbackHost(host)) return new Date(text);
  // JS Date keeps milliseconds only; drop extra fractional digits first.
  const iso = text.replace(" ", "T").replace(/(\.\d{3})\d+$/, "$1");
  return new Date(`${iso}Z`);
}

/** Epoch ms of an agent-server timestamp (NaN when unparseable), for sorting. */
export function agentServerTimestampMs(
  value: string,
  options?: AgentServerTimestampOptions,
): number {
  return parseAgentServerTimestamp(value, options).getTime();
}

/** HH:MM:SS (24 h) in the viewer's local time, whatever produced the value. */
export function formatAgentServerClock(
  value: string,
  options?: AgentServerTimestampOptions,
): string {
  const date = parseAgentServerTimestamp(value, options);
  return Number.isNaN(date.getTime())
    ? value.slice(11, 19)
    : date.toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      });
}
