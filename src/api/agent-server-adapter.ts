import { ACP_SETTINGS_KEYS } from "@openhands/typescript-client";
import { ServerClient } from "@openhands/typescript-client/clients";
import { DEFAULT_SETTINGS } from "#/services/settings";
import { BOT_TOOLS_MARKETPLACE, botToolsFolder } from "#/lib/bots/access";
import { ExecutionStatus } from "#/types/agent-server/core";
import { AgentKind, Settings, SettingsValue } from "#/types/settings";
import { SUPPORTED_SKILLS_CATALOG } from "#/utils/skills-catalog";
import { stripBidiOverrides } from "#/utils/strip-bidi-overrides";
import {
  getAcpPreferredDefaultModel,
  getAcpProvider,
  resolveEffectiveAcpModel,
} from "#/constants/acp-providers";
import { getAgentServerClientOptions } from "./agent-server-client-options";
import {
  getCachedAgentServerInfo,
  isAgentServerToolAvailable,
} from "./agent-server-compatibility";
import {
  computeWorkspaceId,
  WorkspaceContextService,
} from "#/lib/workspace-memory";
import {
  getAgentServerWorkingDir,
  usesUserSessions,
} from "./agent-server-config";
import {
  getActiveBackend,
  getEffectiveLocalBackend,
} from "./backend-registry/active-store";
import { buildAuthHeaders } from "./backend-registry/auth";
import {
  GetHooksResponse,
  PluginSpec,
  AppConversation,
  AppConversationPage,
  SandboxStatus,
} from "./conversation-service/agent-server-conversation-service.types";
import SettingsService from "./settings-service/settings-service.api";
import { getStoredConversationMetadata } from "./conversation-metadata-store";
import {
  buildKnowledgeSystemSuffix,
  findKnowledgeForConversation,
} from "#/lib/knowledge/kt-agent-context";
import LLMSubscriptionService from "./llm-subscription-service";
import {
  compactSkillDescription,
  LAYMAN_OUTPUT_STYLE,
} from "#/lib/layman/token-saver";
import { lookupModelCapabilities } from "#/lib/model-routing/catalog";
import { AGENT_IDENTITY, AGENT_WORKING_RULES } from "#/lib/agent/working-rules";
import { withoutNeoRea } from "#/lib/modernization/rea-server";
import {
  LLM_AUTH_TYPE_SUBSCRIPTION,
  OPENAI_SUBSCRIPTION_VENDOR,
  isSubscriptionLlmConfig,
} from "#/constants/llm-subscription";
import {
  CANVAS_UI_CLIENT_TOOL,
  CANVAS_UI_CLIENT_TOOL_NAME,
  LEGACY_CANVAS_UI_TOOL_NAME,
  type ClientToolSpec,
} from "./canvas-ui-client-tool";
import {
  ONBOARDING_CONTROL_CLIENT_TOOL,
  ONBOARDING_CONTROL_TOOL_NAME,
} from "./onboarding-control-client-tool";
import {
  MODERNIZATION_CONTROL_CLIENT_TOOL,
  MODERNIZATION_CONTROL_TOOL_NAME,
} from "./modernization-control-client-tool";
import {
  SYNTH_CONTROL_CLIENT_TOOL,
  SYNTH_CONTROL_TOOL_NAME,
} from "./synth-control-client-tool";
import {
  TEST_CONTROL_CLIENT_TOOL,
  TEST_CONTROL_TOOL_NAME,
} from "./test-control-client-tool";
import {
  BOT_CONTROL_CLIENT_TOOL,
  BOT_CONTROL_TOOL_NAME,
} from "./bot-control-client-tool";
import {
  LAUNCH_CHILD_CONVERSATION_CLIENT_TOOL,
  LAUNCH_CHILD_CONVERSATION_TOOL_NAME,
} from "./launch-child-conversation-client-tool";

export type StudioClientToolName =
  | typeof ONBOARDING_CONTROL_TOOL_NAME
  | typeof MODERNIZATION_CONTROL_TOOL_NAME
  | typeof SYNTH_CONTROL_TOOL_NAME
  | typeof TEST_CONTROL_TOOL_NAME
  | typeof BOT_CONTROL_TOOL_NAME;

const STUDIO_CLIENT_TOOLS: Record<StudioClientToolName, ClientToolSpec> = {
  [ONBOARDING_CONTROL_TOOL_NAME]: ONBOARDING_CONTROL_CLIENT_TOOL,
  [MODERNIZATION_CONTROL_TOOL_NAME]: MODERNIZATION_CONTROL_CLIENT_TOOL,
  [SYNTH_CONTROL_TOOL_NAME]: SYNTH_CONTROL_CLIENT_TOOL,
  [TEST_CONTROL_TOOL_NAME]: TEST_CONTROL_CLIENT_TOOL,
  [BOT_CONTROL_TOOL_NAME]: BOT_CONTROL_CLIENT_TOOL,
};

export interface DirectConversationInfo {
  id: string;
  title?: string | null;
  created_at: string;
  updated_at: string;
  execution_status?: string | null;
  /** Cloud-only sandbox lifecycle state. Omitted / null for local agent-server conversations. */
  sandbox_status?: string | null;
  metrics?: {
    accumulated_cost?: number | null;
    max_budget_per_task?: number | null;
    accumulated_token_usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
      cache_read_tokens?: number;
      cache_write_tokens?: number;
      context_window?: number;
      per_turn_token?: number;
    } | null;
  } | null;
  agent?: {
    /**
     * Pydantic discriminator from the SDK union: ``"ACPAgent"`` for ACP CLI
     * subprocesses (model lives on the subprocess via ``acp_model``),
     * ``"Agent"`` for direct litellm. Read by {@link toAppConversation}.
     */
    kind?: string | null;
    acp_model?: string | null;
    /**
     * ACP CLI identity (``claude-code`` / ``codex`` / ``gemini-cli``) from the
     * SDK's ``ACPAgent.acp_server`` (#3692). Preferred fallback when the
     * ``acpserver`` tag is absent — e.g. a profile launch doesn't stamp the tag
     * client-side and the server may not repopulate it. Read by {@link toAppConversation}.
     */
    acp_server?: string | null;
    llm?: {
      model?: string | null;
    } | null;
  } | null;
  current_model_id?: string | null;
  current_model_name?: string | null;
  workspace?: {
    working_dir?: string | null;
  } | null;
  /**
   * Arbitrary string-keyed conversation tags surfaced by the agent-server
   * (see ``ConversationInfo.tags``). Canvas only consumes one key today —
   * ``ACP_SERVER_TAG_KEY`` ("acpserver") — but the field is typed as a
   * generic record so future readers don't need another wire-shape change.
   * Keys are constrained to ``^[a-z0-9]+$`` by the agent-server validator;
   * values are opaque strings.
   */
  tags?: Record<string, string> | null;
  launched_agent_profile?: {
    agent_profile_id: string;
    revision: number;
  } | null;
}

const DEFAULT_TOOL_NAMES = ["terminal", "file_editor", "task_tracker"];
const BROWSER_TOOL_SET_NAME = "browser_tool_set";
const TASK_TOOL_SET_NAME = "task_tool_set";
/** A bot's schedules go through its command, which the user approves. */
const BOT_SCHEDULE_ROUTE = `the "schedule" command of ${BOT_CONTROL_TOOL_NAME}`;

function browserToolsEnabled() {
  return import.meta.env.VITE_ENABLE_BROWSER_TOOLS !== "false";
}

/**
 * Shape of the runtime services info served by Agent Canvas backends in
 * `/server_info.runtime_services`. All URLs are written from the agent's point of
 * view, not the browser's. The block is rendered into the agent's system prompt
 * via `AgentContext.system_message_suffix` so the agent knows what's reachable
 * from inside its sandbox without having to probe.
 */
