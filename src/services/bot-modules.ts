import type { AutomationRun } from "#/types/automation";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import EventService from "#/api/event-service/event-service.api";
import AutomationService from "#/api/automation-service/automation-service.api";
import AgentOpsService, {
  isAgentOpsSupportedBackend,
} from "#/api/agentops-service/agentops-service.api";
import { RagService, isRagAvailable } from "#/api/rag/rag-service.api";
import { readRecords } from "#/api/workspace-memory/workspace-memory-store.api";
import { getActiveBackend } from "#/api/backend-registry/active-store";
import type { StudioClientToolName } from "#/api/agent-server-adapter";
import { TEST_CONTROL_TOOL_NAME } from "#/constants/test-control";
import { SYNTH_CONTROL_TOOL_NAME } from "#/constants/synth-control";
import { MODERNIZATION_CONTROL_TOOL_NAME } from "#/constants/modernization-control";
import { NEOTEST_SYSTEM_BRIEF } from "#/components/features/testing/brief";
import { SYNTH_SYSTEM_BRIEF } from "#/components/features/synth/brief";
import { NEOME_SYSTEM_BRIEF } from "#/components/features/modernization/brief";
import { launchWithRea } from "#/lib/modernization/rea-mcp";
import { eventTokenTotal } from "#/lib/real-usage/event-tokens";
import { savingsMonthKey } from "#/lib/workspace-memory/savings";
import { computeWorkspaceId } from "#/lib/workspace-memory";
import { listPending } from "#/services/neo-brain";
import { resolveActiveTeam } from "#/lib/data-platform/repositories/repository-identity";
import { teamRepository } from "#/lib/data-platform/repositories/team-repository";
import { buildGitHubEventTrigger } from "#/utils/automation-event-trigger";
import {
  applyAppearance,
  currentAppearance,
  isAppearanceMode,
  persistAppearance,
  readPersistedAppearance,
} from "#/themes/appearance";
import { latestReport, useTestStudioStore } from "#/stores/test-studio-store";
import { useSynthStudioStore } from "#/stores/synth-studio-store";
import {
  planProgress,
  useModernizationStudioStore,
} from "#/stores/modernization-studio-store";
import { useKnowledgeStore } from "#/stores/knowledge-store";
import { useRealUsageStore } from "#/stores/real-usage-store";
import { isMessageEvent } from "#/types/agent-server/type-guards";
import type { OpenHandsEvent } from "#/types/agent-server/core";
import type { BotModule } from "#/lib/bots/model";
import { levelOf } from "#/lib/bots/model";
import { type BotRecord, activeMission, listBots } from "#/stores/bots-store";

/**
 * What a bot can do in each part of Neo.
 *
 * Every action here calls the same stores and services the product's own
 * pages call, with the user's session: a bot has no back door. Each action
 * declares its effect so `bot-control` can hold it for approval:
 *   read   — looks, changes nothing;
 *   change — creates or starts something the user can see and undo;
 *   risky  — deletes, switches off, or commits to recurring spend.
 *
 * Adding an action never changes the `bot_control` tool schema: `help`
 * documents actions at run time.
 *
 * @spec NB-004 — Module actions
 */

/** "always_ask" waits for the user's click at every autonomy level. */
export type ActionEffect = "read" | "change" | "risky" | "always_ask";

export interface ModuleContext {
  bot: BotRecord;
  conversationId: string | null;
}

export type ActionOutcome =
  | {
      ok: true;
      /** One line for the bot's activity feed. */
      summary: string;
      data: Record<string, unknown>;
      link?: { path: string; label: string };
    }
  | { ok: false; reason: string; guidance?: string };

export interface ModuleAction {
  description: string;
  /** Argument shape, as shown to the agent by `help`. */
  args: string;
  effect: ActionEffect;
  /** When what is asked for decides the effect; `effect` is the strictest. */
  effectOf?: (args: Record<string, unknown>, bot: BotRecord) => ActionEffect;
  /** What an approval card says instead of the raw arguments. */
  explain?: (args: Record<string, unknown>, bot: BotRecord) => string;
  run: (
    args: Record<string, unknown>,
    context: ModuleContext,
  ) => Promise<ActionOutcome>;
}

export interface ModuleSpec {
  title: string;
  description: string;
  /** Where this module lives in the app. */
  path: string;
  actions: Record<string, ModuleAction>;
}

/* ── Helpers ───────────────────────────────────────────────────────────── */

const fail = (reason: string, guidance?: string): ActionOutcome => ({
  ok: false,
  reason,
  ...(guidance ? { guidance } : {}),
});

const text = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";

const clip = (value: string, max: number): string =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;

/** Dollars as a bot reads them out: summed floats end in ...0000001. */
function usd(value: number | null | undefined): number | null {
  return typeof value === "number" ? Math.round(value * 10000) / 10000 : null;
}

function limitOf(value: unknown, fallback: number, max: number): number {
  const n =
    typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.max(1, Math.min(max, Math.round(n)));
}

function errorText(error: unknown): string {
  if (error instanceof Error) return clip(error.message, 240);
  return clip(String(error), 240);
}

/** The folder the bot's own conversation works in, when it has one. */
export async function botWorkingDir(
  context: ModuleContext,
): Promise<string | null> {
  if (context.bot.home.kind === "folder") return context.bot.home.name;
  if (!context.conversationId) return null;
  try {
    const dir =
      await AgentServerConversationService.resolveConversationWorkingDir(
        context.conversationId,
      );
    return dir || null;
  } catch {
    return null;
  }
}

export async function botWorkspaceId(
  context: ModuleContext,
): Promise<string | null> {
  const dir = await botWorkingDir(context);
  if (!dir) return null;
  try {
    return computeWorkspaceId(getActiveBackend().backend.id, dir);
  } catch {
    return null;
  }
}

function agentText(event: OpenHandsEvent): string {
  if (!isMessageEvent(event) || event.source !== "agent") return "";
  return event.llm_message.content
    .map((part) => ("text" in part ? part.text : ""))
    .join(" ")
    .trim();
}

/** The latest thing an agent said in a conversation, read over REST. */
export async function latestAgentMessage(
  conversationId: string,
): Promise<string> {
  const page = await EventService.searchEvents(conversationId, null, null, {
    limit: 30,
    sortOrder: "TIMESTAMP_DESC",
  });
  const items = Array.isArray(page.items) ? page.items : [];
  for (const event of items) {
    const said = agentText(event);
    if (said) return clip(said, 1200);
  }
  return "";
}

