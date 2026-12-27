import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  dispatchLiveModernizationCall,
  replayMissedModernizationCalls,
} from "#/services/modernization-missed-calls";
import { handleModernizationControlAction } from "#/services/modernization-control";
import { MODERNIZATION_RESULT_PREFIX } from "#/constants/modernization-control";
import { useModernizationStudioStore } from "#/stores/modernization-studio-store";
import type { OpenHandsEvent } from "#/types/agent-server/core";
import { createCatchUpHistoryLoader } from "#/services/studio-catch-up-history";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";

vi.mock(
  "#/api/conversation-service/agent-server-conversation-service.api",
  () => ({
    default: { sendMessage: vi.fn().mockResolvedValue(undefined) },
  }),
);

// @spec BF-399 — calls made while the page was not listening are applied once.

const NOW = Date.parse("2026-12-22T17:00:00Z");
let counter = 0;
let conversation = "";

function at(secondsAgo: number): string {
  return new Date(NOW - secondsAgo * 1000).toISOString();
}

function call(
  id: string,
  command: string,
  payload: Record<string, unknown> | null,
  secondsAgo = 30,
): OpenHandsEvent {
  return {
    id,
    kind: "ActionEvent",
    source: "agent",
    timestamp: at(secondsAgo),
    tool_name: "modernization_control",
    tool_call_id: `tc-${id}`,
    thought: [],
    action: {
      kind: "ClientAction_modernization_control",
      command,
      payload,
    },
  } as unknown as OpenHandsEvent;
}

function userText(text: string): OpenHandsEvent {
  counter += 1;
  return {
    id: `msg-${counter}`,
    kind: "MessageEvent",
    source: "user",
    timestamp: at(10),
    llm_message: { role: "user", content: [{ type: "text", text }] },
  } as unknown as OpenHandsEvent;
}

function agentText(text: string): OpenHandsEvent {
  counter += 1;
  return {
    id: `msg-${counter}`,
    kind: "MessageEvent",
    source: "agent",
    timestamp: at(5),
    llm_message: { role: "assistant", content: [{ type: "text", text }] },
  } as unknown as OpenHandsEvent;
}

const studioReceipt = (payload: Record<string, unknown>) =>
  userText(`${MODERNIZATION_RESULT_PREFIX}${JSON.stringify(payload)}`);

const DISCOVERY = {
  components: [{ name: "UI", kind: "frontend", evidence: ["src/"] }],
};
const PLAN = {
  steps: [
    { id: "spec", phase: "specify", title: "Spec" },
    { id: "port", phase: "migrate", title: "Port" },
  ],
};

function seedProject(): string {
  const store = useModernizationStudioStore.getState();
  store.reset();
  const project = store.createProject({
    name: "legacy-shop",
    source: { kind: "repository", name: "acme/legacy-shop", branch: "main" },
  });
  store.setConversationId(project.id, conversation);
  return project.id;
}

/** Pages like the agent-server: newest first by insertion, with cursors. */
function cursorServer(history: OpenHandsEvent[], limit = 100) {
  return vi.fn(async (pageId: string | null) => {
    const end = pageId ? Number(pageId) : history.length;
    const start = Math.max(0, end - limit);
    return {
      items: history.slice(start, end),
      nextPageId: start > 0 ? String(start) : null,
    };
  });
}

async function replay(events: OpenHandsEvent[]) {
  const postResult = vi.fn();
  const replayed = await replayMissedModernizationCalls(events, {
    postResult,
    conversationId: conversation,
    now: () => NOW,
  });
  const receipts = postResult.mock.calls.map((c) =>
    JSON.parse(String(c[0]).slice(MODERNIZATION_RESULT_PREFIX.length)),
  );
  return { replayed, receipts };
}

