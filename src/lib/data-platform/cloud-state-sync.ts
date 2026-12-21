import type { Mutate, StoreApi } from "zustand";
import { supabase } from "#/lib/data-platform/client";

/**
 * Keeps selected localStorage entries in `user_app_state`, so studio
 * projects, conversation metadata and the like follow the signed-in user
 * across browsers, localhost and production instead of living in one browser.
 *
 * localStorage stays the working copy (every store reads it synchronously).
 * A loop notices changed entries and upserts them; on sign-in and on start
 * the cloud copies are merged in. Records keyed by id (projects,
 * conversations) merge per entry, newer `updatedAt` wins, and an entry
 * deleted on one side is not brought back by the other.
 *
 * The local copies belong to one account (`OWNER_KEY`). Signing out uploads
 * and removes them; what could not be uploaded is set aside for its owner
 * when somebody else signs in, never shown to or uploaded for them.
 */
export const CLOUD_SYNCED_KEYS = [
  "openhands-test-studio",
  "openhands-synth-studio",
  "openhands-modernization-studio",
  "openhands-onboarding-studio",
  "openhands-agent-server-conversation-metadata",
  "pinned-conversations",
  "archived-conversations",
  "home-store",
  "openhands-kt-tutorial-scripts",
  "neodevex_workspace_memory_v1",
  "neodevex-bots",
  "neodevex-sidebar-layout",
] as const;

const TABLE = "user_app_state";
const BASE_PREFIX = "neodevex-cloud-sync-base:";
/** Id of the account the local copies belong to; absent before a sign-in. */
const OWNER_KEY = "neodevex-cloud-sync-owner";
const SET_ASIDE_PREFIX = "neodevex-cloud-sync-kept:";
const PUSH_INTERVAL_MS = 4000;
/** Signing out must not hang on a slow or missing connection. */
const SIGN_OUT_FLUSH_MS = 5000;
/** Rows above this are not pushed (a runaway store must not hit the DB). */
const MAX_VALUE_BYTES = 2_000_000;

type Json = Record<string, unknown>;

/** Ids present at the last sync, per record field (`""` = top level). */
type SyncBase = Record<string, string[]>;

const rehydrators = new Map<string, () => void>();
const resetters = new Map<string, () => void>();

/** Called when the local copy of `key` leaves this browser. */
export function onCloudSyncedReset(key: string, reset: () => void) {
  resetters.set(key, reset);
}

/**
 * Stores call this so a merged cloud copy reaches their in-memory state, and
 * so that state goes away with the account it belongs to.
 */
export function registerCloudSyncedStore<S, P>(
  key: string,
  store: Mutate<StoreApi<S>, [["zustand/persist", P]]>,
) {
  rehydrators.set(key, () => {
    store.persist.rehydrate();
  });
  onCloudSyncedReset(key, () => {
    const { storage } = store.persist.getOptions();
    // In memory only: saving the empty state would undo the removal.
    store.persist.setOptions({
      storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    });
    store.setState(store.getInitialState(), true);
    store.persist.setOptions({ storage });
  });
}

function isPlainObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A record whose every value is an object, e.g. `{ [projectId]: project }`. */
function isRecordOfObjects(value: unknown): value is Record<string, Json> {
  return (
    isPlainObject(value) &&
    Object.keys(value).length > 0 &&
    Object.values(value).every(isPlainObject)
  );
}

function stamp(entry: Json): string {
  const at =
    entry.updatedAt ??
    entry.updated_at ??
    entry.lastUpdated ??
    entry.supersededAt ??
    entry.createdAt;
  return typeof at === "string" ? at : "";
}

/**
 * Whether `item` replaces `seen`, the same list record from the other side.
 * Being replaced is final, and its time comes from the event, not the write:
 * it can carry no zone and sort before `createdAt`.
 */
function isNewer(item: Json, seen: Json): boolean {
  if (Boolean(item.supersededAt) !== Boolean(seen.supersededAt)) {
    return Boolean(item.supersededAt);
  }
  return stamp(item) > stamp(seen);
}

