import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  mergeSyncedValue,
  syncBaseOf,
} from "#/lib/data-platform/cloud-state-sync";

/** The `user_app_state` table: key to stored value. */
const cloud = vi.hoisted(() => new Map<string, unknown>());

/** What the user does while a push is on its way. */
const duringUpsert = vi.hoisted(() => ({ run: null as (() => void) | null }));

vi.mock("#/lib/data-platform/client", () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: "user-1", is_anonymous: false } } },
      }),
    },
    from: () => ({
      select: () => ({
        in: async (_column: string, keys: string[]) => ({
          data: keys
            .filter((key) => cloud.has(key))
            .map((key) => ({ key, value: cloud.get(key) })),
          error: null,
        }),
      }),
      upsert: async (rows: { key: string; value: unknown }[]) => {
        duringUpsert.run?.();
        rows.forEach((row) => cloud.set(row.key, row.value));
        return { error: null };
      },
    }),
  },
}));

const project = (id: string, updatedAt: string, name = id) => ({
  id,
  name,
  updatedAt,
});

describe("cloud state merge", () => {
  it("keeps projects made in either browser and the newer copy of a shared one", () => {
    const local = {
      state: {
        projects: {
          a: project("a", "2026-11-05T10:00:00Z", "a-local"),
          b: project("b", "2026-11-05T09:00:00Z"),
        },
        activeProjectId: "b",
      },
      version: 2,
    };
    const remote = {
      state: {
        projects: {
          a: project("a", "2026-11-05T11:00:00Z", "a-remote"),
          c: project("c", "2026-11-05T08:00:00Z"),
        },
        activeProjectId: "c",
      },
      version: 2,
    };

    const merged = mergeSyncedValue(local, remote, {}, true) as typeof local;

    expect(Object.keys(merged.state.projects).sort()).toEqual(["a", "b", "c"]);
    expect(merged.state.projects.a.name).toBe("a-remote");
    expect(merged.state.activeProjectId).toBe("c");
    expect(merged.version).toBe(2);
  });

  it("does not bring back a project deleted after the last sync", () => {
    const synced = {
      state: { projects: { a: project("a", "1"), b: project("b", "1") } },
    };
    const base = syncBaseOf(synced);
    const localAfterDelete = { state: { projects: { a: project("a", "1") } } };

    const merged = mergeSyncedValue(localAfterDelete, synced, base, true) as {
      state: { projects: Record<string, unknown> };
    };

    expect(Object.keys(merged.state.projects)).toEqual(["a"]);
  });

  it("merges lists of records by id, keeping the newer copy (workspace memory)", () => {
    const merged = mergeSyncedValue(
      {
        ws1: [
          { id: "m1", createdAt: "1", supersededAt: null },
          { id: "m2", createdAt: "1", supersededAt: null },
        ],
      },
      {
        ws1: [
          { id: "m1", createdAt: "1", supersededAt: "2" },
          { id: "m3", createdAt: "3", supersededAt: null },
        ],
      },
      {},
      true,
    ) as Record<string, Array<{ id: string; supersededAt: string | null }>>;

    expect(merged.ws1.map((r) => r.id)).toEqual(["m1", "m2", "m3"]);
    expect(merged.ws1[0].supersededAt).toBe("2");
  });

  it("does not bring back a replaced memory whose event time has no zone", () => {
    // Event times are the server's local time; createdAt is UTC, so west of
    // UTC a record looks replaced hours before it was written.
    const active = {
      id: "m1",
      status: "active",
      createdAt: "2026-12-21T10:00:00.000Z",
      supersededAt: null,
    };
    const replaced = {
      ...active,
      status: "superseded",
      supersededAt: "2026-12-21T05:10:00.000000",
    };

    const merged = mergeSyncedValue(
      { ws1: [replaced] },
      { ws1: [active] },
      {},
      false,
    );

    expect(merged).toEqual({ ws1: [replaced] });
  });

  it("merges plain records such as conversation metadata", () => {
    const merged = mergeSyncedValue(
      { "conv-1": { selected_repository: "acme/app" } },
      { "conv-2": { selected_repository: "acme/api" } },
      {},
      true,
    );

    expect(Object.keys(merged ?? {}).sort()).toEqual(["conv-1", "conv-2"]);
  });
});

describe("a change made just before the page reloads", () => {
  const KEY = "openhands-test-studio";
  const stateOf = (...ids: string[]) => ({
    state: {
      projects: Object.fromEntries(ids.map((id) => [id, project(id, "1")])),
    },
    version: 1,
  });
  const idsIn = (value: unknown) =>
    Object.keys((value as ReturnType<typeof stateOf>).state.projects).sort();

  /** A fresh page: it pulls the cloud copy, then the loop pushes. */
  const loadPage = async () => {
    vi.resetModules();
    const sync = await import("#/lib/data-platform/cloud-state-sync");
    await sync.pullCloudState();
    await sync.pushCloudState();
  };

  beforeEach(async () => {
    localStorage.clear();
    cloud.clear();
    localStorage.setItem(KEY, JSON.stringify(stateOf("a", "b")));
    await loadPage();
  });

  it.each([
    { change: "keeps a deleted project deleted", ids: ["a"] },
    { change: "keeps a new project", ids: ["a", "b", "c"] },
  ])("$change", async ({ ids }) => {
    // The page goes away before the change was pushed.
    localStorage.setItem(KEY, JSON.stringify(stateOf(...ids)));

    await loadPage();

    expect(idsIn(JSON.parse(localStorage.getItem(KEY)!))).toEqual(ids);
    expect(idsIn(cloud.get(KEY))).toEqual(ids);
  });

  it("still sends a project created while the previous push was on its way", async () => {
    const sync = await import("#/lib/data-platform/cloud-state-sync");
    localStorage.setItem(KEY, JSON.stringify(stateOf("a", "b", "c")));
    duringUpsert.run = () => {
      duringUpsert.run = null;
      localStorage.setItem(KEY, JSON.stringify(stateOf("a", "b", "c", "d")));
    };

    await sync.pushCloudState();
    await sync.pushCloudState();

    expect(idsIn(cloud.get(KEY))).toEqual(["a", "b", "c", "d"]);
  });
});
