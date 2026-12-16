import { supabase, isSupabaseConfigured } from "#/lib/data-platform/client";
import { ensureSupabaseSession } from "#/lib/data-platform/auth-bootstrap";
import { workspaceRepository } from "#/lib/data-platform/repositories/workspace-repository";
import {
  computeWorkspaceId,
  normalizeWorkspacePath,
} from "#/lib/workspace-memory";

const PERSONAL_ORG_NAME = "Personal";

/** Postgres: the statement was refused by row level security. */
const RLS_DENIED = "42501";

function logFailure(step: string, error: unknown): void {
  // failure was previously invisible (bare `return null`, no logging at
  // all), which is exactly why the org bootstrap silently never worked for
  // any user, real or anonymous, for this project's entire history.
  console.error(`[repository-identity] ${step} failed`, error);
}

function newOrgId(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `org-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

/** PostgREST: the function is not in the schema (a database not yet migrated). */
const RPC_NOT_FOUND = "PGRST202";

export type TeamRole = "owner" | "admin" | "member" | "viewer";

/** The team this browser is working in, as the database resolved it. */
export interface ActiveTeam {
  id: string;
  name: string;
  isPersonal: boolean;
  role: TeamRole;
}

let lastActiveTeam: { userId: string; team: ActiveTeam } | null = null;

/**
 * Asks the database which team the user is working in: the one they chose in
 * the team switcher while they still belong to it, otherwise their personal
 * team (created on first use). One call, decided server-side, so Edge
 * Functions -- which resolve the caller's team the same way -- always agree
 * with the browser.
 *
 * Returns `undefined` when the database has no such function yet, which is
 * the signal to fall back to the legacy bootstrap below.
 */
async function resolveActiveTeamRpc(
  userId: string,
): Promise<ActiveTeam | null | undefined> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc("resolve_active_team");
  if (error) {
    if (error.code === RPC_NOT_FOUND) return undefined;
    logFailure("resolve_active_team", error);
    return null;
  }
  const row = data as {
    id?: string;
    name?: string;
    is_personal?: boolean;
    role?: TeamRole;
  } | null;
  if (!row?.id) return null;
  const team: ActiveTeam = {
    id: row.id,
    name: row.name ?? PERSONAL_ORG_NAME,
    isPersonal: row.is_personal ?? false,
    role: row.role ?? "member",
  };
  lastActiveTeam = { userId, team };
  return team;
}

/**
 * Legacy bootstrap, used only against a database that predates
 * `resolve_active_team`: one org per browser session, created on first use
 * and reused after (an org row plus a self-join membership row, both allowed
 * by RLS).
 *
 * The org id is generated CLIENT-SIDE and inserted without `.select()`
 * deliberately: `orgs`' SELECT policy is `is_org_member(id)`, which can't be
 * satisfied until the `org_members` self-join row below exists. Chaining
 * `.select().single()` onto the insert makes Postgres enforce that SELECT
 * policy against the INSERT's own RETURNING clause as part of the same
 * statement -- a real, verified 42501 on every attempt.
 */
async function resolvePersonalOrgLegacy(
  userId: string,
): Promise<string | null> {
  if (!supabase) return null;

  // Ordered, not just `.limit(1)`: a browser that already ended up in more
  // than one org must resolve to the SAME org on every subsequent call.
  const { data: membership, error: membershipError } = await supabase
    .from("org_members")
    .select("org_id")
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (membershipError) {
    // A failed lookup is not "no org yet". Creating one here is exactly how
    // some accounts ended up owning a new "Personal" org every few days.
    logFailure("org_members lookup", membershipError);
    return null;
  }
  if (membership?.org_id) return membership.org_id as string;

  const orgId = newOrgId();
  const { error: orgError } = await supabase
    .from("orgs")
    .insert({ id: orgId, name: PERSONAL_ORG_NAME, created_by: userId });
  if (orgError) {
    logFailure("orgs insert", orgError);
    return null;
  }

  const { error: memberError } = await supabase
    .from("org_members")
    .insert({ org_id: orgId, user_id: userId, role: "owner" });
  // 23505 (unique violation) means a concurrent call already self-joined
  // this exact org -- benign, not a real failure. See ensureWorkspaceMembership
  // for why this must stay a plain insert, never `.upsert()`.
  if (memberError && memberError.code !== "23505") {
    logFailure("org_members self-join insert", memberError);
    return null;
  }

  return orgId;
}

async function resolvePersonalOrg(userId: string): Promise<string | null> {
  const team = await resolveActiveTeamRpc(userId);
  if (team === undefined) return resolvePersonalOrgLegacy(userId);
  return team?.id ?? null;
}

/**
 * In-flight org bootstrap for one user id. `resolveOrgId`,
 * `ensureWorkspaceAccess` and `resolvePersistenceIds` all run concurrently on
 * a cold page load; without this, each one sees "no membership yet" and
 * inserts its OWN client-generated org id, leaving the user in several orgs
 * at once. Since `orgScopedWorkspaceId` prefixes the workspace id with the
 * org id, that split means the same physical folder gets a different
 * workspace row per caller and previously persisted knowledge/codegraph rows
 * stop resolving after a reload. Cross-tab concurrency is still possible;
 * the ordered lookup above is what keeps that case converging on one org.
 */
let inFlightOrg: {
  userId: string;
  promise: Promise<string | null>;
} | null = null;

async function ensurePersonalOrg(userId: string): Promise<string | null> {
  if (!supabase) return null;
  if (inFlightOrg?.userId === userId) return inFlightOrg.promise;

  const promise = resolvePersonalOrg(userId);
  inFlightOrg = { userId, promise };
  try {
    return await promise;
  } finally {
    if (inFlightOrg?.promise === promise) inFlightOrg = null;
  }
}

/** One registration per user and folder; see `resolveRegisteredWorkspaceId`. */
const registrations = new Map<
  string,
  { promise: Promise<string | null>; failedAt: number | null }
>();

/** Test seam -- drops any in-flight org bootstrap so the next call re-queries. */
export function resetPersonalOrgBootstrap(): void {
  inFlightOrg = null;
  lastActiveTeam = null;
  registrations.clear();
}

/**
 * The team this browser is working in, with the caller's role in it. Null
 * when Supabase is not configured, there is no session, or the lookup failed.
 */
export async function resolveActiveTeam(): Promise<ActiveTeam | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  try {
    const userId = await ensureSupabaseSession();
    if (!userId) return null;
    const orgId = await ensurePersonalOrg(userId);
    if (!orgId) return null;
    if (lastActiveTeam?.userId === userId && lastActiveTeam.team.id === orgId) {
      return lastActiveTeam.team;
    }
    // Legacy database: the id is all there is to know.
    return {
      id: orgId,
      name: PERSONAL_ORG_NAME,
      isPersonal: true,
      role: "owner",
    };
  } catch (error) {
    logFailure("resolveActiveTeam", error);
    return null;
  }
}

/**
 * Resolves this browser's org, bootstrapping auth + org membership along the
 * way. `repositories`/`knowledge_generations`/`codegraph_snapshots` are all
 * ultimately gated by workspace membership (not org membership) for RLS
 * purposes, but resolving the org id needs no live conversation/workspace
 * context at all -- safe to call from a cold page load with nothing else
 * known yet.
 */
export async function resolveOrgId(): Promise<string | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  try {
    const userId = await ensureSupabaseSession();
    if (!userId) return null;
    return await ensurePersonalOrg(userId);
  } catch (error) {
    logFailure("resolveOrgId", error);
    return null;
  }
}

/**
 * Same resolution as `resolveOrgId`, but also reports whether the org
 * lookup itself failed (a real Supabase/auth-timing error, e.g. INC-8's
 * "no suitable key" PostgREST rejection) rather than the browser simply
 * having no session yet -- `resolveOrgId` can't tell these apart for
 * callers because `resolvePersonalOrg` already logs and returns `null` on
 * every one of its own failure paths without rejecting (every other caller
 * of `resolveOrgId` relies on exactly that "never throws" contract, so this
 * is an additive function rather than a behavior change to it). Once a real
 * `userId` is known, `ensurePersonalOrg` only ever resolves to `null` on
 * one of those failure paths -- there is no legitimate "no org" outcome
 * past that point. Used by the Environment > Connections page to show an
 * honest "can't check your connections right now" state instead of
 * silently rendering every provider as never-connected during the glitch.
 */
export async function resolveOrgIdWithStatus(): Promise<{
  orgId: string | null;
  hadError: boolean;
}> {
  if (!isSupabaseConfigured || !supabase) {
    return { orgId: null, hadError: false };
  }
  try {
    const userId = await ensureSupabaseSession();
    if (!userId) return { orgId: null, hadError: false };
    const orgId = await ensurePersonalOrg(userId);
    return { orgId, hadError: orgId === null };
  } catch (error) {
    logFailure("resolveOrgId", error);
    return { orgId: null, hadError: true };
  }
}

/** Owner recorded for a plain folder that has no hosted repository. */
const LOCAL_OWNER = "local";

/**
 * Read-only lookup -- does not create a `repositories` row. Used for cold
 * rehydration, where fabricating a row for a repo that was never actually
 * generated would be a pointless write on every page view.
 *
 * `localPath`, when known, disambiguates two different local folders that
 * share a basename (the `(org_id, owner, name)` key alone collides for
 * those). Pass it whenever a live snapshot is available. Cold rehydration
 * from a bare URL (`repositoryId` like `local/<name>@<branch>`) genuinely
 * doesn't carry the full local path, so `localPath` is omitted there --
 * falls back to the most recently generated match for that owner/name,
 * which is correct for the common single-folder case and only ambiguous
 * for the rarer same-basename-two-folders case (a real, accepted limitation
 * of this app's local-repo URL scheme, not something this lookup alone can
 * resolve).
 */
export async function findRepositoryUuid(
  orgId: string,
  owner: string,
  name: string,
  localPath?: string,
): Promise<string | null> {
  if (!supabase) return null;
  try {
    let query = supabase
      .from("repositories")
      .select("id")
      .eq("org_id", orgId)
      .eq("owner", owner)
      .eq("name", name);
    // Same rule as the write in `resolvePersistenceIds`: only local folders
    // carry a path, a hosted repository is stored with an empty one. Filtering
    // those by their checkout folder never matched, so every saved code graph
    // of a GitHub repository looked as if it had never been built.
    if (localPath && owner === LOCAL_OWNER) {
      query = query.eq("local_path", normalizeWorkspacePath(localPath));
    }
    const { data, error } = await query
      .order("created_at", { ascending: false })
      .limit(1);
    if (error) logFailure("repositories lookup", error);
    return (data?.[0]?.id as string | undefined) ?? null;
  } catch (error) {
    logFailure("findRepositoryUuid", error);
    return null;
  }
}

/**
 * `computeWorkspaceId(backendId, path)` is a PURE function of backend+path
 * -- by design, so Workspace Memory's local isolation boundary stays stable
 * (never change what that function returns). But this makes it a poor
 * primary key for the Supabase `workspaces` table specifically: the
 * AgentOps sidecar (`scripts/agentops/supabase-store.mjs`) independently
 * writes its own `workspaces` row for the exact same backend+path, under a
 * fixed system org (`DEFAULT_ORG_ID`) that no real signed-in user is ever a
 * member of. Confirmed live: every `workspaces` row in the project belonged
 * to that seed org, so this code's own upsert onto the SAME id always hit
 * the row's UPDATE path (not INSERT, since the row already existed) and
 * failed `has_workspace_role(id, 'admin')` for every real user, every time
 * -- a 100%-reproducing collision, not an edge case. Scoping the id by
 * `orgId` here (Supabase-identity use only) gives each org/user its own
 * distinct workspace row for the same physical path, with zero change to
 * `computeWorkspaceId` itself or anything outside this file.
 */
function orgScopedWorkspaceId(
  orgId: string,
  backendId: string,
  path: string,
): string | null {
  const base = computeWorkspaceId(backendId, path);
  return base ? `${orgId}_${base}` : null;
}

async function ensureWorkspaceMembership(
  userId: string,
  orgId: string,
  workspaceId: string,
  backendId: string,
  path: string,
  name?: string,
): Promise<boolean> {
  if (!supabase) return false;

  const { ok, error: workspaceError } =
    await workspaceRepository.ensureWorkspace({
      id: workspaceId,
      orgId,
      backendId,
      path,
      name,
    });
  if (!ok) {
    logFailure("workspaces upsert", workspaceError);
    return false;
  }

  // A PLAIN insert, never `.upsert()` -- directly reproduced and confirmed:
  // `workspace_members`' own SELECT policy (is_workspace_member(workspace_id))
  // is self-referential for a brand-new membership row, and Postgres's
  // `ON CONFLICT` conflict-detection (even `DO NOTHING`) needs to evaluate
  // that SELECT policy to check for an existing row -- which fails RLS
  // (42501) even when there is no actual conflict, since the row can't be
  // "seen" as existing OR not-existing while its own visibility depends on
  // itself. A plain insert has no such conflict-detection step; a genuine
  // repeat call instead raises a normal unique-violation (23505), which is
  // the real, correct signal for "already a member" and is treated as
  // success rather than logged as a failure.
  const { error } = await supabase
    .from("workspace_members")
    .insert({ workspace_id: workspaceId, user_id: userId, role: "owner" });
  if (!error || error.code === "23505") return true;

  // Refused: the workspace belongs to a teammate. That is not a failure --
  // a team's workspaces are reachable through team membership alone, with no
  // row here -- so ask the database whether this user can reach it.
  if (error.code === RLS_DENIED) {
    const { data: reachable, error: accessError } = await supabase.rpc(
      "is_workspace_member",
      { ws_id: workspaceId },
    );
    if (!accessError && reachable === true) return true;
  }
  logFailure("workspace_members insert", error);
  return false;
}

/** `localPath` disambiguates two different local folders sharing a
 * basename (e.g. the same repo cloned to two places) -- without it,
 * `(org_id, owner, name)` alone collides them into one row. Only set for
 * `owner === "local"`; GitHub-connected repos keep `local_path: ''` so they
 * still correctly dedupe to one row across workspaces. */
async function ensureRepositoryRow(
  orgId: string,
  owner: string,
  name: string,
  branch: string,
  localPath: string,
): Promise<string | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from("repositories")
    .upsert(
      {
        org_id: orgId,
        owner,
        name,
        default_branch: branch,
        local_path: localPath,
      },
      { onConflict: "org_id,owner,name,local_path" },
    )
    .select("id")
    .single();
  if (error || !data) {
    logFailure("repositories upsert", error);
    return null;
  }
  return data.id as string;
}

export interface WorkspaceAccessInput {
  backendId: string;
  path: string;
  name?: string;
}

/**
 * The identity bootstrap alone -- session + org + workspace + membership --
 * without `resolvePersistenceIds`'s repository-row step, which needs an
 * `owner`/`repo`/`branch` that a plain local workspace (no repository
 * generation involved) never has. Once this resolves `true`, every other
 * write gated by `is_workspace_member` for the registered workspace id -- `memory_records`, `activity_events`, `usage_events` -- starts
 * actually persisting instead of silently failing RLS with no session.
 */
export async function ensureWorkspaceAccess(
  input: WorkspaceAccessInput,
): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return false;
  try {
    const userId = await ensureSupabaseSession();
    if (!userId) return false;

    const orgId = await ensurePersonalOrg(userId);
    if (!orgId) return false;

    // The id every reader and writer uses (`registeredWorkspaceIdFor`).
    const workspaceId = orgScopedWorkspaceId(
      orgId,
      input.backendId,
      input.path,
    );
    if (!workspaceId) return false;

    return await ensureWorkspaceMembership(
      userId,
      orgId,
      workspaceId,
      input.backendId,
      input.path,
      input.name,
    );
  } catch (error) {
    logFailure("ensureWorkspaceAccess", error);
    return false;
  }
}

/** How long a failed registration is not tried again. */
const REGISTRATION_RETRY_MS = 60_000;

async function registerWorkspace(
  userId: string,
  input: { backendId: string; path: string },
): Promise<string | null> {
  const orgId = await ensurePersonalOrg(userId);
  if (!orgId) return null;
  const workspaceId = orgScopedWorkspaceId(orgId, input.backendId, input.path);
  if (!workspaceId) return null;
  const registered = await ensureWorkspaceMembership(
    userId,
    orgId,
    workspaceId,
    input.backendId,
    input.path,
  );
  return registered ? workspaceId : null;
}

/**
 * The id this folder is registered under in the database, registering it when
 * needed. Row level security only accepts rows for this id: the plain
 * `computeWorkspaceId` one usually belongs to the AgentOps collector's row in
 * another org (see `orgScopedWorkspaceId`).
 *
 * Safe to call on every update: a success is kept for the page load, callers
 * share one attempt, and a failure is not retried for a minute.
 */
export async function resolveRegisteredWorkspaceId(input: {
  backendId: string;
  path: string;
}): Promise<string | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  try {
    const userId = await ensureSupabaseSession();
    const localId = computeWorkspaceId(input.backendId, input.path);
    if (!userId || !localId) return null;

    const key = `${userId}:${localId}`;
    const known = registrations.get(key);
    if (
      known &&
      (known.failedAt === null ||
        Date.now() - known.failedAt < REGISTRATION_RETRY_MS)
    ) {
      return await known.promise;
    }

    const entry = {
      promise: registerWorkspace(userId, input).catch((error) => {
        logFailure("resolveRegisteredWorkspaceId", error);
        return null;
      }),
      failedAt: null as number | null,
    };
    registrations.set(key, entry);
    const registeredId = await entry.promise;
    if (!registeredId) entry.failedAt = Date.now();
    return registeredId;
  } catch (error) {
    logFailure("resolveRegisteredWorkspaceId", error);
    return null;
  }
}

/**
 * The same id for readers that only know the local one (the Usage page), and
 * without registering anything: reading must not create a workspace.
 */
export async function registeredWorkspaceIdFor(
  localWorkspaceId: string,
): Promise<string | null> {
  const orgId = await resolveOrgId();
  return orgId ? `${orgId}_${localWorkspaceId}` : null;
}

export interface PersistenceIds {
  workspaceId: string;
  repositoryUuid: string;
}

export interface PersistenceIdentityInput {
  owner: string;
  repo: string;
  branch: string;
  localPath: string;
  backendId: string;
}

/**
 * The full write-path resolver: session + org + workspace membership +
 * repository row (created if missing). Requires a live snapshot (backendId +
 * localPath), so only ever called right after a real generation/analysis
 * completes -- never from a cold page load. For read-only cold rehydration,
 * use `resolveOrgId` + `findRepositoryUuid` instead, which need neither.
 */
export async function resolvePersistenceIds(
  input: PersistenceIdentityInput,
): Promise<PersistenceIds | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  try {
    const userId = await ensureSupabaseSession();
    if (!userId) return null;

    const orgId = await ensurePersonalOrg(userId);
    if (!orgId) return null;

    const workspaceId = orgScopedWorkspaceId(
      orgId,
      input.backendId,
      input.localPath,
    );
    if (!workspaceId) return null;

    const memberOk = await ensureWorkspaceMembership(
      userId,
      orgId,
      workspaceId,
      input.backendId,
      input.localPath,
    );
    if (!memberOk) return null;

    const repositoryUuid = await ensureRepositoryRow(
      orgId,
      input.owner,
      input.repo,
      input.branch,
      input.owner === LOCAL_OWNER
        ? normalizeWorkspacePath(input.localPath)
        : "",
    );
    if (!repositoryUuid) return null;

    return { workspaceId, repositoryUuid };
  } catch (error) {
    logFailure("resolvePersistenceIds", error);
    return null;
  }
}
