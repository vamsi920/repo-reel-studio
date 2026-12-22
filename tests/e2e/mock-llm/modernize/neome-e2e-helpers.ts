import { expect, type APIRequestContext } from "@playwright/test";
import { BACKEND_URL, SESSION_API_KEY } from "../utils/mock-llm-helpers";

/** Waits until the conversation has been idle for three readings in a row. */
export async function waitForAgentIdle(
  request: APIRequestContext,
  id: () => string | null,
) {
  let quiet = 0;
  await expect
    .poll(
      async () => {
        const cid = id();
        if (!cid) return 0;
        const res = await request.get(
          `${BACKEND_URL}/api/conversations/${cid}`,
          { headers: { "X-Session-API-Key": SESSION_API_KEY } },
        );
        const body = res.ok() ? await res.json() : null;
        const status = String(body?.execution_status ?? "").toLowerCase();
        quiet = status && status !== "running" ? quiet + 1 : 0;
        return quiet;
      },
      { timeout: 120_000, intervals: [1_000] },
    )
    .toBeGreaterThanOrEqual(3);
}
