/**
 * Centralized query keys and cache configuration for TanStack Query.
 * Using constants ensures type safety and prevents typos.
 */

import { SettingsScope } from "#/types/settings";

export const QUERY_KEYS = {
  /** Web client configuration from the server */
  WEB_CLIENT_CONFIG: ["web-client-config"] as const,
  /** Same-origin OpenHands app cookie authentication status */
  MAIN_APP_COOKIE_AUTH: ["main-app-cookie-auth"] as const,
} as const;

export const SETTINGS_QUERY_KEYS = {
  all: ["settings"] as const,
  byScope: (scope: SettingsScope) => ["settings", scope] as const,
  personal: () => ["settings", "personal"] as const,
} as const;

export const ENVIRONMENT_QUERY_KEYS = {
  all: ["environment"] as const,
  orgId: () => ["environment", "org-id"] as const,
  profile: (orgId?: string) =>
    ["environment", "profile", orgId ?? null] as const,
  connections: (orgId?: string) =>
    ["environment", "connections", orgId ?? null] as const,
  connectionEvents: (orgId?: string) =>
    ["environment", "connection-events", orgId ?? null] as const,
  readiness: () => ["environment", "readiness"] as const,
  /** Prefix of every `checks` key. */
  allChecks: ["environment", "checks"] as const,
  checks: (orgId?: string, limit?: number) =>
    ["environment", "checks", orgId ?? null, limit ?? null] as const,
  tasks: (orgId?: string) => ["environment", "tasks", orgId ?? null] as const,
  session: (orgId?: string) =>
    ["environment", "onboarding-session", orgId ?? null] as const,
  companyProfile: (orgId?: string) =>
    ["environment", "company-profile", orgId ?? null] as const,
} as const;

/**
 * Supabase-authenticated third-party connection status. Neither carries a
 * user/org identity in the key itself -- callers that need to react to an
 * identity change (sign-in/out, one real user handing off to another in the
 * same tab) must invalidate these explicitly; see `useSupabaseSession`.
 */
export const GITHUB_CONNECTION_QUERY_KEY = ["github-connection"] as const;
export const JIRA_CONNECTION_QUERY_KEY = ["jira-connection"] as const;

/**
 * NeoDevX-authored automation pull requests. Same no-identity-in-key
 * contract as the two connection keys above -- see `useSupabaseSession`.
 */
export const NEODEVEX_PULL_REQUESTS_QUERY_KEY = [
  "neodevex-pull-requests",
] as const;

export const LLM_PROFILES_QUERY_KEYS = {
  all: ["llm-profiles"] as const,
} as const;

export const AGENT_PROFILES_QUERY_KEYS = {
  all: ["agent-profiles"] as const,
} as const;

/** Fail fast when older backends lack the profile endpoint. */
export const AGENT_PROFILES_RETRY_OPTIONS = {
  retry: false,
} as const;

export const LLM_SUBSCRIPTION_QUERY_KEYS = {
  all: ["llm-subscription"] as const,
  // Include backend identity to prevent cache pollution when switching
  // backends, matching LLM_PROFILES_QUERY_KEYS -- the OpenAI subscription
  // status/models are per-agent-server state (see
  // llm-subscription-service.ts's getAgentServerClientOptions() usage), not
  // global, so two local backends must not share a cache entry.
  openaiStatus: (
    backendId: string,
    orgId?: string | null,
    connectionRevision?: number,
  ) =>
    [
      "llm-subscription",
      "openai",
      "status",
      backendId,
      orgId ?? null,
      connectionRevision ?? 0,
    ] as const,
  openaiModels: (
    backendId: string,
    orgId?: string | null,
    connectionRevision?: number,
  ) =>
    [
      "llm-subscription",
      "openai",
      "models",
      backendId,
      orgId ?? null,
      connectionRevision ?? 0,
    ] as const,
} as const;

export const LOCAL_WORKSPACES_QUERY_KEYS = {
  all: ["local-workspaces"] as const,
} as const;

export const PLUGINS_QUERY_KEYS = {
  /** Dynamic marketplace catalog (used by `use-plugins-marketplace`). */
  marketplace: (backendId: string) =>
    ["plugins-marketplace", backendId] as const,
  /** Installed plugins from the local agent-server. */
  installed: (backendId: string) => ["plugins-installed", backendId] as const,
  /** Locally-discovered ambient plugins (used by `use-local-plugins`). */
  local: (backendId: string) => ["plugins-local", backendId] as const,
  /** One plugin file's content, shown in the plugin detail modal. */
  fileContent: (
    backendId: string,
    basePath: string | null,
    relativePath: string | null,
  ) => ["plugin-file-content", backendId, basePath, relativePath] as const,
} as const;

export const SKILLS_QUERY_KEYS = {
  all: (backendId: string) => ["skills", backendId] as const,
  byProjectDir: (backendId: string, projectDir?: string) =>
    ["skills", backendId, projectDir ?? null] as const,
} as const;

export const SETUP_QUERY_KEYS = {
  /** What the deployment supports. The same answer for every setup entry. */
  capabilities: () => ["setup-capabilities"] as const,
} as const;

export const APP_UPDATE_QUERY_KEYS = {
  /** Latest published @openhands/agent-canvas version (npm `latest` dist-tag). */
  latestVersion: ["agent-canvas-latest-version"] as const,
} as const;

/** Cache configuration shared across all config-related queries */
export const CONFIG_CACHE_OPTIONS = {
  staleTime: 1000 * 60 * 5, // 5 minutes
  gcTime: 1000 * 60 * 15, // 15 minutes
} as const;

export type QueryKeys = (typeof QUERY_KEYS)[keyof typeof QUERY_KEYS];

/** Team and workspace management (`src/hooks/query/use-teams.ts`). */
export const TEAM_QUERY_KEYS = {
  all: ["teams"] as const,
  active: () => ["teams", "active"] as const,
  mine: () => ["teams", "mine"] as const,
  myInvites: () => ["teams", "my-invites"] as const,
  invitePreview: (token: string) => ["teams", "invite-preview", token] as const,
  members: (teamId?: string) => ["teams", "members", teamId ?? null] as const,
  invites: (teamId?: string) => ["teams", "invites", teamId ?? null] as const,
  workspaces: (teamId?: string) =>
    ["teams", "workspaces", teamId ?? null] as const,
  workspaceMembers: (workspaceId?: string) =>
    ["teams", "workspace-members", workspaceId ?? null] as const,
  audit: (teamId?: string) => ["teams", "audit", teamId ?? null] as const,
} as const;