export interface RuntimeServicesInfo {
  mode?: string;
  agent_host_alias?: string;
  services?: {
    agent_server?: { description?: string; url_from_agent?: string };
    ingress?: { description?: string; url_from_agent?: string };
    frontend?: {
      kind?: "vite" | "static";
      description?: string;
      url_from_agent?: string;
    };
    // `vite` is the legacy key name for the frontend entry, accepted for
    // one release while older dev-stack launchers may still emit it.
    vite?: { description?: string; url_from_agent?: string };
    automation?: {
      description?: string;
      url_from_agent?: string;
      api_prefix?: string;
      docs_url?: string;
      openapi_url?: string;
      auth_env_var?: string;
    };
  };
}

export function parseRuntimeServicesInfo(
  value: unknown,
): RuntimeServicesInfo | null {
  if (typeof value === "string") {
    const raw = value.trim();
    if (!raw) return null;
    try {
      return parseRuntimeServicesInfo(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const parsed = value as RuntimeServicesInfo;
  if (!parsed.services || typeof parsed.services !== "object") return null;
  return parsed;
}

export async function fetchBackendRuntimeServicesInfo(): Promise<RuntimeServicesInfo | null> {
  let clientOptions: ReturnType<typeof getAgentServerClientOptions>;
  try {
    clientOptions = getAgentServerClientOptions({ timeout: 3000 });
  } catch {
    return null;
  }

  const cached = parseRuntimeServicesInfo(
    getCachedAgentServerInfo({ host: clientOptions.host })?.runtime_services,
  );
  if (cached) return cached;

  try {
    const serverInfo = await new ServerClient(clientOptions).getServerInfo();
    return parseRuntimeServicesInfo(
      (serverInfo as { runtime_services?: unknown }).runtime_services,
    );
  } catch {
    return null;
  }
}

/**
 * Return the deployment mode from the runtime services info, e.g. "docker",
 * "dev:automation", etc. Returns `null` when no runtime info is supplied.
 */
export function getDeploymentMode(
  runtimeServicesInfo?: RuntimeServicesInfo | null,
): string | null {
  return runtimeServicesInfo?.mode ?? null;
}

/**
 * Render the runtime services info into a markdown block suitable for
 * appending to the system prompt via `AgentContext.system_message_suffix`.
 *
 * Returns `undefined` when no runtime info is available, so callers can safely
 * omit the field when the selected backend does not advertise runtime services.
 */
function browserTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/**
 * How to turn "every weekday at 9am, do X" into a real NeoDevX automation.
 *
 * Benchmarked against Devin (case-studies/automations, scenario A7): asked
 * to "create an automation" from one sentence, the chat agent knew only that
 * an automation backend existed and wrote a GitHub Actions workflow file
 * instead -- nothing was scheduled in the product. The cloud-only
 * openhands-automation skill is filtered out locally, so this block is the
 * agent's only guide. The delivery contract is added to the prompt by the
 * GitHub event bridge, so the agent writes only the task itself.
 */
function automationCreationRecipe(automation: {
  url_from_agent?: string;
  api_prefix?: string;
  auth_env_var?: string;
}): string[] {
  const base = `${automation.url_from_agent}${automation.api_prefix ?? "/api/automation"}`;
  const authHeader = `X-Session-API-Key: $${automation.auth_env_var ?? "OPENHANDS_AUTOMATION_API_KEY"}`;
  const timeZone = browserTimeZone();
  return [
    "    Creating automations: user wants anything recurring, scheduled or",
    '    GitHub-triggered ("every weekday", "when an issue is opened", "when CI',
    '    fails") = create NeoDevX automation here. Never GitHub Actions workflow,',
    "    crontab or sleep loop unless user names it.",
    `      curl -sS -X POST ${base}/v1/preset/prompt \\`,
    `        -H '${authHeader}' -H 'content-type: application/json' -d '{`,
    '          "name": "<short name>", "enabled": true,',
    '          "prompt": "<what the agent must do on every run, self-contained>",',
    '          "repos": [{"url": "https://github.com/<owner>/<repo>", "provider": "github"}],',
    `          "trigger": {"type": "cron", "schedule": "<5-field cron, e.g. 0 9 * * 1-5>", "timezone": "${timeZone ?? "<IANA time zone>"}"}}'`,
    '    GitHub trigger: "trigger": {"type": "event", "source": "github",',
    '      "on": "issues.opened" | "issue_comment.created" | "pull_request.opened" | "push"}.',
    '    Failed CI: {"type": "event", "source": "github-ci", "on": "workflow_run.failure"}.',
    ...(timeZone
      ? [`    User time zone: ${timeZone} (schedules use it).`]
      : []),
    `    Confirm with GET ${base}/v1/<id>; tell user name, schedule in words,`,
    "    repository, and that it shows on the Automations page.",
  ];
}

export function buildRuntimeServicesSystemSuffix(
  runtimeServicesInfo?: RuntimeServicesInfo | null,
  /** The studio command that owns schedules, when the agent must use it. */
  schedulesVia: string | null = null,
): string | undefined {
  const info = parseRuntimeServicesInfo(runtimeServicesInfo);
  if (!info?.services) return undefined;

  const lines: string[] = [];
  lines.push("<RUNTIME_SERVICES>");
  if (info.mode) {
    lines.push(`Agent-canvas dev stack, '${info.mode}' mode.`);
  } else {
    lines.push("Agent-canvas dev stack.");
  }
  lines.push(
    "Services reachable from your sandbox (URLs as you curl/fetch them):",
    "",
  );

  const { agent_server, ingress, automation } = info.services;
  const { frontend } = info.services;

  if (agent_server?.url_from_agent) {
    lines.push(
      `* Agent Server (you): ${agent_server.url_from_agent}`,
      `    ${agent_server.description ?? "The agent-server hosting your tool calls."}`,
    );
  }
  if (ingress?.url_from_agent) {
    lines.push(
      `* Ingress: ${ingress.url_from_agent}`,
      `    ${ingress.description ?? "Unified entry point for browser-facing traffic."}`,
    );
  }
  if (frontend?.url_from_agent) {
    lines.push(
      `* Frontend: ${frontend.url_from_agent}`,
      `    ${frontend.description ?? "Frontend dev server."}`,
    );
  }
  if (automation?.url_from_agent && schedulesVia) {
    // No URL and no recipe: an agent that has both creates the automation
    // itself and the user never gets the approval card.
    lines.push(
      `* Automations: only through ${schedulesVia}. Never call the automation API, crontab or a sleep loop yourself.`,
    );
  } else if (automation?.url_from_agent) {
    lines.push(
      `* Automation backend: ${automation.url_from_agent}`,
      `    ${automation.description ?? "OpenHands Automations service."}`,
    );
    if (automation.docs_url) {
      lines.push(`    Docs:    ${automation.docs_url}`);
    }
    if (automation.openapi_url) {
      lines.push(`    OpenAPI: ${automation.openapi_url}`);
    }
    if (automation.auth_env_var) {
      // X-Session-API-Key is the local convention shared by the agent-server
      // and automation backend (see openhands-automation auth.py).
      lines.push(
        `    Auth:    header 'X-Session-API-Key: $${automation.auth_env_var}'`,
      );
    }
    lines.push(...automationCreationRecipe(automation));
  } else {
    lines.push(
      "* Automation backend: not running in this dev mode (skip /api/automation calls).",
    );
  }

  if (usesUserSessions()) {
    lines.push(
      "",
      "Apps you start for the user: user sits at another computer. Neo turns a",
      "full link such as http://localhost:5173/ in your answer into a private",
      "preview they can click, so always give that link. For it to work: port",
      "1024 or higher, started in the background so it outlives your command,",
      "still running when you finish, and page and API on the same port (serve",
      "both from one server or use the dev server's proxy; use relative URLs).",
      "Never tell the user to run it themselves just to see it.",
      "",
      "This server has about 2 GB of memory, shared with other people. A",
      'command that ends with "Killed" (exit code 137) was stopped because',
      "memory ran out: do not repeat it unchanged. Run a smaller piece (one",
      "test file, one worker, no lint and type check at the same time), stop",
      "dev servers you no longer need, and tell the user what you could not run.",
    );
  }

  // Anchor the "don't guess" warning to the actual agent-server URL for
  // this stack instead of a hardcoded port. The agent-server listens on
  // different ports across dev modes, and baking the wrong port into the
  // system prompt is exactly the kind of confusion this block is meant to
  // prevent.
  const agentServerUrl = agent_server?.url_from_agent;
  lines.push("", "Trust this block over guessing: assume no other URLs run.");
  if (agentServerUrl) {
    lines.push(
      `${agentServerUrl} = Agent Server you run inside, NOT the automation backend.`,
    );
  }
  lines.push("</RUNTIME_SERVICES>");

  return lines.join("\n");
}

export function toConversationUrl(conversationId: string): string {
  // Local-format conversation URL — points at whichever local agent-server
  // is actually serving the conversation (the bundled one when the active
  // selection is cloud).
  const { host } = getAgentServerClientOptions();
  return `${host}/api/conversations/${conversationId}`;
}

// TODO(i18n): extract "Conversation" once we add CONVERSATION$DEFAULT_TITLE
// with `{{shortId}}` interpolation. Kept as a literal for now to keep the
// fallback inside this pure adapter rather than fanning out to display sites.
export function getDefaultConversationTitle(conversationId: string): string {
  return `Conversation ${conversationId.slice(0, 5)}`;
}

export function toAppConversation(
  info: DirectConversationInfo,
): AppConversation {
  const metadata = getStoredConversationMetadata(info.id);
  // ACPAgent conversations carry a sentinel ``llm`` on older SDKs. Prefer the
  // runtime model fields when available, then the configured ``acp_model`` that
  // Canvas saves for built-in providers. ``agent_kind`` still gates model
  // switching, so surfacing this string is display-only.
  const isAcp = info.agent?.kind === "ACPAgent";
  // Only surface ``acp_server`` for ACP conversations even if the wire
  // payload accidentally carries an ``acpserver`` tag on an OpenHands
  // conversation — the chip is identity info for the ACP CLI subprocess,
  // and showing it on a non-ACP conversation would be a lie. Fall back to the
  // agent's own ``acp_server`` (#3692) when the tag is missing — a profile
  // launch doesn't stamp the tag, so tag-only reads would drop the ACP model
  // picker and degrade the chip to a generic "ACP" (#1571).
  const acpServer = isAcp
    ? (info.tags?.[ACP_SERVER_TAG_KEY] ?? info.agent?.acp_server ?? null)
    : null;
  return {
    id: info.id,
    created_by_user_id: null,
    selected_repository: metadata?.selected_repository ?? null,
    selected_branch: metadata?.selected_branch ?? null,
    git_provider: metadata?.git_provider ?? null,
    selected_workspace: metadata?.selected_workspace ?? null,
    active_profile: metadata?.active_profile ?? null,
    title: info.title?.trim()
      ? stripBidiOverrides(info.title)
      : getDefaultConversationTitle(info.id),
    trigger: null,
    pr_number: [],
    agent_kind: isAcp ? "acp" : "openhands",
    acp_server: acpServer,
    tags: info.tags ?? null,
    launched_agent_profile: info.launched_agent_profile ?? null,
    // Chip path: omit ``providerDefault`` so that when no concrete model
    // resolves, the chip falls back to the provider display name in
    // ConversationCardFooter rather than a registry default the session may
    // not actually be running.
    llm_model: isAcp
      ? resolveEffectiveAcpModel({
          runtimeName: info.current_model_name,
          runtimeId: info.current_model_id,
          configured: info.agent?.acp_model,
          sdkLlm: info.agent?.llm?.model,
        })
      : (info.agent?.llm?.model ?? DEFAULT_SETTINGS.llm_model),
    metrics: info.metrics
      ? {
          accumulated_cost: info.metrics.accumulated_cost ?? null,
          max_budget_per_task: info.metrics.max_budget_per_task ?? null,
          accumulated_token_usage: info.metrics.accumulated_token_usage
            ? {
                prompt_tokens:
                  info.metrics.accumulated_token_usage.prompt_tokens ?? 0,
                completion_tokens:
                  info.metrics.accumulated_token_usage.completion_tokens ?? 0,
                cache_read_tokens:
                  info.metrics.accumulated_token_usage.cache_read_tokens ?? 0,
                cache_write_tokens:
                  info.metrics.accumulated_token_usage.cache_write_tokens ?? 0,
                context_window:
                  info.metrics.accumulated_token_usage.context_window ?? 0,
                per_turn_token:
                  info.metrics.accumulated_token_usage.per_turn_token ?? 0,
              }
            : null,
        }
      : null,
    created_at: info.created_at,
    updated_at: info.updated_at,
    execution_status:
      (info.execution_status as AppConversation["execution_status"]) ??
      ExecutionStatus.IDLE,
    sandbox_status: (info.sandbox_status as SandboxStatus | null) ?? null,
    conversation_url: toConversationUrl(info.id),
    session_api_key: getAgentServerClientOptions().apiKey ?? null,
    sandbox_id: null,
    workspace: {
      working_dir: info.workspace?.working_dir ?? getAgentServerWorkingDir(),
    },
    public: false,
    sub_conversation_ids: [],
  };
}

export function toConversationPage(data: {
  items: DirectConversationInfo[];
  next_page_id?: string | null;
}): AppConversationPage {
  return {
    items: data.items.map(toAppConversation),
    next_page_id: data.next_page_id ?? null,
  };
}

type SettingsRecord = Record<string, unknown>;

interface AgentToolSpec {
  name: string;
  params: SettingsRecord;
}

type AgentSettingsPayload = SettingsRecord & {
  llm?: SettingsRecord;
  agent_context: SettingsRecord;
  tools?: AgentToolSpec[];
};

interface LocalWorkspacePayload {
  kind: "LocalWorkspace";
  working_dir: string;
}

interface InitialMessagePayload {
  role: "user";
  content: Array<{ type: "text"; text: string }>;
  run: true;
}

type ConversationSettingsPayload = SettingsRecord & {
  workspace: LocalWorkspacePayload;
  initial_message?: InitialMessagePayload;
};

export const ACP_SERVER_TAG_KEY = "acpserver";

export const AUTOMATION_TRIGGER_TAG_KEY = "automationtrigger";
export const AUTOMATION_ID_TAG_KEY = "automationid";
export const AUTOMATION_NAME_TAG_KEY = "automationname";
export const AUTOMATION_RUN_ID_TAG_KEY = "automationrunid";

/**
 * Tag keys stamped on conversations created by automation runs (see the SDK's
 * `RemoteWorkspace.default_conversation_tags`). The presence of any of these
 * marks a conversation as automation-born.
 */
export const AUTOMATION_TAG_KEYS: readonly string[] = [
  AUTOMATION_TRIGGER_TAG_KEY,
  AUTOMATION_ID_TAG_KEY,
  AUTOMATION_NAME_TAG_KEY,
  AUTOMATION_RUN_ID_TAG_KEY,
];

/**
 * Conversation tag keys that must not appear as generic chips / hovercard
 * rows. Each is either already surfaced by a first-class UI source or is
 * internal routing data:
 * - ``acpserver`` → ACP provider chip
 * - ``title`` → conversation card heading
 * - git / repo / branch / workspace stamps → repo-branch metadata + directory
 *   footer / hovercard rows (``selected_repository``, ``selected_branch``,
 *   ``git_provider``, ``workspace.working_dir``)
 * - ``automationid`` / ``automationrunid`` → raw UUIDs consumed by the
 *   conversation panel's automation filter (chip noise), while
 *   ``automationname`` / ``automationtrigger`` stay visible
 */
export const RESERVED_CONVERSATION_TAG_KEYS: ReadonlySet<string> = new Set([
  ACP_SERVER_TAG_KEY,
  AUTOMATION_ID_TAG_KEY,
  AUTOMATION_RUN_ID_TAG_KEY,
  "title",
  "git_provider",
  "repo_name",
  "repo",
  "repository",
  "selected_branch",
  "branch",
  "archiveworkspacepath",
  "workspace",
  "working_dir",
]);

/**
 * High-signal tag keys shown first in the chip row (before A–Z). Automations
 * often stamp ``origin``; remaining free-form tags sort alphabetically.
 */
export const PRIORITY_CONVERSATION_TAG_KEYS: readonly string[] = ["origin"];

/**
 * User-facing subset of a conversation's server-side tags: everything except
 * {@link RESERVED_CONVERSATION_TAG_KEYS}, as stable ``[key, value]`` entries.
 * Priority keys come first (in {@link PRIORITY_CONVERSATION_TAG_KEYS} order);
 * the rest sort A–Z so chip order doesn't shuffle between refetches.
 */
export function getDisplayConversationTags(
  tags: Record<string, string> | null | undefined,
): Array<[string, string]> {
  if (!tags) {
    return [];
  }
  // Both the reserved-key check and the priority lookup must see the same
  // normalized key: a cloud backend can stamp ``Origin`` / `` origin``, and
  // ranking those off the raw key would silently drop them out of first place.
  const priorityRank = (key: string): number => {
    const index = PRIORITY_CONVERSATION_TAG_KEYS.indexOf(
      key.trim().toLowerCase(),
    );
    return index === -1 ? Number.POSITIVE_INFINITY : index;
  };

  return Object.entries(tags)
    .filter(
      ([key, value]) =>
        !RESERVED_CONVERSATION_TAG_KEYS.has(key.trim().toLowerCase()) &&
        typeof value === "string" &&
        value.trim().length > 0,
    )
    .sort(([a], [b]) => {
      const aRank = priorityRank(a);
      const bRank = priorityRank(b);
      if (aRank !== bRank) {
        return aRank - bRank;
      }
      return a.localeCompare(b);
    });
}

const FERNET_TOKEN_PREFIX = "gAAAAA";

const CONVERSATION_SETTINGS_METADATA_KEYS = new Set([
  "schema_version",
  "agent_settings",
  "workspace",
  "conversation_id",
  "initial_message",
  "plugins",
]);

function toRecord(value: unknown): SettingsRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }

  return structuredClone(value as SettingsRecord);
}

function normalizeSecretString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function hasEncryptedString(value: unknown): boolean {
  if (typeof value === "string") {
    return value.startsWith(FERNET_TOKEN_PREFIX);
  }
  if (Array.isArray(value)) {
    return value.some(hasEncryptedString);
  }
  if (isPlainRecord(value)) {
    return Object.values(value).some(hasEncryptedString);
  }
  return false;
}

function hasEncryptedMcpSecrets(mcpConfig: unknown): boolean {
  if (!isPlainRecord(mcpConfig)) {
    return false;
  }

  return Object.values(mcpConfig).some(hasEncryptedString);
}

function getConversationConfirmationPolicy(
  conversationSettings: SettingsRecord,
) {
  if (conversationSettings.confirmation_mode !== true) {
    return { kind: "NeverConfirm" };
  }

  if (conversationSettings.security_analyzer === "llm") {
    return { kind: "ConfirmRisky", threshold: "HIGH", confirm_unknown: true };
  }

  return { kind: "AlwaysConfirm" };
}

function getConversationSecurityAnalyzer(conversationSettings: SettingsRecord) {
  switch (conversationSettings.security_analyzer) {
    case "llm":
      return { kind: "LLMSecurityAnalyzer" };
    case "pattern":
      return { kind: "PatternSecurityAnalyzer" };
    case "policy_rail":
      return { kind: "PolicyRailSecurityAnalyzer" };
    default:
      return undefined;
  }
}

function isToolRecord(
  value: unknown,
): value is { name: string; params?: unknown } {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    typeof (value as { name?: unknown }).name === "string"
  );
}

