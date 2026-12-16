import { beforeEach, describe, expect, it } from "vitest";
import type { AppConversation } from "#/api/conversation-service/agent-server-conversation-service.types";
import {
  clearConversationListCache,
  readConversationListCache,
  writeConversationListCache,
} from "#/lib/conversation-list-cache";

const conversation = {
  id: "c1",
  title: "Fix the login page",
  created_at: "2026-12-16T10:00:00Z",
  updated_at: "2026-12-16T11:00:00Z",
  selected_repository: "acme/shop",
  selected_branch: "main",
  git_provider: "github",
  selected_workspace: "/code/shop",
  execution_status: "running",
  session_api_key: "secret-key",
  conversation_url: "http://localhost:1/api/conversations/c1",
} as unknown as AppConversation;

const ALICE = { backendId: "b1", orgId: null, owner: "alice" };

describe("conversation list cache", () => {
  beforeEach(() => localStorage.clear());

  it("gives the same user on the same backend their last list, without status", () => {
    writeConversationListCache(ALICE, [conversation]);

    expect(readConversationListCache(ALICE)?.pages[0].items[0]).toMatchObject({
      id: "c1",
      title: "Fix the login page",
      selected_workspace: "/code/shop",
      execution_status: null,
    });
  });

  it("never stores the session key or the conversation address", () => {
    writeConversationListCache(ALICE, [conversation]);

    const stored = JSON.stringify({ ...localStorage });
    expect(stored).toContain("Fix the login page");
    expect(stored).not.toContain("secret-key");
    expect(stored).not.toContain("http://localhost:1");
  });

  it.each([
    ["another user", { ...ALICE, owner: "bob" }],
    ["another backend", { ...ALICE, backendId: "b2" }],
    ["another team", { ...ALICE, orgId: "o2" }],
  ])("shows nothing to %s and forgets the list", (_who, scope) => {
    writeConversationListCache(ALICE, [conversation]);

    expect(readConversationListCache(scope)).toBeUndefined();
    expect(JSON.stringify({ ...localStorage })).not.toContain("login page");
  });

  it("forgets the list on clear and survives a damaged entry", () => {
    writeConversationListCache(ALICE, [conversation]);
    const key = Object.keys(localStorage)[0];
    clearConversationListCache();
    expect(readConversationListCache(ALICE)).toBeUndefined();

    localStorage.setItem(key, "{broken");
    expect(readConversationListCache(ALICE)).toBeUndefined();
  });
});
