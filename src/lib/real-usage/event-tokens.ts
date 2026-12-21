import type { RealUsageEvent } from "./types";

/** Cached tokens are already part of the prompt count the runtime reports. */
export function eventTokenTotal(event: RealUsageEvent): number {
  return event.usage.promptTokens + event.usage.completionTokens;
}