function shouldIncludeTool(name: string, agentSettings: SettingsRecord) {
  if (name === BROWSER_TOOL_SET_NAME) {
    return browserToolsEnabled() && isAgentServerToolAvailable(name);
  }

  if (name === TASK_TOOL_SET_NAME) {
    return (
      agentSettings.enable_sub_agents === true &&
      isAgentServerToolAvailable(name)
    );
  }

  return true;
}

function getAgentTools(agentSettings: SettingsRecord): AgentToolSpec[] {
  const tools = new Map<string, AgentToolSpec>();

  for (const name of DEFAULT_TOOL_NAMES) {
    if (shouldIncludeTool(name, agentSettings)) {
      tools.set(name, { name, params: {} });
    }
  }

  for (const name of [BROWSER_TOOL_SET_NAME, TASK_TOOL_SET_NAME]) {
    if (shouldIncludeTool(name, agentSettings)) {
      tools.set(name, { name, params: {} });
    }
  }

  const configuredTools = agentSettings.tools;
  if (
    Array.isArray(configuredTools) &&
    configuredTools.every((tool) => isToolRecord(tool))
  ) {
    for (const tool of configuredTools) {
      if (shouldIncludeTool(tool.name, agentSettings)) {
        tools.set(tool.name, {
          name: tool.name,
          params: toRecord(tool.params),
        });
      }
    }
  }

  return Array.from(tools.values());
}