function mergeRecords(
  local: Record<string, Json>,
  remote: Record<string, Json>,
  baseIds: string[] | undefined,
  preferRemote: boolean,
): Record<string, Json> {
  const base = new Set(baseIds ?? []);
  const result: Record<string, Json> = {};
  for (const id of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    const l = local[id];
    const r = remote[id];
    if (l && r) {
      const ls = stamp(l);
      const rs = stamp(r);
      if (ls || rs) result[id] = rs > ls ? r : l;
      else result[id] = preferRemote ? r : l;
    } else if (l) {
      // Only here: new locally, or deleted remotely after the last sync.
      if (!base.has(id)) result[id] = l;
    } else if (r) {
      if (!base.has(id)) result[id] = r;
    }
  }
  return result;
}

function mergeState(
  local: Json,
  remote: Json,
  base: SyncBase,
  preferRemote: boolean,
  path = "",
): Json {
  const result: Json = { ...(preferRemote ? local : remote) };
  for (const field of new Set([
    ...Object.keys(local),
    ...Object.keys(remote),
  ])) {
    const l = local[field];
    const r = remote[field];
    const fieldPath = path ? `${path}.${field}` : field;
    if (
      (isRecordOfObjects(l) || isRecordOfObjects(r)) &&
      (l === undefined || isPlainObject(l)) &&
      (r === undefined || isPlainObject(r))
    ) {
      result[field] = mergeRecords(
        (l as Record<string, Json>) ?? {},
        (r as Record<string, Json>) ?? {},
        base[fieldPath],
        preferRemote,
      );
    } else if (
      Array.isArray(l) &&
      Array.isArray(r) &&
      [...l, ...r].every(
        (item) => isPlainObject(item) && typeof item.id === "string",
      )
    ) {
      // Lists of records with ids (workspace memory): one entry per id, the
      // newer copy wins, order of first appearance kept.
      const byId = new Map<string, Json>();
      for (const item of [...l, ...r] as Json[]) {
        const id = item.id as string;
        const seen = byId.get(id);
        if (!seen || isNewer(item, seen)) byId.set(id, item);
      }
      result[field] = [...byId.values()];
    } else if (Array.isArray(l) && Array.isArray(r)) {
      const seen = new Set<string>();
      result[field] = [...l, ...r].filter((item) => {
        const k = JSON.stringify(item);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    } else if (r === undefined) result[field] = l;
    else if (l === undefined) result[field] = r;
    else result[field] = preferRemote ? r : l;
  }
  return result;
}

/** Zustand persist envelopes keep the data under `state`. */
function body(value: Json): Json {
  return isPlainObject(value.state) ? value.state : value;
}

function withBody(envelope: Json, state: Json): Json {
  return isPlainObject(envelope.state) ? { ...envelope, state } : state;
}

/**
 * Merges a local and a cloud copy of one entry. `preferRemote` breaks ties
 * for plain values (the cloud copy is newer).
 */
export function mergeSyncedValue(
  local: Json | null,
  remote: Json | null,
  base: SyncBase,
  preferRemote: boolean,
): Json | null {
  if (!local) return remote;
  if (!remote) return local;
  const merged = mergeState(body(local), body(remote), base, preferRemote);
  const envelope = preferRemote ? remote : local;
  const version = Math.max(
    Number(local.version ?? 0),
    Number(remote.version ?? 0),
  );
  const out = withBody(envelope, merged);
  return isPlainObject(envelope.state) ? { ...out, version } : out;
}

/** Record ids of a value, per field path, to detect deletions next time. */
export function syncBaseOf(value: Json | null): SyncBase {
  const base: SyncBase = {};
  if (!value) return base;
  const state = body(value);
  for (const [field, v] of Object.entries(state)) {
    if (isRecordOfObjects(v)) base[field] = Object.keys(v);
  }
  return base;
}

function readLocal(key: string): Json | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function readBase(key: string): SyncBase {
  try {
    return JSON.parse(localStorage.getItem(BASE_PREFIX + key) ?? "{}");
  } catch {
    return {};
  }
}

function writeBase(key: string, value: Json | null) {
  try {
    localStorage.setItem(BASE_PREFIX + key, JSON.stringify(syncBaseOf(value)));
  } catch {
    // quota: the next sync recomputes it
  }
}

async function signedInUserId(): Promise<string | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  const user = data.session?.user;
  // Anonymous sessions get a new identity per browser; syncing them would
  // only hide the data from the real account.
  if (!user || user.is_anonymous) return null;
  return user.id;
}

const lastPushed = new Map<string, string>();
let pulling: Promise<void> | null = null;

/** Whether the signed-in account's cloud row holds this exact copy. */
function isUploaded(key: string): boolean {
  const raw = localStorage.getItem(key);
  return (
    raw !== null && raw.length <= MAX_VALUE_BYTES && raw === lastPushed.get(key)
  );
}

function removeLocal(key: string) {
  localStorage.removeItem(key);
  localStorage.removeItem(BASE_PREFIX + key);
  resetters.get(key)?.();
}

function moveItem(from: string, to: string) {
  const raw = localStorage.getItem(from);
  if (raw === null) return;
  // Removed first, so the move needs no room for a second copy.
  localStorage.removeItem(from);
  try {
    localStorage.setItem(to, raw);
  } catch (e) {
    console.warn("[cloud-sync] could not keep", from, e);
  }
}

/**
 * Makes the local copies `userId`'s before anything reads or uploads them for
 * that account. Another account's copies are set aside, and this account's
 * own come back. Copies without an owner were made before any sign-in and go
 * to whoever signs in first.
 */
function claimLocalState(userId: string) {
  const owner = localStorage.getItem(OWNER_KEY);
  if (owner === userId) return;
  if (owner) {
    const setAside = (id: string, key: string) =>
      `${SET_ASIDE_PREFIX}${id}:${key}`;
    for (const key of CLOUD_SYNCED_KEYS) {
      if (!isUploaded(key)) {
        moveItem(key, setAside(owner, key));
        moveItem(BASE_PREFIX + key, setAside(owner, BASE_PREFIX + key));
      }
      removeLocal(key);
    }
    for (const key of CLOUD_SYNCED_KEYS) {
      moveItem(setAside(userId, BASE_PREFIX + key), BASE_PREFIX + key);
      moveItem(setAside(userId, key), key);
      if (localStorage.getItem(key) !== null) rehydrators.get(key)?.();
    }
  }
  lastPushed.clear();
  // Never leave the previous owner's name on the new owner's data.
  localStorage.removeItem(OWNER_KEY);
  try {
    localStorage.setItem(OWNER_KEY, userId);
  } catch {
    // quota: claimed again on the next pull or push
  }
}

/** False once somebody signed out or switched account during a request. */
async function isStillFor(userId: string): Promise<boolean> {
  const owner = localStorage.getItem(OWNER_KEY);
  return (
    (owner === null || owner === userId) && (await signedInUserId()) === userId
  );
}

/** Merges every cloud copy into localStorage and rehydrates the stores. */
export function pullCloudState(): Promise<void> {
  if (!pulling) {
    let accountChanged = false;
    pulling = (async () => {
      const userId = await signedInUserId();
      if (!userId || !supabase) return;
      claimLocalState(userId);
      const { data, error } = await supabase
        .from(TABLE)
        .select("key, value, updated_at")
        .in("key", [...CLOUD_SYNCED_KEYS]);
      if (!(await isStillFor(userId))) {
        accountChanged = true;
        return;
      }
      if (error) {
        console.warn("[cloud-sync] pull failed", error.message);
        return;
      }
      const remoteByKey = new Map(
        (data ?? []).map((row) => [row.key as string, row.value as Json]),
      );
      for (const key of CLOUD_SYNCED_KEYS) {
        const remote = remoteByKey.get(key) ?? null;
        const local = readLocal(key);
        const merged = mergeSyncedValue(local, remote, readBase(key), true);
        const serialized = merged ? JSON.stringify(merged) : null;
        if (serialized && serialized !== localStorage.getItem(key)) {
          try {
            localStorage.setItem(key, serialized);
            rehydrators.get(key)?.();
          } catch (e) {
            console.warn("[cloud-sync] could not store", key, e);
          }
        }
        // What the cloud holds, not the merged result: a project deleted or
        // created just before a reload is not pushed yet, and a base that
        // already agreed with it made the next push undo that change.
        writeBase(key, remote);
        // Push next tick only if local holds something the cloud lacks.
        lastPushed.set(key, remote ? JSON.stringify(remote) : "");
      }
    })()
      .finally(() => {
        pulling = null;
      })
      .then(() => (accountChanged ? pullCloudState() : undefined));
  }
  return pulling;
}

/**
 * Pushes every entry that changed since it was last pushed, merged with the
 * current cloud copy first so another browser's newer projects survive.
 */
export async function pushCloudState(): Promise<void> {
  const userId = await signedInUserId();
  if (!userId || !supabase || pulling) return;
  if (localStorage.getItem(OWNER_KEY) !== userId) claimLocalState(userId);
  const changed = CLOUD_SYNCED_KEYS.filter((key) => {
    const raw = localStorage.getItem(key);
    if (!raw || raw === lastPushed.get(key)) return false;
    if (raw.length > MAX_VALUE_BYTES) {
      console.warn(`[cloud-sync] ${key} is ${raw.length} bytes; not synced`);
      lastPushed.set(key, raw);
      return false;
    }
    return true;
  });
  if (changed.length === 0) return;
  /** What each row was made from; edits made during the upsert go next time. */
  const sent = new Map<string, string>();
  const { data, error: readError } = await supabase
    .from(TABLE)
    .select("key, value")
    .in("key", changed);
  if (!(await isStillFor(userId))) return;
  if (readError) {
    console.warn("[cloud-sync] push read failed", readError.message);
    return;
  }
  const remoteByKey = new Map(
    (data ?? []).map((row) => [row.key as string, row.value as Json]),
  );
  const rows: {
    user_id: string;
    key: string;
    value: Json;
    updated_at: string;
  }[] = [];
  for (const key of changed) {
    const local = readLocal(key);
    if (!local) continue;
    const merged =
      mergeSyncedValue(
        local,
        remoteByKey.get(key) ?? null,
        readBase(key),
        false,
      ) ?? local;
    const serialized = JSON.stringify(merged);
    if (serialized !== localStorage.getItem(key)) {
      try {
        localStorage.setItem(key, serialized);
        rehydrators.get(key)?.();
      } catch {
        // keep pushing the merged copy even if this browser is out of quota
      }
    }
    sent.set(key, localStorage.getItem(key) ?? "");
    rows.push({
      user_id: userId,
      key,
      value: merged,
      updated_at: new Date().toISOString(),
    });
  }
  if (rows.length === 0) return;
  const { error } = await supabase.from(TABLE).upsert(rows);
  if (error) {
    console.warn("[cloud-sync] push failed", error.message);
    return;
  }
  for (const row of rows) {
    lastPushed.set(row.key, sent.get(row.key) ?? "");
    writeBase(row.key, row.value);
  }
}

/** Uploads what is still local, before the session that may do so ends. */
export async function flushCloudState(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    (async () => {
      await pulling;
      await pushCloudState();
    })().catch(() => {}),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, SIGN_OUT_FLUSH_MS);
    }),
  ]);
  clearTimeout(timer);
}