export async function conversationStatus(
  conversationId: string,
): Promise<string> {
  try {
    const info = await AgentServerConversationService.getRuntimeConversation(
      conversationId,
      null,
      null,
    );
    return String(info.status);
  } catch (error) {
    const status =
      (error as { status?: number; response?: { status?: number } })?.response
        ?.status ?? (error as { status?: number })?.status;
    return status === 404 ? "missing" : "unknown";
  }
}

/* ── Studio launch (Test, Synth, ME) ───────────────────────────────────── */

const STUDIO_START = {
  testing: {
    tool: TEST_CONTROL_TOOL_NAME,
    brief: NEOTEST_SYSTEM_BRIEF,
    title: (name: string) => `Neo Test: ${name}`,
    prompt:
      "Start: call describe, read the KT docs and the project, record the stack, then propose a test plan covering every kind that applies.",
  },
  synth: {
    tool: SYNTH_CONTROL_TOOL_NAME,
    brief: SYNTH_SYSTEM_BRIEF,
    title: (name: string) => `Neo Synth · ${name}`,
    prompt:
      "Start: call describe, then discover the data model of this application and record it in the studio.",
  },
  modernize: {
    tool: MODERNIZATION_CONTROL_TOOL_NAME,
    brief: NEOME_SYSTEM_BRIEF,
    title: (name: string) => `Neo ME · ${name}`,
    prompt:
      "Let's modernize this application. Start by understanding it: inventory the stack, read the knowledge docs if present, reverse-engineer with REA, and record what you find. Then interview me about the target.",
  },
} as const satisfies Record<
  string,
  {
    tool: StudioClientToolName;
    brief: string;
    title: (name: string) => string;
    prompt: string;
  }
>;

type StudioKind = keyof typeof STUDIO_START;

async function launchStudioConversation(
  kind: StudioKind,
  name: string,
  folder: string,
  extraPrompt: string,
): Promise<string> {
  const start = STUDIO_START[kind];
  const task = await AgentServerConversationService.createConversation({
    initialUserMsg: extraPrompt
      ? `${start.prompt}\n\nFrom the bot that started this project: ${extraPrompt}`
      : start.prompt,
    extraSystemSuffix: start.brief,
    studioTool: start.tool,
    workingDirOverride: folder,
    workspaceMode: "local_repo",
  });
  const id = task.app_conversation_id ?? task.id;
  void AgentServerConversationService.updateConversationTitle(
    id,
    start.title(name),
  ).catch(() => undefined);
  return id;
}