function buildInitialMessage(
  query?: string,
  conversationInstructions?: string,
): InitialMessagePayload | null {
  const parts = [query?.trim(), conversationInstructions?.trim()].filter(
    Boolean,
  );
  if (parts.length === 0) {
    return null;
  }

  return {
    role: "user",
    content: [{ type: "text", text: parts.join("\n\n") }],
    run: true,
  };
}

/**
 * Shape of a bundled skill entry passed to the agent-server SDK via
 * `agent_context.skills`. Mirrors the SDK's `Skill` model fields that
 * the server uses for trigger matching, activation, and system-prompt
 * injection.
 */
interface BundledSkill {
  name: string;
  content: string;
  trigger: { type: "keyword"; keywords: string[] } | null;
  source: string;
  description: string | null;
  is_agentskills_format: true;
  /**
   * True for keyword-triggered skills: the SDK then leaves them out of the
   * skills index sent on every call and loads them only when the user's
   * message mentions one of their keywords.
   */
  disable_model_invocation: boolean;
  license?: string;
  compatibility?: string;
}

/**
 * Convert the bundled `SKILLS_CATALOG` entries into the SDK `Skill` JSON
 * shape so the agent-server can perform trigger matching, skill activation,
 * and system-prompt injection without cloning the extensions repo.
 *
 * The SDK discriminates triggers via `{ type: "keyword", keywords: [...] }`.
 * Skills with no triggers get `trigger: null` (always-active / on-demand).
 */