/**
 * After a sign-out: removes the copies the cloud also has. The others stay,
 * bound to their owner. Never call it with a live session, or the emptied
 * stores could be uploaded as deletions.
 */
export async function forgetUploadedState(): Promise<void> {
  if (await signedInUserId()) return;
  CLOUD_SYNCED_KEYS.filter(isUploaded).forEach(removeLocal);
}

/** Starts the pull-on-sign-in + periodic push loop. Returns a stop function. */
export function startCloudStateSync(): () => void {
  if (!supabase) return () => {};
  pullCloudState();
  const timer = setInterval(() => {
    pushCloudState().catch(() => {});
  }, PUSH_INTERVAL_MS);
  const flush = () => {
    pushCloudState().catch(() => {});
  };
  window.addEventListener("pagehide", flush);
  // Zustand keeps one in-memory copy per tab: a tab opened before a project
  // existed saved its stale, empty copy over the newer one on its next write
  // (Neo Test and Synth projects vanished that way). Reload a store whenever
  // another tab writes it.
  const synced = new Set<string>(CLOUD_SYNCED_KEYS);
  const onStorage = (event: StorageEvent) => {
    if (!event.key || !synced.has(event.key)) return;
    // Removed: the other tab signed out or switched account.
    const update = event.newValue === null ? resetters : rehydrators;
    update.get(event.key)?.();
  };
  window.addEventListener("storage", onStorage);
  const { data } = supabase.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_IN") {
      // At once, before the app is drawn for the new account.
      if (session && !session.user.is_anonymous) {
        claimLocalState(session.user.id);
      }
      lastPushed.clear();
      pullCloudState();
    }
  });
  return () => {
    clearInterval(timer);
    window.removeEventListener("pagehide", flush);
    window.removeEventListener("storage", onStorage);
    data.subscription.unsubscribe();
  };
}
