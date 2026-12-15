import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  deleteConversationAndArchive,
  indexConversations,
  isConversationDeleted,
} from "#/lib/data-platform/conversation-archive";
import type { AppConversation } from "#/api/conversation-service/agent-server-conversation-service.types";

const db = vi.hoisted(() => ({
  signedIn: true,
  deleteError: null as { message: string } | null,
  calls: [] as string[],
}));

vi.mock("#/lib/data-platform/client", () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: { session: db.signedIn ? { user: { id: "user-1" } } : null },
      }),
    },
    from: (table: string) => ({
      delete: () => ({
        eq: async (_column: string, id: string) => {
          db.calls.push(`delete ${table} ${id}`);
          return { error: db.deleteError };
        },
      }),
      upsert: async (rows: { conversation_id: string }[]) => {
        db.calls.push(
          `save ${table} ${rows.map((row) => row.conversation_id).join()}`,
        );
        return { error: null };
      },
    }),
  },
}));

const chat = (id: string) =>
  ({ id, updated_at: "2026-12-15T10:00:00Z" }) as AppConversation;

describe("deleteConversationAndArchive", () => {
  beforeEach(() => {
    db.signedIn = true;
    db.deleteError = null;
    db.calls = [];
  });

  it("deletes the saved transcript before the chat and never saves it again", async () => {
    await deleteConversationAndArchive("gone", async () => {
      db.calls.push("delete original");
    });
    await indexConversations([chat("gone"), chat("kept")]);

    expect(db.calls).toEqual([
      "delete conversation_events gone",
      "delete conversation_index gone",
      "delete original",
      "save conversation_index kept",
    ]);
  });

  it("keeps the chat when its saved transcript could not be deleted", async () => {
    db.deleteError = { message: "offline" };
    const deleteOriginal = vi.fn();

    await expect(
      deleteConversationAndArchive("stuck", deleteOriginal),
    ).rejects.toThrow("offline");

    expect(deleteOriginal).not.toHaveBeenCalled();
    expect(isConversationDeleted("stuck")).toBe(false);
  });

  it("only deletes the chat when nobody is signed in", async () => {
    db.signedIn = false;
    const deleteOriginal = vi.fn();

    await deleteConversationAndArchive("local", deleteOriginal);

    expect(db.calls).toEqual([]);
    expect(deleteOriginal).toHaveBeenCalledOnce();
  });
});