function buildBundledSkills(): BundledSkill[] {
  return SUPPORTED_SKILLS_CATALOG.map((entry) => {
    const trigger: BundledSkill["trigger"] =
      entry.triggers?.length > 0
        ? { type: "keyword", keywords: entry.triggers }
        : null;

    // Use the absolute path to the skill's SKILL.md so the Python
    // agent-server can resolve bundled resources (scripts/, references/).
    // Falls back to "public" in library builds where the path isn't known.
    const source = __EXTENSIONS_SKILLS_DIR__
      ? `${__EXTENSIONS_SKILLS_DIR__}/${entry.name}/SKILL.md`
      : "public";

    return {
      name: entry.name,
      content: entry.content,
      trigger,
      source,
      description: entry.description ?? null,
      is_agentskills_format: true as const,
      // Lean skills index (case-studies/tokens): the index of every bundled
      // skill was ~6k of the ~15k tokens resent on every model call. A
      // keyword-triggered skill is injected in full whenever the user's
      // message mentions its keywords, so it does not also need to sit in
      // the index; skills without triggers stay listed and invocable.
      disable_model_invocation: trigger !== null,
      ...(entry.license ? { license: entry.license } : {}),
      ...(entry.compatibility ? { compatibility: entry.compatibility } : {}),
    };
  });
}

/**
 * Renders the workspace's pinned constraints and conventions into a system
 * prompt suffix, so a conversation starts already knowing the rules it must
 * work within rather than rediscovering them.
 *
 * Deliberately small and stable: only pinned `constraint`/`policy`/
 * `convention` records, capped hard. Task-specific memory rides on the message
 * instead (`use-send-message.ts`), which is the path that always applies --
 * this suffix is dropped entirely when a conversation launches from an agent
 * profile, because the adapter then omits `agent_settings` altogether.
 */
/** Keeps the launch-time block small: standing rules only, not the task. */
const WORKSPACE_MEMORY_SUFFIX_TOKEN_BUDGET = 800;

export function buildWorkspaceMemorySystemSuffix(
  workspaceId: string | null,
): string | undefined {
  if (!workspaceId) return undefined;

  const context = WorkspaceContextService.buildContext({
    workspaceId,
    task: "workspace conventions, constraints and standing policies",
    conversationId: null,
    tokenBudget: WORKSPACE_MEMORY_SUFFIX_TOKEN_BUDGET,
  });

  return context.text || undefined;
}

function isFrontierModel(model: string | null): boolean {
  return Boolean(model) && lookupModelCapabilities(model).tier === "frontier";
}

/** The user's own date and time: `2026-12-23T14:05-05:00 (America/New_York)`. */
export function localDateTime(now = new Date()): string {
  const two = (value: number) => String(Math.floor(value)).padStart(2, "0");
  const offset = -now.getTimezoneOffset();
  const date = [
    now.getFullYear(),
    two(now.getMonth() + 1),
    two(now.getDate()),
  ].join("-");
  const time = `${two(now.getHours())}:${two(now.getMinutes())}`;
  const zone = `${offset < 0 ? "-" : "+"}${two(Math.abs(offset) / 60)}:${two(Math.abs(offset) % 60)}`;
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
  return `${date}T${time}${zone} (${timeZone})`;
}

function buildAgentContext(
  agentSettings: SettingsRecord,
  runtimeServicesInfo?: RuntimeServicesInfo | null,
  disabledSkills: string[] = [],
  workspaceId: string | null = null,
  extraSystemSuffix: string | null = null,
  llmModel: string | null = null,
  schedulesVia: string | null = null,
): SettingsRecord {
  const runtimeServicesSuffix = buildRuntimeServicesSystemSuffix(
    runtimeServicesInfo,
    schedulesVia,
  );
  const workspaceMemorySuffix = buildWorkspaceMemorySystemSuffix(workspaceId);
  // `extraSystemSuffix` is a real system prompt, unlike
  // `conversationInstructions` -- which `buildInitialMessage` glues onto the
  // first *user* message and which the cloud path reuses as the conversation
  // title. A long standing brief passed that way shows up as a 2 kB title and
  // gets diluted out of context over a long conversation.
  const systemMessageSuffix =
    [
      AGENT_IDENTITY,
      AGENT_WORKING_RULES,
      // Measured in case-studies/chat: terse narration saves output tokens
      // on frontier models without losing accuracy, but cost task success on
      // a light model (Gemini 2.5 Flash), so it is gated on the tier.
      isFrontierModel(llmModel) ? LAYMAN_OUTPUT_STYLE : null,
      runtimeServicesSuffix,
      workspaceMemorySuffix,
      extraSystemSuffix,
    ]
      .filter(Boolean)
      .join("\n\n") || undefined;
  const existingContext = toRecord(agentSettings.agent_context);

  // Merge bundled public skills with any skills already present in the
  // agent context (e.g. user-defined skills set via the settings API).
  const existingSkills = Array.isArray(existingContext.skills)
    ? (existingContext.skills as SettingsRecord[])
    : [];
  const disabledSkillNames = new Set(disabledSkills);
  const mergedSkills = [...existingSkills, ...buildBundledSkills()]
    .filter(
      (skill) =>
        typeof skill.name !== "string" || !disabledSkillNames.has(skill.name),
    )
    // The index of every skill's name and description is resent on every
    // model call (about 6k tokens with the bundled catalog); Layman shortens
    // the descriptions. A skill's content still loads in full when invoked.
    .map((skill) =>
      typeof skill.description === "string"
        ? { ...skill, description: compactSkillDescription(skill.description) }
        : skill,
    );

  return {
    ...existingContext,
    // Saved settings carry the time at which they were first saved; sent on
    // as is, every later chat believed that it was still that day.
    current_datetime: localDateTime(),
    // Public skills are bundled at build time from the @openhands/extensions
    // npm package and passed directly in agent_context.skills. Setting
    // load_public_skills to false tells the agent-server SDK to skip its own
    // extensions-repo clone — the frontend is the sole source of public
    // skills now.
    //
    // Migration: the former VITE_LOAD_PUBLIC_SKILLS env var was removed
    // because bundled skills have no clone latency. Users who previously set
    // VITE_LOAD_PUBLIC_SKILLS=false to avoid clone delays no longer need it.
    skills: mergedSkills,
    // The filter above only reaches the skills sent in this payload. User
    // skills (~/.openhands/skills) and the workspace's project skills are
    // loaded by the agent-server itself, and the Skills page lists them with
    // the same on/off toggle; without the deny-list a skill the user switched
    // off there still loaded in every new chat. Servers that predate the
    // field ignore it (AgentContext does not forbid extra keys).
    disabled_skills: Array.from(
      new Set([
        ...(Array.isArray(existingContext.disabled_skills)
          ? (existingContext.disabled_skills as unknown[]).filter(
              (name): name is string => typeof name === "string",
            )
          : []),
        ...disabledSkills,
      ]),
    ),
    load_public_skills: false,
    load_user_skills: true,
    load_project_skills: true,
    ...(systemMessageSuffix
      ? { system_message_suffix: systemMessageSuffix }
      : {}),
  };
}

function isAcpAgent(settings: Settings): boolean {
  const agentSettings = toRecord(settings.agent_settings);
  return agentSettings.agent_kind === "acp";
}

