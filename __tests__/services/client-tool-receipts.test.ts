import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  OUTBOX_MIN_AGE_MS,
  deliverReceipt,
  flushReceiptOutbox,
} from "#/services/client-tool-receipts";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import type { OpenHandsEvent } from "#/types/agent-server/core";

vi.mock(
  "#/api/conversation-service/agent-server-conversation-service.api",
  () => ({ default: { sendMessage: vi.fn() } }),
);

// @spec BF-572 — a receipt in flight when the page closed is not lost.

const PREFIX = "[neome result] ";
const receipt = (actionId: string) =>
  `${PREFIX}${JSON.stringify({ status: "ok", step_id: "migrate", action_id: actionId })}`;
const asEvent = (text: string): OpenHandsEvent =>
  ({
    id: `m-${text.length}`,
    kind: "MessageEvent",
    source: "user",
    timestamp: "2026-12-27T06:00:00",
    llm_message: { role: "user", content: [{ type: "text", text }] },
  }) as unknown as OpenHandsEvent;

describe("receipt outbox", () => {
  const send = vi.mocked(AgentServerConversationService.sendMessage);
  beforeEach(() => {
    localStorage.clear();
    send.mockReset();
  });

  it("sends a receipt the closed page never delivered, without starting the agent, and only once", async () => {
    // The page closes while the request is in flight: it never settles.
    send.mockReturnValueOnce(new Promise(() => {}));
    void deliverReceipt("conv-1", receipt("call-1"));
    send.mockResolvedValue(undefined as never);
    const later = Date.now() + OUTBOX_MIN_AGE_MS + 1;

    const sent = await flushReceiptOutbox("conv-1", [], PREFIX, later);
    const again = await flushReceiptOutbox("conv-1", [], PREFIX, later);

    expect(sent).toBe(1);
    expect(again).toBe(0);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][3]).toEqual({ run: false });
  });

  it("drops a kept receipt that reached the conversation after all", async () => {
    send.mockReturnValueOnce(new Promise(() => {}));
    void deliverReceipt("conv-2", receipt("call-2"));
    const later = Date.now() + OUTBOX_MIN_AGE_MS + 1;

    const sent = await flushReceiptOutbox(
      "conv-2",
      [asEvent(receipt("call-2"))],
      PREFIX,
      later,
    );

    expect(sent).toBe(0);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