function folderName(path: string): string {
  const parts = path.replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

async function studioFolder(
  args: Record<string, unknown>,
  context: ModuleContext,
): Promise<string | null> {
  return text(args.folder) || (await botWorkingDir(context));
}

const NO_FOLDER_GUIDANCE =
  "Pass args.folder (an absolute path on the agent server), or give this bot a home workspace in its settings.";

const STUDIO_WATCH_NOTE =
  "The studio agent runs in its own conversation. Its workbench fills in while the studio page is open; tell the user to open the link, and check back with the module's status action.";

/* ── Modules ───────────────────────────────────────────────────────────── */

const conversations: ModuleSpec = {
  title: "Conversations",
  description:
    "Agent conversations: list them, start one, message one, read its status.",
  path: "/conversations",
  actions: {
    list: {
      description: "Recent conversations with their status.",
      args: "{ limit?: number (max 30) }",
      effect: "read",
      run: async (args) => {
        const page = await AgentServerConversationService.searchConversations(
          limitOf(args.limit, 12, 30),
        );
        const items = (page.items ?? []).map((c) => ({
          id: c.id,
          title: c.title ?? "",
          status: c.execution_status ?? "unknown",
          repository: c.selected_repository ?? null,
        }));
        return {
          ok: true,
          summary: `Listed ${items.length} conversation(s)`,
          data: { conversations: items },
        };
      },
    },
    status: {
      description: "One conversation's status and its latest agent message.",
      args: "{ conversation_id: string }",
      effect: "read",
      run: async (args) => {
        const id = text(args.conversation_id);
        if (!id) return fail("missing_conversation_id");
        const [status, said] = await Promise.all([
          conversationStatus(id),
          latestAgentMessage(id).catch(() => ""),
        ]);
        return {
          ok: true,
          summary: `Checked conversation ${id.slice(0, 8)} (${status})`,
          data: { conversation_id: id, status, latest_agent_message: said },
          link: { path: `/conversations/${id}`, label: "Conversation" },
        };
      },
    },
    start: {
      description:
        "Start a new agent conversation with a task. It works in this bot's workspace unless folder is given. Prefer the delegate command when you will lead the work.",
      args: "{ task: string, title?: string, folder?: string }",
      effect: "change",
      run: async (args, context) => {
        const task = text(args.task);
        if (!task) return fail("missing_task");
        const folder = await studioFolder(args, context);
        const started = await AgentServerConversationService.createConversation(
          {
            initialUserMsg: task,
            ...(folder
              ? {
                  workingDirOverride: folder,
                  workspaceMode: "local_repo" as const,
                }
              : {}),
          },
        );
        const id = started.app_conversation_id ?? started.id;
        const title = text(args.title);
        if (title) {
          void AgentServerConversationService.updateConversationTitle(
            id,
            title,
          ).catch(() => undefined);
        }
        return {
          ok: true,
          summary: `Started a conversation: ${clip(title || task, 80)}`,
          data: { conversation_id: id, folder },
          link: {
            path: `/conversations/${id}`,
            label: title || "Conversation",
          },
        };
      },
    },
    send: {
      description: "Send a message to an existing conversation.",
      args: "{ conversation_id: string, message: string }",
      effect: "change",
      run: async (args) => {
        const id = text(args.conversation_id);
        const message = text(args.message);
        if (!id || !message) return fail("missing_conversation_id_or_message");
        await AgentServerConversationService.sendMessage(id, {
          role: "user",
          content: [{ type: "text", text: message }],
        });
        return {
          ok: true,
          summary: `Messaged conversation ${id.slice(0, 8)}`,
          data: { conversation_id: id, sent: true },
          link: { path: `/conversations/${id}`, label: "Conversation" },
        };
      },
    },
    pause: {
      description: "Pause a running conversation.",
      args: "{ conversation_id: string }",
      effect: "risky",
      run: async (args) => {
        const id = text(args.conversation_id);
        if (!id) return fail("missing_conversation_id");
        const { pauseConversation } =
          await import("#/hooks/mutation/conversation-mutation-utils");
        await pauseConversation(id);
        return {
          ok: true,
          summary: `Paused conversation ${id.slice(0, 8)}`,
          data: { conversation_id: id, paused: true },
        };
      },
    },
  },
};

function knowledgeRepositories() {
  return Object.entries(useKnowledgeStore.getState().byRepositoryId).map(
    ([id, state]) => ({ id, state }),
  );
}

function scorePage(
  terms: string[],
  page: { title: string; description: string; contentMarkdown: string },
): number {
  const title = page.title.toLowerCase();
  const description = page.description.toLowerCase();
  const body = page.contentMarkdown.toLowerCase();
  return terms.reduce((score, term) => {
    let next = score;
    if (title.includes(term)) next += 6;
    if (description.includes(term)) next += 3;
    if (body.includes(term)) next += 1;
    return next;
  }, 0);
}

function snippet(body: string, terms: string[]): string {
  const lower = body.toLowerCase();
  const at = terms
    .map((term) => lower.indexOf(term))
    .filter((index) => index >= 0)
    .sort((a, b) => a - b)[0];
  if (at === undefined) return clip(body.trim(), 240);
  return clip(body.slice(Math.max(0, at - 80)).trim(), 280);
}

const knowledge: ModuleSpec = {
  title: "Knowledge (KT docs)",
  description:
    "Generated architecture pages for each repository: list, search and read them.",
  path: "/kt",
  actions: {
    list: {
      description: "Repositories that have KT docs loaded, with page counts.",
      args: "{}",
      effect: "read",
      run: async () => {
        const repositories = knowledgeRepositories().map(({ id, state }) => ({
          repository_id: id,
          status: state.status,
          commit: state.knowledge?.commitSha ?? null,
          pages: state.knowledge?.pages.length ?? 0,
          title: state.knowledge?.title ?? "",
        }));
        return {
          ok: true,
          summary: `Listed KT docs for ${repositories.length} repository(ies)`,
          data: {
            repositories,
            ...(repositories.length === 0
              ? {
                  note: "No KT docs are loaded in this browser. Docs are generated from the Knowledge page; in a repository workspace they are also on disk at .neodevex/kt/INDEX.md.",
                }
              : {}),
          },
          link: { path: "/kt", label: "Knowledge" },
        };
      },
    },
    pages: {
      description: "The pages of one repository's KT docs.",
      args: "{ repository_id: string }",
      effect: "read",
      run: async (args) => {
        const id = text(args.repository_id);
        const docs = useKnowledgeStore.getState().byRepositoryId[id]?.knowledge;
        if (!docs)
          return fail(
            "no_kt_docs",
            "Call list for the repository ids that have docs.",
          );
        return {
          ok: true,
          summary: `Read the KT index of ${id}`,
          data: {
            repository_id: id,
            summary: clip(docs.summary, 800),
            pages: docs.pages.map((page) => ({
              id: page.id,
              title: page.title,
              description: clip(page.description, 200),
              importance: page.importance,
            })),
          },
          link: { path: `/kt/${encodeURIComponent(id)}`, label: docs.title },
        };
      },
    },
    read: {
      description: "One KT page in full (long pages are returned in parts).",
      args: "{ repository_id: string, page_id: string, offset?: number }",
      effect: "read",
      run: async (args) => {
        const id = text(args.repository_id);
        const pageId = text(args.page_id);
        const page = useKnowledgeStore
          .getState()
          .byRepositoryId[id]?.knowledge?.pages.find((p) => p.id === pageId);
        if (!page) return fail("no_such_page");
        const offset = Math.max(0, Number(args.offset) || 0);
        const part = page.contentMarkdown.slice(offset, offset + 8000);
        const next = offset + part.length;
        return {
          ok: true,
          summary: `Read KT page "${page.title}"`,
          data: {
            title: page.title,
            content: part,
            files: page.relevantFiles.slice(0, 20),
            ...(next < page.contentMarkdown.length
              ? { next_offset: next }
              : {}),
          },
          link: {
            path: `/kt/${encodeURIComponent(id)}/${encodeURIComponent(pageId)}`,
            label: page.title,
          },
        };
      },
    },
    search: {
      description: "Find KT pages that mention the words in a query.",
      args: "{ query: string, repository_id?: string }",
      effect: "read",
      run: async (args) => {
        const terms = text(args.query)
          .toLowerCase()
          .split(/[^a-z0-9_]+/)
          .filter((term) => term.length > 2);
        if (terms.length === 0) return fail("empty_query");
        const only = text(args.repository_id);
        const hits = knowledgeRepositories()
          .filter(({ id }) => !only || id === only)
          .flatMap(({ id, state }) =>
            (state.knowledge?.pages ?? []).map((page) => ({
              repository_id: id,
              page_id: page.id,
              title: page.title,
              score: scorePage(terms, page),
              snippet: snippet(page.contentMarkdown, terms),
            })),
          )
          .filter((hit) => hit.score > 0)
          .sort((a, b) => b.score - a.score)
          .slice(0, 6);
        return {
          ok: true,
          summary: `Searched KT docs for "${clip(text(args.query), 60)}" (${hits.length} hit(s))`,
          data: { hits },
        };
      },
    },
  },
};

function testProjectReadout(
  project: ReturnType<typeof useTestStudioStore.getState>["projects"][string],
) {
  const report = latestReport(project);
  return {
    project_id: project.id,
    name: project.name,
    status: project.status,
    source: project.source.name,
    suites_planned: project.plan.length,
    runs: project.runs.length,
    open_findings: project.findings.filter((f) => f.status === "open").length,
    latest_run: report
      ? {
          verdict: report.gates.verdict,
          tests: report.counts,
          line_coverage_pct: report.coverage?.lines.pct ?? null,
          finished_at: report.finishedAt,
        }
      : null,
  };
}

const testing: ModuleSpec = {
  title: "Neo Test",
  description:
    "Testing studio: projects, plans, runs with parsed results, gates, findings.",
  path: "/testing",
  actions: {
    list: {
      description: "Test projects with their latest run verdict and counts.",
      args: "{}",
      effect: "read",
      run: async () => {
        const projects = Object.values(
          useTestStudioStore.getState().projects,
        ).map(testProjectReadout);
        return {
          ok: true,
          summary: `Listed ${projects.length} test project(s)`,
          data: { projects },
          link: { path: "/testing", label: "Neo Test" },
        };
      },
    },
    status: {
      description:
        "One test project in detail: gates, failures by suite, open findings.",
      args: "{ project_id: string }",
      effect: "read",
      run: async (args) => {
        const project =
          useTestStudioStore.getState().projects[text(args.project_id)];
        if (!project) return fail("no_such_project");
        const report = latestReport(project);
        return {
          ok: true,
          summary: `Checked test project "${project.name}"`,
          data: {
            ...testProjectReadout(project),
            gates: report?.gates.results.slice(0, 20) ?? [],
            kinds_not_run: report?.kindsNotRun ?? [],
            findings: project.findings.slice(-12).map((finding) => ({
              id: finding.id,
              title: finding.title,
              severity: finding.severity,
              status: finding.status,
            })),
            summary: project.report?.summary ?? null,
          },
          link: { path: `/testing/${project.id}`, label: project.name },
        };
      },
    },
    create: {
      description:
        "Create a Neo Test project for a folder and start its testing agent.",
      args: "{ name?: string, folder?: string, focus?: string }",
      effect: "change",
      run: async (args, context) => {
        const folder = await studioFolder(args, context);
        if (!folder) return fail("no_workspace", NO_FOLDER_GUIDANCE);
        const store = useTestStudioStore.getState();
        const name = text(args.name) || folderName(folder);
        const project = store.createProject({
          name,
          source: { kind: "folder", name: folder },
        });
        try {
          const id = await launchStudioConversation(
            "testing",
            name,
            folder,
            text(args.focus),
          );
          store.setConversationId(project.id, id);
        } catch (error) {
          store.removeProject(project.id);
          return fail("launch_failed", errorText(error));
        }
        return {
          ok: true,
          summary: `Created test project "${name}"`,
          data: {
            project_id: project.id,
            name,
            folder,
            note: STUDIO_WATCH_NOTE,
          },
          link: { path: `/testing/${project.id}`, label: name },
        };
      },
    },
  },
};

const synth: ModuleSpec = {
  title: "Neo Synth",
  description:
    "Synthetic data studio: data models, generated datasets, validation, privacy.",
  path: "/synth",
  actions: {
    list: {
      description: "Synth projects with entity counts and their latest run.",
      args: "{}",
      effect: "read",
      run: async () => {
        const projects = Object.values(
          useSynthStudioStore.getState().projects,
        ).map((project) => {
          const run = project.runs[project.runs.length - 1];
          return {
            project_id: project.id,
            name: project.name,
            status: project.status,
            source: project.source.name,
            entities: project.model.entities.length,
            runs: project.runs.length,
            latest_run: run
              ? {
                  rows: run.rowsTotal,
                  valid: run.validation.ok,
                  checks_passed: run.validation.checksPassed,
                  checks_total: run.validation.checksTotal,
                }
              : null,
          };
        });
        return {
          ok: true,
          summary: `Listed ${projects.length} Synth project(s)`,
          data: { projects },
          link: { path: "/synth", label: "Neo Synth" },
        };
      },
    },
    status: {
      description: "One Synth project: entities, rules, runs and verification.",
      args: "{ project_id: string }",
      effect: "read",
      run: async (args) => {
        const project =
          useSynthStudioStore.getState().projects[text(args.project_id)];
        if (!project) return fail("no_such_project");
        return {
          ok: true,
          summary: `Checked Synth project "${project.name}"`,
          data: {
            project_id: project.id,
            name: project.name,
            status: project.status,
            entities: project.model.entities.map((entity) => ({
              name: entity.name,
              fields: entity.fields.length,
            })),
            runs: project.runs.slice(-5).map((run) => ({
              id: run.id,
              scenario: run.scenarioName,
              rows: run.rowsTotal,
              valid: run.validation.ok,
              checks_passed: run.validation.checksPassed,
              checks_total: run.validation.checksTotal,
              verification: run.verification ?? null,
            })),
            open_questions: project.questions.filter(
              (q) => q.status !== "answered",
            ).length,
            summary: project.report?.summary ?? null,
          },
          link: { path: `/synth/${project.id}`, label: project.name },
        };
      },
    },
    create: {
      description:
        "Create a Neo Synth project for a folder and start its data agent.",
      args: "{ name?: string, folder?: string, focus?: string }",
      effect: "change",
      run: async (args, context) => {
        const folder = await studioFolder(args, context);
        if (!folder) return fail("no_workspace", NO_FOLDER_GUIDANCE);
        const store = useSynthStudioStore.getState();
        const name = text(args.name) || folderName(folder);
        const project = store.createProject({
          name,
          source: { kind: "folder", name: folder },
        });
        try {
          const id = await launchStudioConversation(
            "synth",
            name,
            folder,
            text(args.focus),
          );
          store.setConversationId(project.id, id);
        } catch (error) {
          store.removeProject(project.id);
          return fail("launch_failed", errorText(error));
        }
        return {
          ok: true,
          summary: `Created Synth project "${name}"`,
          data: {
            project_id: project.id,
            name,
            folder,
            note: STUDIO_WATCH_NOTE,
          },
          link: { path: `/synth/${project.id}`, label: name },
        };
      },
    },
  },
};

const modernize: ModuleSpec = {
  title: "Neo ME (modernization)",
  description:
    "Modernization studio: discovery, plan, approvals, migration progress, parity.",
  path: "/modernize",
  actions: {
    list: {
      description: "Modernization projects with plan progress.",
      args: "{}",
      effect: "read",
      run: async () => {
        const projects = Object.values(
          useModernizationStudioStore.getState().projects,
        ).map((project) => {
          const progress = planProgress(project.plan);
          return {
            project_id: project.id,
            name: project.name,
            status: project.status,
            source: project.source.name,
            steps_done: progress.done,
            steps_total: progress.total,
            approvals_pending: project.approvals.filter(
              (a) => a.status === "pending",
            ).length,
          };
        });
        return {
          ok: true,
          summary: `Listed ${projects.length} modernization project(s)`,
          data: { projects },
          link: { path: "/modernize", label: "Neo ME" },
        };
      },
    },
    status: {
      description:
        "One modernization: plan steps, verification numbers, pending approvals, checkpoints.",
      args: "{ project_id: string }",
      effect: "read",
      run: async (args) => {
        const project =
          useModernizationStudioStore.getState().projects[
            text(args.project_id)
          ];
        if (!project) return fail("no_such_project");
        const progress = planProgress(project.plan);
        return {
          ok: true,
          summary: `Checked modernization "${project.name}"`,
          data: {
            project_id: project.id,
            name: project.name,
            status: project.status,
            steps_done: progress.done,
            steps_total: progress.total,
            plan: project.plan.slice(0, 30).map((step) => ({
              id: step.id,
              title: step.title,
              status: step.status,
            })),
            stats: project.stats,
            approvals_pending: project.approvals
              .filter((a) => a.status === "pending")
              .map((a) => ({ id: a.id, what: a.what })),
            checkpoints: project.checkpoints.length,
            report: project.report ? clip(project.report.summary, 800) : null,
          },
          link: { path: `/modernize/${project.id}`, label: project.name },
        };
      },
    },
    create: {
      description:
        "Create a Neo ME project for a legacy codebase folder and start its agent.",
      args: "{ name?: string, folder?: string, focus?: string }",
      effect: "change",
      run: async (args, context) => {
        const folder = await studioFolder(args, context);
        if (!folder) return fail("no_workspace", NO_FOLDER_GUIDANCE);
        const store = useModernizationStudioStore.getState();
        const name = text(args.name) || folderName(folder);
        let reaTools: "present" | "added" | "failed" = "failed";
        const project = store.createProject({
          name,
          source: { kind: "folder", name: folder },
        });
        try {
          const id = await launchWithRea((rea) => {
            reaTools = rea;
            return launchStudioConversation(
              "modernize",
              name,
              folder,
              text(args.focus),
            );
          });
          store.setConversationId(project.id, id);
        } catch (error) {
          store.removeProject(project.id);
          return fail("launch_failed", errorText(error));
        }
        return {
          ok: true,
          summary: `Created modernization project "${name}"`,
          data: {
            project_id: project.id,
            name,
            folder,
            rea_tools: reaTools,
            note: STUDIO_WATCH_NOTE,
          },
          link: { path: `/modernize/${project.id}`, label: name },
        };
      },
    },
  },
};

const RAG_UNAVAILABLE = fail(
  "rag_unavailable",
  "Neo RAG needs a signed-in account on this deployment. Tell the user; do not retry.",
);

async function collectionIds(args: Record<string, unknown>): Promise<string[]> {
  if (Array.isArray(args.collection_ids)) {
    const ids = args.collection_ids.filter(
      (id): id is string => typeof id === "string" && id.length > 0,
    );
    if (ids.length) return ids;
  }
  return (await RagService.listCollections()).map((c) => c.id);
}

const rag: ModuleSpec = {
  title: "Neo RAG",
  description:
    "Team knowledge collections: search them and get answers with sources.",
  path: "/rag",
  actions: {
    collections: {
      description: "The team's knowledge collections.",
      args: "{}",
      effect: "read",
      run: async () => {
        if (!isRagAvailable()) return RAG_UNAVAILABLE;
        const collections = (await RagService.listCollections()).map((c) => ({
          id: c.id,
          name: c.name,
          description: clip(c.description ?? "", 160),
          documents: c.document_count,
          chunks: c.chunk_count,
          last_synced_at: c.last_synced_at,
        }));
        return {
          ok: true,
          summary: `Listed ${collections.length} knowledge collection(s)`,
          data: { collections },
          link: { path: "/rag", label: "Neo RAG" },
        };
      },
    },
    search: {
      description: "Passages matching a query (all collections by default).",
      args: "{ query: string, collection_ids?: string[], k?: number (max 12) }",
      effect: "read",
      run: async (args) => {
        if (!isRagAvailable()) return RAG_UNAVAILABLE;
        const query = text(args.query);
        if (!query) return fail("empty_query");
        const ids = await collectionIds(args);
        if (ids.length === 0) return fail("no_collections");
        const response = await RagService.search(ids, query, {
          k: limitOf(args.k, 6, 12),
        });
        return {
          ok: true,
          summary: `Searched knowledge for "${clip(query, 60)}" (${response.results.length} passage(s))`,
          data: {
            results: response.results.map((hit) => ({
              n: hit.n,
              title: hit.title,
              heading: hit.heading_path,
              source: hit.source_name,
              uri: hit.uri,
              content: clip(hit.content, 700),
            })),
          },
        };
      },
    },
    answer: {
      description:
        "A grounded answer with numbered sources. `found: false` means the sources do not cover it.",
      args: "{ question: string, collection_ids?: string[] }",
      effect: "read",
      run: async (args) => {
        if (!isRagAvailable()) return RAG_UNAVAILABLE;
        const question = text(args.question);
        if (!question) return fail("empty_question");
        const ids = await collectionIds(args);
        if (ids.length === 0) return fail("no_collections");
        const response = await RagService.answer(ids, question);
        return {
          ok: true,
          summary: `Asked knowledge: "${clip(question, 70)}"`,
          data: {
            found: response.found,
            answer: response.answer,
            cited: response.cited,
            sources: response.sources
              .filter((hit) => response.cited.includes(hit.n))
              .map((hit) => ({
                n: hit.n,
                title: hit.title,
                uri: hit.uri,
                source: hit.source_name,
              })),
          },
        };
      },
    },
  },
};

const GITHUB_EVENTS = [
  "issue_opened",
  "issue_comment",
  "pr_opened",
  "push",
  "ci_failed",
] as const;
type GithubEvent = (typeof GITHUB_EVENTS)[number];

/** One comma part of a cron field: `*`, `5`, `1-5`, `MON`, `MON-FRI`, each with an optional `/step`. */
const CRON_PART = /^(\*|\d+(-\d+)?|[A-Za-z]{3}(-[A-Za-z]{3})?)(\/\d+)?$/;

export function isCronExpression(value: string): boolean {
  const fields = value.trim().split(/\s+/);
  return (
    fields.length === 5 &&
    fields.every((field) =>
      field.split(",").every((part) => CRON_PART.test(part)),
    )
  );
}

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export interface AutomationRequest {
  name: string;
  prompt: string;
  cron?: string;
  github?: { event: string; repository: string; match?: string };
  repository?: string;
  /** Saved profile the runs use; without it they use the active profile. */
  model?: string;
}

export type AutomationCreated =
  | { ok: true; automationId: string; trigger: string }
  | { ok: false; reason: string; guidance?: string };

/** What a bot may say about an automation's last run. */
function describeLastRun(
  run: AutomationRun | null | undefined,
  lastTriggeredAt: string | null | undefined,
): { at: string; status?: string } | "never" | "unknown" {
  if (run) return { at: run.started_at, status: run.status };
  if (lastTriggeredAt) return { at: lastTriggeredAt };
  return run === null ? "never" : "unknown";
}

/** Shared by the automations module and the `schedule` command. */
export async function createBotAutomation(
  request: AutomationRequest,
): Promise<AutomationCreated> {
  const name = request.name.trim();
  const prompt = request.prompt.trim();
  if (!name || !prompt) return { ok: false, reason: "missing_name_or_prompt" };
  let trigger: Record<string, string>;
  let label: string;
  if (request.github) {
    const event = request.github.event as GithubEvent;
    if (!GITHUB_EVENTS.includes(event)) {
      return {
        ok: false,
        reason: "unknown_github_event",
        guidance: `Use one of: ${GITHUB_EVENTS.join(", ")}.`,
      };
    }
    try {
      trigger = buildGitHubEventTrigger(
        event,
        request.github.repository,
        request.github.match || undefined,
      ) as Record<string, string>;
    } catch (error) {
      return {
        ok: false,
        reason: "bad_repository",
        guidance: errorText(error),
      };
    }
    label = `${event} on ${request.github.repository}`;
  } else if (request.cron && isCronExpression(request.cron)) {
    trigger = {
      type: "cron",
      schedule: request.cron.trim(),
      timezone: browserTimeZone(),
    };
    label = `${request.cron.trim()} (${browserTimeZone()})`;
  } else {
    return {
      ok: false,
      reason: "missing_trigger",
      guidance:
        'Give either cron (five fields, e.g. "0 9 * * 1-5") or github { event, repository }.',
    };
  }
  const repository = (
    request.repository ??
    request.github?.repository ??
    ""
  ).trim();
  const created = await AutomationService.createAutomationDraft({
    name,
    prompt,
    trigger,
    enabled: true,
    ...(request.model ? { model: request.model } : {}),
    ...(repository
      ? {
          repos: [
            {
              url: repository,
              ...(repository.includes("://") || repository.startsWith("git@")
                ? {}
                : { provider: "github" }),
            },
          ],
        }
      : {}),
  });
  const id = typeof created.id === "string" ? created.id : "";
  return { ok: true, automationId: id, trigger: label };
}

const automations: ModuleSpec = {
  title: "Automations",
  description:
    "Scheduled and event-driven agent runs: list, inspect runs, create, enable or pause, run now.",
  path: "/automations",
  actions: {
    list: {
      description: "Automations with their trigger and whether they are on.",
      args: "{}",
      effect: "read",
      run: async () => {
        const response = await AutomationService.getAutomations(50, 0);
        // `last_triggered_at` only moves for schedules: webhook, GitHub and
        // manual runs leave it empty, so the newest run is the truth.
        const lastRuns = await Promise.all(
          response.automations.map((a) =>
            AutomationService.getAutomationRuns(a.id, 1, 0).then(
              (page) => page.runs[0] ?? null,
              () => undefined,
            ),
          ),
        );
        const items = response.automations.map((a, index) => ({
          id: a.id,
          name: a.name,
          enabled: a.enabled,
          trigger:
            a.trigger.type === "cron" || a.trigger.schedule
              ? `cron ${a.trigger.schedule ?? ""}`.trim()
              : `event ${a.trigger.source ?? ""} ${String(a.trigger.on ?? "")}`.trim(),
          repository: a.repository ?? null,
          last_run: describeLastRun(lastRuns[index], a.last_triggered_at),
        }));
        return {
          ok: true,
          summary: `Listed ${items.length} automation(s)`,
          data: { automations: items, total: response.total },
          link: { path: "/automations", label: "Automations" },
        };
      },
    },
    runs: {
      description:
        "Recent runs of one automation with status, cost and errors.",
      args: "{ automation_id: string, limit?: number (max 20) }",
      effect: "read",
      run: async (args) => {
        const id = text(args.automation_id);
        if (!id) return fail("missing_automation_id");
        const response = await AutomationService.getAutomationRuns(
          id,
          limitOf(args.limit, 8, 20),
          0,
        );
        return {
          ok: true,
          summary: `Read ${response.runs.length} run(s) of automation ${id.slice(0, 8)}`,
          data: {
            runs: response.runs.map((run) => ({
              id: run.id,
              status: run.status,
              started_at: run.started_at,
              completed_at: run.completed_at,
              cost_usd: usd(run.cost),
              error: run.error_detail ? clip(run.error_detail, 240) : null,
              conversation_id: run.conversation_id,
            })),
          },
          link: { path: `/automations/${id}`, label: "Automation" },
        };
      },
    },
    create: {
      description:
        "Create an automation that runs a prompt on a cron schedule or a GitHub event.",
      args: '{ name: string, prompt: string, cron?: "m h dom mon dow", github?: { event: "issue_opened"|"issue_comment"|"pr_opened"|"push"|"ci_failed", repository: "owner/repo", match?: string }, repository?: "owner/repo" }',
      effect: "risky",
      run: async (args) => {
        const github =
          args.github && typeof args.github === "object"
            ? (args.github as Record<string, unknown>)
            : null;
        const created = await createBotAutomation({
          name: text(args.name),
          prompt: text(args.prompt),
          cron: text(args.cron) || undefined,
          github: github
            ? {
                event: text(github.event),
                repository: text(github.repository),
                match: text(github.match) || undefined,
              }
            : undefined,
          repository: text(args.repository) || undefined,
        });
        if (!created.ok) return fail(created.reason, created.guidance);
        return {
          ok: true,
          summary: `Created automation "${text(args.name)}" (${created.trigger})`,
          data: {
            automation_id: created.automationId,
            trigger: created.trigger,
            enabled: true,
          },
          link: {
            path: created.automationId
              ? `/automations/${created.automationId}`
              : "/automations",
            label: text(args.name),
          },
        };
      },
    },
    set_enabled: {
      description:
        "Switch an automation on or off (off pauses, never deletes).",
      args: "{ automation_id: string, enabled: boolean }",
      effect: "risky",
      run: async (args) => {
        const id = text(args.automation_id);
        if (!id || typeof args.enabled !== "boolean")
          return fail("missing_automation_id_or_enabled");
        const updated = await AutomationService.toggleAutomation(
          id,
          args.enabled,
        );
        return {
          ok: true,
          summary: `${args.enabled ? "Enabled" : "Paused"} automation "${updated.name}"`,
          data: { automation_id: id, enabled: updated.enabled },
          link: { path: `/automations/${id}`, label: updated.name },
        };
      },
    },
    run_now: {
      description: "Trigger one run of an automation now.",
      args: "{ automation_id: string }",
      effect: "risky",
      run: async (args) => {
        const id = text(args.automation_id);
        if (!id) return fail("missing_automation_id");
        const run = await AutomationService.dispatchAutomation(id);
        return {
          ok: true,
          summary: `Started a run of automation ${id.slice(0, 8)}`,
          data: { run_id: run.id, status: run.status },
          link: { path: `/automations/${id}`, label: "Automation" },
        };
      },
    },
  },
};

const AGENTOPS_UNSUPPORTED = fail(
  "agentops_unavailable",
  "AgentOps runs beside a local backend; it is not available on this one.",
);

const RUN_CONTROLS = ["pause", "resume", "cancel"] as const;

const agentops: ModuleSpec = {
  title: "AgentOps",
  description:
    "Observability and governance: live runs, cost, tokens, approvals waiting, budgets.",
  path: "/agentops",
  actions: {
    summary: {
      description:
        "Today's runs, spend, tokens, failures and approvals waiting.",
      args: "{}",
      effect: "read",
      run: async () => {
        if (!isAgentOpsSupportedBackend()) return AGENTOPS_UNSUPPORTED;
        const summary = await AgentOpsService.getSummary();
        return {
          ok: true,
          summary: `Read AgentOps summary (${summary.runsToday} run(s) today)`,
          data: {
            active_runs: summary.activeRuns,
            runs_today: summary.runsToday,
            waiting_for_approval: summary.waitingForApproval,
            failures: summary.failures,
            tokens_today: summary.tokensToday,
            cost_today_usd: usd(summary.costTodayUsd),
            runs_without_reported_cost: summary.runsTodayWithoutReportedCost,
            collector: summary.collector.status,
            generated_at: summary.generatedAt,
          },
          link: { path: "/agentops", label: "AgentOps" },
        };
      },
    },
    runs: {
      description: "Agent runs, newest first; filter by status.",
      args: '{ status?: "running"|"paused"|"waiting_for_confirmation"|"finished"|"error"|"stuck", limit?: number (max 25) }',
      effect: "read",
      run: async (args) => {
        if (!isAgentOpsSupportedBackend()) return AGENTOPS_UNSUPPORTED;
        const runs = await AgentOpsService.getRuns({
          ...(text(args.status) ? { status: text(args.status) } : {}),
          limit: limitOf(args.limit, 10, 25),
        });
        return {
          ok: true,
          summary: `Listed ${runs.length} agent run(s)`,
          data: {
            runs: runs.map((run) => ({
              run_id: run.runId,
              task: clip(run.task ?? "", 140),
              status: run.status,
              phase: run.phase,
              model: run.model,
              cost_usd: usd(run.costUsd),
              tokens: run.tokens.total,
              tool_calls: run.toolCallCount,
              errors: run.errorCount,
              started_at: run.startedAt,
            })),
          },
          link: { path: "/agentops/live", label: "Live runs" },
        };
      },
    },
    approvals: {
      description:
        "Approvals waiting for a person. You can report them; only the user decides them.",
      args: "{}",
      effect: "read",
      run: async () => {
        if (!isAgentOpsSupportedBackend()) return AGENTOPS_UNSUPPORTED;
        const approvals = await AgentOpsService.getApprovals("pending");
        return {
          ok: true,
          summary: `Read ${approvals.length} pending approval(s)`,
          data: {
            approvals: approvals.map((a) => ({
              id: a.id,
              kind: a.kind,
              title: a.title,
              why: clip(a.why ?? "", 200),
              run_id: a.runId,
              estimated_cost_usd: usd(a.estimatedCostUsd),
              requested_at: a.requestedAt,
            })),
          },
          link: { path: "/agentops/approvals", label: "Approvals" },
        };
      },
    },
    budgets: {
      description: "Budget use per workspace for the current period.",
      args: "{}",
      effect: "read",
      run: async () => {
        if (!isAgentOpsSupportedBackend()) return AGENTOPS_UNSUPPORTED;
        const { budgets } = await AgentOpsService.getBudgets();
        return {
          ok: true,
          summary: `Read budgets for ${budgets.length} workspace(s)`,
          data: {
            budgets: budgets.map((b) => ({
              workspace: b.workspaceId,
              used_usd: usd(b.usedUsd),
              remaining_usd: usd(b.remainingUsd),
              projected_usd: usd(b.projectedUsd),
              runs: b.runCount,
              runs_without_reported_cost: b.runsWithoutReportedCost,
            })),
          },
          link: { path: "/agentops/budgets", label: "Budgets" },
        };
      },
    },
    control: {
      description: "Pause, resume or cancel a live run.",
      args: '{ run_id: string, action: "pause"|"resume"|"cancel" }',
      effect: "risky",
      run: async (args) => {
        if (!isAgentOpsSupportedBackend()) return AGENTOPS_UNSUPPORTED;
        const runId = text(args.run_id);
        const action = text(args.action) as (typeof RUN_CONTROLS)[number];
        if (!runId || !RUN_CONTROLS.includes(action))
          return fail("missing_run_id_or_action");
        await AgentOpsService.controlRun(runId, action);
        return {
          ok: true,
          summary: `Sent "${action}" to run ${runId.slice(0, 8)}`,
          data: { run_id: runId, action, accepted: true },
          link: { path: `/agentops/runs/${runId}`, label: "Run" },
        };
      },
    },
  },
};

const brain: ModuleSpec = {
  title: "Neo Brain",
  description:
    "What Neo has learned about this workspace: rules, decisions, conventions, facts.",
  path: "/usage",
  actions: {
    list: {
      description:
        "Active learnings for this bot's workspace (pinned rules first).",
      args: "{ limit?: number (max 40) }",
      effect: "read",
      run: async (args, context) => {
        const workspaceId = await botWorkspaceId(context);
        if (!workspaceId) return fail("no_workspace", NO_FOLDER_GUIDANCE);
        const records = readRecords(workspaceId)
          .filter((record) => record.status === "active")
          .sort((a, b) => Number(b.pinned) - Number(a.pinned))
          .slice(0, limitOf(args.limit, 20, 40))
          .map((record) => ({
            kind: record.kind,
            statement: clip(record.statement, 240),
            pinned: record.pinned,
            source: record.provenance.source,
          }));
        return {
          ok: true,
          summary: `Read ${records.length} learning(s) from Neo Brain`,
          data: {
            learnings: records,
            waiting_for_review: listPending(workspaceId).length,
          },
          link: { path: "/usage", label: "Neo Brain" },
        };
      },
    },
  },
};

const usage: ModuleSpec = {
  title: "Usage",
  description: "Real spend and tokens recorded from this browser's agent runs.",
  path: "/usage",
  actions: {
    summary: {
      description: "Cost and tokens, all time and this month, with top models.",
      args: "{}",
      effect: "read",
      run: async () => {
        const events = Object.values(
          useRealUsageStore.getState().eventsByWorkspace,
        ).flat();
        // In the user's time zone, like the Usage page.
        const month = savingsMonthKey(new Date());
        const total = (list: typeof events) => {
          const priced = list.filter((event) => event.costUsd !== null);
          return {
            model_calls: list.length,
            tokens: list.reduce(
              (sum, event) => sum + eventTokenTotal(event),
              0,
            ),
            // Null, not zero, when no call reported a price.
            cost_usd: priced.length
              ? usd(
                  priced.reduce((sum, event) => sum + (event.costUsd ?? 0), 0),
                )
              : null,
            calls_without_price: list.length - priced.length,
          };
        };
        const byModel = new Map<string, number>();
        events.forEach((event) => {
          const model = event.model ?? "unknown";
          byModel.set(model, (byModel.get(model) ?? 0) + 1);
        });
        return {
          ok: true,
          summary: `Read usage (${events.length} model call(s) recorded)`,
          data: {
            all_time: total(events),
            this_month: total(
              events.filter((e) => savingsMonthKey(new Date(e.at)) === month),
            ),
            top_models: [...byModel.entries()]
              .sort((a, b) => b[1] - a[1])
              .slice(0, 5)
              .map(([model, calls]) => ({ model, calls })),
          },
          link: { path: "/usage", label: "Usage" },
        };
      },
    },
  },
};

const team: ModuleSpec = {
  title: "Team",
  description: "The active team and who is in it (read only).",
  path: "/team",
  actions: {
    active: {
      description: "The team the user is working in and their role.",
      args: "{}",
      effect: "read",
      run: async () => {
        const active = await resolveActiveTeam();
        if (!active)
          return fail("not_signed_in", "Teams need a signed-in account.");
        return {
          ok: true,
          summary: `Read the active team (${active.name})`,
          data: {
            team_id: active.id,
            name: active.name,
            personal: active.isPersonal,
            your_role: active.role,
          },
          link: { path: "/team", label: "Team" },
        };
      },
    },
    members: {
      description: "Members of the active team with roles.",
      args: "{}",
      effect: "read",
      run: async () => {
        const active = await resolveActiveTeam();
        if (!active)
          return fail("not_signed_in", "Teams need a signed-in account.");
        const members = await teamRepository.listMembers(active.id);
        return {
          ok: true,
          summary: `Listed ${members.length} team member(s)`,
          data: {
            team: active.name,
            members: members.map((member) => ({
              email: member.email,
              role: member.role,
              joined_at: member.joinedAt,
            })),
          },
          link: { path: "/team", label: "Team" },
        };
      },
    },
  },
};

/** Places `open` may link to, and what the `app` module lists. */
export const APP_PLACES: ReadonlyArray<{ path: string; label: string }> = [
  { path: "/conversations", label: "Conversations" },
  { path: "/bots", label: "Bots" },
  { path: "/testing", label: "Neo Test" },
  { path: "/synth", label: "Neo Synth" },
  { path: "/modernize", label: "Neo ME" },
  { path: "/kt", label: "Knowledge" },
  { path: "/rag", label: "Neo RAG" },
  { path: "/automations", label: "Automations" },
  { path: "/agentops", label: "AgentOps" },
  { path: "/usage", label: "Usage and Neo Brain" },
  { path: "/team", label: "Team" },
  { path: "/environment", label: "Environment" },
  { path: "/security", label: "Security" },
  { path: "/skills", label: "Skills" },
  { path: "/mcp", label: "MCP servers" },
  { path: "/settings", label: "Settings" },
];

/** An in-app path under one of the known places; nothing external. */
export function isAppPath(path: string): boolean {
  if (!path.startsWith("/") || path.startsWith("//")) return false;
  if (/[\s<>"'`\\]/.test(path) || path.includes("://")) return false;
  const clean = path.split(/[?#]/)[0];
  return APP_PLACES.some(
    (place) => clean === place.path || clean.startsWith(`${place.path}/`),
  );
}

const app: ModuleSpec = {
  title: "The Neo app",
  description:
    "The app itself: where things are, the appearance, and the user's other bots.",
  path: "/conversations",
  actions: {
    places: {
      description: "Pages of the app you can link the user to with open.",
      args: "{}",
      effect: "read",
      run: async () => ({
        ok: true,
        summary: "Listed the places in Neo",
        data: { places: APP_PLACES },
      }),
    },
    appearance: {
      description: "Read the appearance, or set it when mode is given.",
      args: '{ mode?: "system"|"light"|"dark" }',
      effect: "change",
      effectOf: (args) => (args.mode === undefined ? "read" : "change"),
      run: async (args) => {
        const mode = args.mode;
        if (mode === undefined) {
          return {
            ok: true,
            summary: "Read the appearance",
            data: {
              mode: readPersistedAppearance(),
              showing: currentAppearance(),
            },
          };
        }
        if (!isAppearanceMode(mode)) return fail("unknown_mode");
        persistAppearance(mode);
        applyAppearance(currentAppearance());
        return {
          ok: true,
          summary: `Set the appearance to ${mode}`,
          data: { mode, showing: currentAppearance() },
        };
      },
    },
    bots: {
      description:
        "The user's bots: what each owns, its mood, its current job and open decisions.",
      args: "{}",
      effect: "read",
      run: async (_args, context) => ({
        ok: true,
        summary: "Checked on the other bots",
        data: {
          bots: listBots().map((bot) => ({
            bot_id: bot.id,
            name: bot.name,
            you: bot.id === context.bot.id,
            mission: clip(bot.mission, 200),
            mood: bot.mood,
            level: levelOf(bot.stats).level,
            current_job: activeMission(bot)?.title ?? null,
            open_decisions: bot.decisions.filter((d) => d.status === "open")
              .length,
            has_conversation: Boolean(bot.conversationId),
          })),
        },
        link: { path: "/bots", label: "Bots" },
      }),
    },
    message_bot: {
      description:
        "Hand a request to another of the user's bots (it must have been started once).",
      args: "{ bot_id: string, message: string }",
      effect: "change",
      run: async (args, context) => {
        const target = listBots().find((bot) => bot.id === text(args.bot_id));
        const message = text(args.message);
        if (!target || !message) return fail("missing_bot_or_message");
        if (target.id === context.bot.id) return fail("that_is_you");
        if (!target.conversationId) {
          return fail(
            "bot_not_started",
            `${target.name} has no conversation yet. Ask the user to open it once.`,
          );
        }
        await AgentServerConversationService.sendMessage(
          target.conversationId,
          {
            role: "user",
            content: [
              {
                type: "text",
                text: `Request from ${context.bot.name} (another of the user's bots): ${message}`,
              },
            ],
          },
        );
        return {
          ok: true,
          summary: `Handed a request to ${target.name}`,
          data: { bot_id: target.id, name: target.name, sent: true },
          link: { path: `/bots/${target.id}`, label: target.name },
        };
      },
    },
  },
};

export const BOT_MODULE_SPECS: Record<BotModule, ModuleSpec> = {
  conversations,
  knowledge,
  testing,
  synth,
  modernize,
  rag,
  automations,
  agentops,
  brain,
  usage,
  team,
  app,
};

/** What `help` returns for one module. */
export function describeModule(module: BotModule) {
  return describeSpec(module, BOT_MODULE_SPECS[module]);
}

export function describeSpec(module: string, spec: ModuleSpec) {
  return {
    module,
    title: spec.title,
    description: spec.description,
    actions: Object.entries(spec.actions).map(([name, action]) => ({
      action: name,
      description: action.description,
      args: action.args,
      effect: action.effect,
    })),
  };
}

export function findAction(
  module: BotModule,
  action: string,
): ModuleAction | null {
  const actions = BOT_MODULE_SPECS[module]?.actions;
  return actions && Object.prototype.hasOwnProperty.call(actions, action)
    ? actions[action]
    : null;
}