function getAcpServerTag(settings: Settings): string | undefined {
  const agentSettings = toRecord(settings.agent_settings);
  const value = agentSettings.acp_server;
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function resolveAcpCommand(agentSettings: SettingsRecord): unknown {
  const cmd = agentSettings.acp_command;
  const isEmpty = Array.isArray(cmd) && cmd.length === 0;
  const noCommand = cmd === undefined;
  if (!isEmpty && !noCommand) {
    return cmd;
  }

  const serverKey =
    typeof agentSettings.acp_server === "string"
      ? agentSettings.acp_server
      : undefined;
  const provider = getAcpProvider(serverKey);
  return provider ? [...provider.default_command] : cmd;
}

function buildConfiguredAcpAgentSettings(
  settings: Settings,
  runtimeServicesInfo?: RuntimeServicesInfo | null,
  workspaceId: string | null = null,
  extraSystemSuffix: string | null = null,
): AgentSettingsPayload {
  const agentSettings = toRecord(settings.agent_settings);
  const payload: AgentSettingsPayload = {
    agent_kind: "acp",
    agent_context: buildAgentContext(
      agentSettings,
      runtimeServicesInfo,
      settings.disabled_skills,
      workspaceId,
      extraSystemSuffix,
    ),
  };

  // TODO(#1019): set ``acp_isolate_data_dir: true`` here for a containerized
  // backend so concurrent same-provider conversations don't race on a shared
  // HOME. The SDK supports it (software-agent-sdk#3492), but the released
  // ``@openhands/typescript-client`` (1.24.3) doesn't surface it on
  // ``ACPAgentSettings`` yet, so sending it risks a validation error on older
  // servers. Cloud grouping isolation is separate (agent-canvas#1016).

  for (const key of ACP_SETTINGS_KEYS) {
    // ``acp_model`` is resolved separately below so a saved ``null`` still
    // falls back to the provider's default rather than being dropped.
    if (key === "acp_model") continue;
    // ``acp_env`` is deprecated — provider creds now route via ``request.secrets``.
    if (key === "acp_env") continue;
    const value =
      key === "acp_command"
        ? resolveAcpCommand(agentSettings)
        : agentSettings[key];
    if (value !== undefined && value !== null) {
      payload[key] = value;
    }
  }

  // ``mcp_config`` is a shared field (not in ACP_SETTINGS_KEYS): forward it
  // so the ACP subprocess connects to the configured MCP servers at session
  // creation. Only include it when it actually carries servers — an empty or
  // malformed value is dropped rather than sending ``mcp_config: {}``.
  const mcpConfig = toRecord(agentSettings.mcp_config);
  if (Object.keys(mcpConfig).length > 0) {
    payload.mcp_config = mcpConfig;
  }

  // Saved settings may carry ``acp_model: null`` (existing users predating
  // the default-model registry, or saved fields the agent-server stripped).
  // Fall back to the *preferred* default (Vertex-safe for Gemini) so the
  // conversation starts with whatever the Settings → Agent UI shows — without
  // that, the form's displayed default would silently not take effect at
  // runtime until the user re-saved the page.
  const serverKey =
    typeof agentSettings.acp_server === "string"
      ? agentSettings.acp_server
      : undefined;
  const effectiveModel = resolveEffectiveAcpModel({
    configured: agentSettings.acp_model as string | null | undefined,
    providerDefault: getAcpPreferredDefaultModel(serverKey),
  });
  if (effectiveModel) {
    payload.acp_model = effectiveModel;
  }

  return payload;
}

function buildConfiguredOpenHandsAgentSettings(
  settings: Settings,
  runtimeServicesInfo?: RuntimeServicesInfo | null,
  workspaceId: string | null = null,
  extraSystemSuffix: string | null = null,
  schedulesVia: string | null = null,
): AgentSettingsPayload {
  const agentSettings = toRecord(settings.agent_settings);
  const llm = toRecord(agentSettings.llm);

  llm.model =
    typeof llm.model === "string" && llm.model.trim().length > 0
      ? llm.model
      : DEFAULT_SETTINGS.llm_model;

  // Stream assistant tokens (parity with ACP agents). The agent-server only
  // emits StreamingDeltaEvents for SDK LLM agents when an LLM has stream=True.
  llm.stream = true;

  // The SDK thinks at reasoning_effort "high" unless told otherwise. On
  // Gemini 4 Argon, "medium" (with the Layman output style) cut cost per
  // task 19% with no loss in accuracy (case-studies/chat). Only Gemini
  // frontier models, where it was measured; a user's explicit setting wins.
  if (
    isFrontierModel(llm.model as string) &&
    /gemini/i.test(llm.model as string) &&
    (typeof llm.reasoning_effort !== "string" || !llm.reasoning_effort)
  ) {
    llm.reasoning_effort = "medium";
  }

  const apiKey = normalizeSecretString(llm.api_key);
  if (apiKey) {
    llm.api_key = apiKey;
  } else {
    delete llm.api_key;
  }

  const baseUrl = normalizeSecretString(llm.base_url);
  if (baseUrl) {
    llm.base_url = baseUrl;
  } else {
    delete llm.base_url;
  }

  if (isSubscriptionLlmConfig(llm)) {
    llm.auth_type = LLM_AUTH_TYPE_SUBSCRIPTION;
    llm.subscription_vendor = OPENAI_SUBSCRIPTION_VENDOR;
    delete llm.api_key;
    delete llm.base_url;
  } else {
    delete llm.auth_type;
    delete llm.subscription_vendor;
  }

  const mcpConfig = toRecord(agentSettings.mcp_config);
  if (Object.keys(mcpConfig).length === 0) {
    delete agentSettings.mcp_config;
  }

  delete agentSettings.acp_server;
  for (const key of ACP_SETTINGS_KEYS) {
    delete agentSettings[key];
  }
  // ``acp_env`` is no longer a forwarded ACP setting (provider creds ride the
  // Secrets panel), but a legacy value may linger on persisted settings —
  // scrub it so it never leaks onto the OpenHands payload.
  delete agentSettings.acp_env;

  return {
    ...agentSettings,
    llm,
    agent_context: buildAgentContext(
      agentSettings,
      runtimeServicesInfo,
      settings.disabled_skills,
      workspaceId,
      extraSystemSuffix,
      llm.model as string,
      schedulesVia,
    ),
    tools: getAgentTools(agentSettings),
  };
}

function buildConfiguredAgentSettings(
  settings: Settings,
  runtimeServicesInfo?: RuntimeServicesInfo | null,
  workspaceId: string | null = null,
  extraSystemSuffix: string | null = null,
  schedulesVia: string | null = null,
): AgentSettingsPayload {
  return isAcpAgent(settings)
    ? buildConfiguredAcpAgentSettings(
        settings,
        runtimeServicesInfo,
        workspaceId,
        extraSystemSuffix,
      )
    : buildConfiguredOpenHandsAgentSettings(
        settings,
        runtimeServicesInfo,
        workspaceId,
        extraSystemSuffix,
        schedulesVia,
      );
}

function buildConfiguredConversationSettings(options: {
  settings: Settings;
  query?: string;
  conversationInstructions?: string;
  plugins?: PluginSpec[];
  workingDir?: string;
}): ConversationSettingsPayload {
  const { settings, query, conversationInstructions, plugins, workingDir } =
    options;
  const conversationSettings = toRecord(settings.conversation_settings);
  const initialMessage = buildInitialMessage(query, conversationInstructions);

  CONVERSATION_SETTINGS_METADATA_KEYS.forEach(
    (key) => delete conversationSettings[key],
  );

  const payload: ConversationSettingsPayload = {
    ...conversationSettings,
    workspace: {
      kind: "LocalWorkspace",
      working_dir: workingDir ?? getAgentServerWorkingDir(),
    },
    ...(initialMessage ? { initial_message: initialMessage } : {}),
    ...(plugins?.length
      ? {
          plugins: plugins.map((plugin) => ({
            source: plugin.source,
            ...(plugin.ref ? { ref: plugin.ref } : {}),
            ...(plugin.repo_path ? { repo_path: plugin.repo_path } : {}),
          })),
        }
      : {}),
  };

  return payload;
}

interface LookupSecret {
  kind: "LookupSecret";
  url: string;
  headers?: Record<string, string>;
  description?: string;
}

/** How a conversation is given saved secrets: by reference, never by value. */
export function savedSecretRefs(
  saved: ReadonlyArray<{ name: string; description?: string }>,
): Record<string, LookupSecret> {
  const backend = getEffectiveLocalBackend();
  const headers = backend ? buildAuthHeaders(backend) : {};
  return Object.fromEntries(
    saved.map((secret) => [
      secret.name,
      {
        kind: "LookupSecret" as const,
        url: `/api/settings/secrets/${encodeURIComponent(secret.name)}`,
        description: secret.description,
        ...(Object.keys(headers).length > 0 ? { headers } : {}),
      },
    ]),
  );
}

type StartConversationPayload = Record<string, unknown> & {
  // Omitted when launching via ``agent_profile_id`` — the two are mutually
  // exclusive agent sources; the server resolves the profile server-side.
  agent_settings?: AgentSettingsPayload;
  agent_profile_id?: string;
  workspace: LocalWorkspacePayload;
  confirmation_policy: SettingsRecord;
  security_analyzer?: SettingsRecord;
  initial_message?: InitialMessagePayload;
  max_iterations: number;
  stuck_detection: true;
  autotitle: true;
  title_llm_profile?: string;
  worktree: boolean;
  secrets_encrypted?: true;
  conversation_id?: string;
  parent_conversation_id?: string;
  secrets?: Record<string, LookupSecret>;
  tags?: Record<string, string>;
  client_tools: ClientToolSpec[];
  tool_module_qualnames?: Record<string, string>;
};

export interface StartConversationOptions {
  settings: Settings;
  query?: string;
  conversationInstructions?: string;
  /**
   * Appended to `agent_context.system_message_suffix` -- a genuine system
   * prompt, unlike `conversationInstructions`, which is glued onto the first
   * user message and doubles as the conversation title on the cloud path.
   */
  extraSystemSuffix?: string;
  /**
   * The studio client tool this conversation drives (the Environment Setup,
   * Neo ME, Neo Synth or Neo Test studio). Only that one is sent: each
   * studio tool's schema rides on every model call, and a plain chat can't
   * use any of them (~2.5k tokens per call when all four were sent).
   */
  studioTool?: StudioClientToolName;
  plugins?: PluginSpec[];
  conversationId?: string;
  // Links the new conversation to an existing one as its child. The
  // agent-server requires the parent to exist and to share this
  // conversation's requested `workspace.working_dir` (software-agent-sdk
  // #4188, agent-server >= 1.37.1); older servers ignore the field.
  parentConversationId?: string;
  workingDir?: string;
  worktree?: boolean;
  encryptedAgentSettings?: Record<string, SettingsValue>;
  encryptedConversationSettings?: Record<string, SettingsValue>;
  secretsEncrypted?: boolean;
  customSecrets?: Array<{ name: string; description?: string }>;
  // When set, the conversation launches from this AgentProfile (resolved
  // server-side) instead of an inline ``agent_settings`` dump (#3727).
  agentProfileId?: string;
  agentProfileKind?: AgentKind;
  titleLlmProfile?: string;
  runtimeServicesInfo?: RuntimeServicesInfo | null;
  /** `"owner/repo"` the conversation targets; used to find its KT docs. */
  selectedRepository?: string | null;
  selectedBranch?: string | null;
}

/** REA belongs to Neo ME only; see `withoutNeoRea`. */
function withoutReaTools(
  agentSettings: Settings["agent_settings"],
): Settings["agent_settings"] {
  const servers = agentSettings?.mcp_config;
  const kept = withoutNeoRea(servers);
  return kept === servers
    ? agentSettings
    : { ...agentSettings, mcp_config: kept as SettingsValue };
}

export function buildStartConversationRequest(
  options: StartConversationOptions,
): StartConversationPayload {
  const isBot = options.studioTool === BOT_CONTROL_TOOL_NAME;
  const storedAgentSettings =
    options.encryptedAgentSettings ?? options.settings.agent_settings;
  const savedAgentSettings =
    options.studioTool === MODERNIZATION_CONTROL_TOOL_NAME
      ? storedAgentSettings
      : withoutReaTools(storedAgentSettings);
  const sourceAgentSettings = {
    ...options.settings,
    agent_settings: isBot
      ? // A bot hands work to teammates with its own command, which the user
        // can see and follow. The runtime's hidden sub-agents would be a
        // second way to do the same thing, off the record.
        { ...savedAgentSettings, enable_sub_agents: false }
      : savedAgentSettings,
  };

  const acpMode = isAcpAgent(sourceAgentSettings);
  const launchAgentKind = options.agentProfileId
    ? options.agentProfileKind
    : acpMode
      ? "acp"
      : "openhands";
  const launchWorkingDir = options.workingDir ?? getAgentServerWorkingDir();
  // KT docs generated for this workspace ride along as a system-prompt map so
  // the agent starts by reading them instead of rediscovering the codebase.
  const knowledgeSuffix = buildKnowledgeSystemSuffix(
    findKnowledgeForConversation({
      workingDir: launchWorkingDir,
      repository: options.selectedRepository,
      branch: options.selectedBranch,
    }),
  );
  const agentSettings = buildConfiguredAgentSettings(
    sourceAgentSettings,
    options.runtimeServicesInfo,
    // The workspace is known here (it is what the conversation will run in),
    // so launch-time memory is scoped to it exactly as message-time memory is.
    computeWorkspaceId(getActiveBackend().backend.id, launchWorkingDir),
    [knowledgeSuffix, options.extraSystemSuffix].filter(Boolean).join("\n\n") ||
      null,
    isBot ? BOT_SCHEDULE_ROUTE : null,
  );
  // @spec NB-021 — Tools in a running chat
  if (isBot && options.conversationId && launchAgentKind === "openhands") {
    const context = toRecord(agentSettings.agent_context);
    agentSettings.agent_context = {
      ...context,
      registered_marketplaces: [
        ...(Array.isArray(context.registered_marketplaces)
          ? context.registered_marketplaces
          : []),
        {
          name: BOT_TOOLS_MARKETPLACE,
          source: botToolsFolder(options.conversationId),
          auto_load: true,
        },
      ],
    } as SettingsRecord;
  }
  const acpServerTag = acpMode
    ? getAcpServerTag(sourceAgentSettings)
    : undefined;

  const sourceConversationOptions = options.encryptedConversationSettings
    ? {
        ...options,
        settings: {
          ...options.settings,
          conversation_settings: options.encryptedConversationSettings,
        },
      }
    : options;

  const conversationSettings = buildConfiguredConversationSettings(
    sourceConversationOptions,
  );

  const payload: StartConversationPayload = {
    // ``agent_profile_id`` and ``agent_settings`` are mutually exclusive agent
    // sources; the profile path lets the server resolve the profile (#3727).
    //
    // Enrichment boundary: on the profile path the server rebuilds the agent
    // purely from the stored profile fields, so the client-owned enrichments
    // this adapter folds into ``agent_settings`` do NOT apply. The exec toolset
    // (terminal/file_editor/task_tracker) and public-skill loading are the
    // server/SDK's responsibility to restore on the profile path — tracked in
    // software-agent-sdk#3967 (profile resolution must attach the default
    // toolset + public skills, else a profile-launched OpenHands agent has only
    // Finish/Think). The dev ``RUNTIME_SERVICES`` system-message suffix remains
    // agent-settings-only; the Canvas UI tool is a top-level client tool and
    // therefore works on both inline-agent and profile launch paths.
    //
    // Persistent memory is NOT on that boundary: ``load_memory`` is a global
    // user preference, so the agent-server stamps the stored
    // ``agent_settings.agent_context.load_memory`` onto the profile-resolved
    // agent the same way it already applies the global ``mcp_config``. The
    // toggle therefore applies to both launch paths, and the client must not
    // re-send it here (``agent_profile_id`` and ``agent_settings`` are
    // mutually exclusive).
    ...(options.agentProfileId
      ? { agent_profile_id: options.agentProfileId }
      : { agent_settings: agentSettings }),
    workspace: conversationSettings.workspace,
    // The agent-server caches each client tool's schema per tool *name* for the
    // life of the process and rejects a re-registration with a different schema
    // (`ClientToolSchemaConflictError`). Editing either schema below therefore
    // requires restarting a long-running dev agent-server before new
    // conversations can start.
    client_tools:
      launchAgentKind === "openhands"
        ? [
            CANVAS_UI_CLIENT_TOOL,
            ...(isBot ? [] : [LAUNCH_CHILD_CONVERSATION_CLIENT_TOOL]),
            ...(options.studioTool
              ? [STUDIO_CLIENT_TOOLS[options.studioTool]]
              : []),
          ]
        : [],
    confirmation_policy:
      getConversationConfirmationPolicy(conversationSettings),
    max_iterations:
      typeof conversationSettings.max_iterations === "number"
        ? conversationSettings.max_iterations
        : 500,
    stuck_detection: true,
    autotitle: true,
    ...(options.titleLlmProfile
      ? { title_llm_profile: options.titleLlmProfile }
      : {}),
    worktree: options.worktree ?? true,
  };

  // A profile launch resolves the ACP server server-side, so don't stamp the
  // tag from current settings (it may not match the launched profile).
  if (!options.agentProfileId && acpServerTag) {
    payload.tags = { [ACP_SERVER_TAG_KEY]: acpServerTag };
  }

  // ``secrets_encrypted`` makes the agent-server decrypt request secrets at
  // conversation start. Non-ACP conversations need it for encrypted LLM keys.
  // ACP normally carries provider credentials as LookupSecrets, so avoid
  // forcing a cipher on fresh ACP-only backends. The exception is MCP:
  // encrypted settings round-trip mcp_config secrets as Fernet tokens,
  // and ACP forwards mcp_config directly to the subprocess.
  if (
    !options.agentProfileId &&
    options.secretsEncrypted &&
    (!acpMode || hasEncryptedMcpSecrets(agentSettings.mcp_config))
  ) {
    payload.secrets_encrypted = true;
  }

  if (options.conversationId) {
    payload.conversation_id = options.conversationId;
  }

  if (options.parentConversationId) {
    payload.parent_conversation_id = options.parentConversationId;
  }

  const securityAnalyzer =
    getConversationSecurityAnalyzer(conversationSettings);
  if (securityAnalyzer) {
    payload.security_analyzer = securityAnalyzer;
  }

  if (conversationSettings.initial_message) {
    payload.initial_message = conversationSettings.initial_message;
  }

  if (conversationSettings.plugins) {
    payload.plugins = conversationSettings.plugins;
  }

  if (conversationSettings.hook_config) {
    payload.hook_config = conversationSettings.hook_config;
  }

  const toolModuleQualnames = {
    ...((conversationSettings.tool_module_qualnames as
      | Record<string, string>
      | undefined) ?? {}),
  };
  delete toolModuleQualnames[LEGACY_CANVAS_UI_TOOL_NAME];
  delete toolModuleQualnames[CANVAS_UI_CLIENT_TOOL_NAME];
  delete toolModuleQualnames[LAUNCH_CHILD_CONVERSATION_TOOL_NAME];
  delete toolModuleQualnames[ONBOARDING_CONTROL_TOOL_NAME];
  delete toolModuleQualnames[MODERNIZATION_CONTROL_TOOL_NAME];
  delete toolModuleQualnames[SYNTH_CONTROL_TOOL_NAME];
  delete toolModuleQualnames[TEST_CONTROL_TOOL_NAME];
  delete toolModuleQualnames[BOT_CONTROL_TOOL_NAME];
  if (Object.keys(toolModuleQualnames).length > 0) {
    payload.tool_module_qualnames = toolModuleQualnames;
  }

  if (conversationSettings.agent_definitions) {
    payload.agent_definitions = conversationSettings.agent_definitions;
  }

  // Every saved secret rides as a LookupSecret the agent-server resolves back
  // from its own store at spawn time — ``request.secrets`` is the sole channel,
  // uniform for ACP and non-ACP (agent-canvas#1039). For ACP the resolution
  // runs off the event loop (software-agent-sdk#3510, >=1.25.0), so the loopback
  // fetch can't deadlock.
  if (options.customSecrets && options.customSecrets.length > 0) {
    payload.secrets = savedSecretRefs(options.customSecrets);
  }

  return payload;
}

export const SUBSCRIPTION_LOGIN_REQUIRED_ERROR =
  "Connect your ChatGPT subscription before starting a conversation with this LLM profile.";

/**
 * Throws if a ChatGPT subscription LLM profile is not connected.
 * Called before conversation creation and LLM profile switch only — not on
 * subsequent message sends or conversation resume. The agent-server must handle
 * mid-conversation token expiry gracefully.
 */
export async function assertSubscriptionAuthReady(
  agentSettings: Record<string, unknown>,
): Promise<void> {
  const llm = toRecord(agentSettings.llm);
  if (!isSubscriptionLlmConfig(llm)) return;

  const status = await LLMSubscriptionService.getOpenAIStatus();
  if (!status.connected) {
    throw new Error(SUBSCRIPTION_LOGIN_REQUIRED_ERROR);
  }
}

export async function buildStartConversationRequestWithEncryptedSettings(options: {
  settings: Settings;
  query?: string;
  conversationInstructions?: string;
  /**
   * Appended to `agent_context.system_message_suffix` -- a genuine system
   * prompt, unlike `conversationInstructions`, which is glued onto the first
   * user message and doubles as the conversation title on the cloud path.
   */
  extraSystemSuffix?: string;
  studioTool?: StudioClientToolName;
  plugins?: PluginSpec[];
  conversationId?: string;
  parentConversationId?: string;
  workingDir?: string;
  worktree?: boolean;
  agentProfileId?: string;
  agentProfileKind?: AgentKind;
  titleLlmProfile?: string;
  selectedRepository?: string | null;
  selectedBranch?: string | null;
  /**
   * Encrypted config of the LLM profile to start on. The settings are read
   * again below for their encrypted secrets, so a model picked for this
   * conversation must be applied to that copy or it is lost.
   */
  llmConfig?: Record<string, unknown>;
}): Promise<Record<string, unknown>> {
  const { SecretsService } = await import("./secrets-service");

  const [settingsResult, customSecrets, runtimeServicesInfo] =
    await Promise.all([
      SettingsService.getSettingsForConversation(),
      SecretsService.getSecrets(),
      fetchBackendRuntimeServicesInfo(),
    ]);

  const { conversationSettings, secretsEncrypted } = settingsResult;
  const agentSettings = options.llmConfig
    ? {
        ...settingsResult.agentSettings,
        llm: options.llmConfig as SettingsValue,
      }
    : settingsResult.agentSettings;

  // A profile launch resolves the LLM server-side, so the current-settings
  // subscription check doesn't apply (and can't see the profile's LLM).
  if (!options.agentProfileId) {
    await assertSubscriptionAuthReady(agentSettings);
  }

  return buildStartConversationRequest({
    ...options,
    encryptedAgentSettings: agentSettings,
    encryptedConversationSettings: conversationSettings,
    secretsEncrypted,
    customSecrets,
    runtimeServicesInfo,
  });
}

export function emptyHooksResponse(): GetHooksResponse {
  return { hooks: [] };
}