describe("replayMissedModernizationCalls", () => {
  let projectId: string;
  beforeEach(() => {
    // Each test gets its own conversation: the dispatcher's per-tab dedupe
    // would otherwise carry over.
    counter += 1;
    conversation = `conv-missed-${counter}`;
    projectId = seedProject();
  });

  const plan = () =>
    useModernizationStudioStore.getState().projects[projectId].plan;

  it("applies calls made before the socket opened, in order, even after the agent moved on", async () => {
    const { replayed, receipts } = await replay([
      call("a1", "describe", null),
      call("a2", "record_discovery", DISCOVERY),
      call("a3", "set_plan", PLAN),
      agentText("The plan is ready. Click Start migration when you are."),
    ]);

    expect(replayed).toEqual(["a1", "a2", "a3"]);
    expect(plan().map((s) => s.id)).toEqual(["spec", "port"]);
    expect(receipts.map((r) => r.action_id)).toEqual(["a1", "a2", "a3"]);
    expect(receipts[2].status).toBe("ok");
  });

  it("replays only the call a reload cut off, and ignores the user's own card answers", async () => {
    // b1 was handled live before the reload.
    await handleModernizationControlAction(
      (
        call("b1", "record_discovery", DISCOVERY) as unknown as {
          action: never;
        }
      ).action,
      { postResult: vi.fn(), conversationId: conversation, actionId: "b1" },
    );
    const { replayed } = await replay([
      call("b1", "record_discovery", DISCOVERY),
      studioReceipt({ status: "ok", action_id: "b1" }),
      call("b2", "set_plan", PLAN),
      // The user answered a card afterwards: it answers no agent call.
      studioReceipt({ status: "answered", question_id: "q1" }),
      agentText("Working on it."),
    ]);

    expect(replayed).toEqual(["b2"]);
    expect(plan()).toHaveLength(2);
  });

  it("never re-answers an old conversation whose receipts carry no ids, old calls, or log lines", async () => {
    const { replayed, receipts } = await replay([
      call("c1", "record_discovery", DISCOVERY),
      studioReceipt({ status: "ok" }),
      call("c2", "set_plan", PLAN, 3600),
      call("c3", "log", { line: "building" }),
    ]);

    expect(replayed).toEqual([]);
    expect(receipts).toEqual([]);
    expect(plan()).toHaveLength(0);
  });

  it("runs each missed call once even when the live socket delivers it too", async () => {
    const events = [call("d1", "describe", null)];
    const live = vi.fn();
    await Promise.all([
      handleModernizationControlAction(
        (events[0] as unknown as { action: never }).action,
        {
          postResult: live,
          conversationId: conversation,
          actionId: "d1",
          actionAt: at(30),
          now: () => NOW,
        },
      ),
      replay(events),
    ]);
    const second = await replay(events);

    expect(live).toHaveBeenCalledTimes(1);
    expect(second.receipts).toEqual([]);
  });

  it("runs earlier missed calls before a live call, so a live set_plan is not refused", async () => {
    const discovery = call("e1", "record_discovery", DISCOVERY);
    const setPlan = call("e2", "set_plan", PLAN);
    const postResult = vi.fn();

    await dispatchLiveModernizationCall(setPlan, [discovery, setPlan], {
      postResult,
      conversationId: conversation,
      now: () => NOW,
    });

    expect(plan().map((s) => s.id)).toEqual(["spec", "port"]);
    const receipts = postResult.mock.calls.map((c) =>
      JSON.parse(String(c[0]).slice(MODERNIZATION_RESULT_PREFIX.length)),
    );
    expect(receipts.map((r) => [r.action_id, r.status])).toEqual([
      ["e1", "ok"],
      ["e2", "ok"],
    ]);
  });

  // @spec BF-560 — a tab frozen or closed for more than ten minutes.
  it("applies a call that got no receipt for over ten minutes and records its receipt without starting the agent", async () => {
    // f1 was handled live before the tab froze.
    await handleModernizationControlAction(
      (
        call("f1", "record_discovery", DISCOVERY) as unknown as {
          action: never;
        }
      ).action,
      { postResult: vi.fn(), conversationId: conversation, actionId: "f1" },
    );
    const send = vi.mocked(AgentServerConversationService.sendMessage);
    send.mockClear();
    const { replayed, receipts } = await replay([
      call("f1", "record_discovery", DISCOVERY, 40 * 60),
      studioReceipt({ status: "ok", action_id: "f1" }),
      // Made while the tab was frozen, 25 minutes ago: nobody answered it.
      call("f2", "set_plan", PLAN, 25 * 60),
      agentText("The plan is ready. Waiting for you."),
    ]);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));

    expect(replayed).toEqual(["f2"]);
    expect(plan().map((s) => s.id)).toEqual(["spec", "port"]);
    // Not through the normal poster, which would start the agent.
    expect(receipts).toEqual([]);
    const [, message, , options] = send.mock.calls[0];
    const text = (message as { content: Array<{ text: string }> }).content[0]
      .text;
    expect(
      JSON.parse(text.slice(MODERNIZATION_RESULT_PREFIX.length)),
    ).toMatchObject({ status: "ok", action_id: "f2" });
    expect(options).toEqual({ run: false });
  });

  // @spec BF-570 — away long enough that the newest 50 events hold no receipt.
  it("applies the plan the agent made early in a long absence when the page loads only the newest 50 events", async () => {
    await handleModernizationControlAction(
      (
        call("g1", "record_discovery", DISCOVERY) as unknown as {
          action: never;
        }
      ).action,
      { postResult: vi.fn(), conversationId: conversation, actionId: "g1" },
    );
    const terminal = (n: number, secondsAgo: number): OpenHandsEvent =>
      ({
        id: `t-${n}`,
        kind: "ObservationEvent",
        source: "environment",
        timestamp: at(secondsAgo),
        observation: { kind: "TerminalObservation", content: [] },
      }) as unknown as OpenHandsEvent;
    const history: OpenHandsEvent[] = [
      call("g1", "record_discovery", DISCOVERY, 40 * 60),
      {
        ...studioReceipt({ status: "ok", action_id: "g1" }),
        timestamp: at(39 * 60),
      },
      // Made after the tab closed, 30 minutes ago; then a long run of work.
      call("g2", "set_plan", PLAN, 30 * 60),
      ...Array.from({ length: 80 }, (_, n) => terminal(n, 29 * 60 - n * 10)),
    ];
    const tail = history.slice(-50);
    const searchPage = cursorServer(history);
    const load = createCatchUpHistoryLoader(
      MODERNIZATION_RESULT_PREFIX,
      searchPage,
      () => NOW,
    );

    const { replayed } = await replay(await load(tail));

    expect(replayed).toEqual(["g2"]);
    expect(plan().map((s) => s.id)).toEqual(["spec", "port"]);
    // A later catch-up on the same page reuses what was fetched.
    await load(tail);
    expect(searchPage).toHaveBeenCalledTimes(1);
  });

  // @spec BF-573 — a call the chat's timestamp paging skipped.
  it("applies a call missing from the loaded events because the update after it carries an earlier timestamp", async () => {
    await handleModernizationControlAction(
      (
        call("h1", "record_discovery", DISCOVERY) as unknown as {
          action: never;
        }
      ).action,
      { postResult: vi.fn(), conversationId: conversation, actionId: "h1" },
    );
    const plan2 = call("h2", "set_plan", PLAN, 60);
    // Written after the call, stamped a fraction of a millisecond before it.
    const stateUpdate = {
      id: "state-h2",
      kind: "ConversationStateUpdateEvent",
      source: "environment",
      timestamp: new Date(Date.parse(plan2.timestamp!) - 1).toISOString(),
    } as unknown as OpenHandsEvent;
    const history: OpenHandsEvent[] = [
      call("h1", "record_discovery", DISCOVERY, 120),
      {
        ...studioReceipt({ status: "ok", action_id: "h1" }),
        timestamp: at(110),
      },
      plan2,
      stateUpdate,
      agentText("The plan is ready."),
    ];
    // What "older than the oldest shown" paging gave the chat: no h2.
    const loaded = history.filter((e) => e.id !== "h2");
    const load = createCatchUpHistoryLoader(
      MODERNIZATION_RESULT_PREFIX,
      cursorServer(history),
      () => NOW,
    );

    const { replayed } = await replay(await load(loaded));

    expect(replayed).toEqual(["h2"]);
    expect(plan().map((s) => s.id)).toEqual(["spec", "port"]);
  });
});
