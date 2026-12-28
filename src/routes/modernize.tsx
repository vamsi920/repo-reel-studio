import React from "react";
import {
  MODERNIZATION_CONTROL_TOOL_NAME,
  MODERNIZATION_RESULT_PREFIX,
} from "#/constants/modernization-control";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router";
import { FolderOpen, GitBranch, Plus, Replace, Trash2 } from "lucide-react";
import { I18nKey } from "#/i18n/declaration";
import { ModuleErrorPanel } from "#/components/shared/module-error-panel";
import { ProjectDeleteConfirm } from "#/components/shared/modals/project-delete-confirm";
import { cn } from "#/utils/utils";
import {
  NavigationProvider,
  useNavigation,
  type NavigationContextValue,
} from "#/context/navigation-context";
import { WebSocketProviderWrapper } from "#/contexts/websocket-provider-wrapper";
import { useActiveBackend } from "#/contexts/active-backend-context";
import { EventHandler } from "#/wrapper/event-handler";
import { ChatInterface } from "#/components/features/chat/chat-interface";
import { ChatSurfaceProvider } from "#/context/chat-surface-context";
import { ResizeHandle } from "#/components/ui/resize-handle";
import { useResizablePanels } from "#/hooks/use-resizable-panels";
import { useBreakpoint } from "#/hooks/use-breakpoint";
import { useCreateConversation } from "#/hooks/mutation/use-create-conversation";
import { useUserConversation } from "#/hooks/query/use-user-conversation";
import { useTrackRealUsage } from "#/hooks/use-track-real-usage";
import { useConfirmedMissing } from "#/hooks/use-confirmed-missing";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import { pauseConversation } from "#/hooks/mutation/conversation-mutation-utils";
import { stopDeletedProjectAgent } from "#/services/studio-project-cleanup";
import { OpenRepositoryDialog } from "#/components/features/home/open-repository-dialog";
import { FolderBrowserModal } from "#/components/features/home/workspace-dropdown/folder-browser-modal";
import { isModernizationReceiptEvent } from "#/utils/modernization-receipt";
import {
  AUTO_CONTINUE_MESSAGE,
  CONTINUE_AFTER_STOP_MESSAGE,
  MID_PLAN_CONTINUE_MESSAGE,
  START_MIGRATION_APPROVAL_ID,
  SPEND_STEP_USD,
  STUCK_CONTINUE_MESSAGE,
  shouldPauseForSpend,
  spendApprovalId,
  createModernizationResultPoster,
  PAUSED_RECEIPT_NEXT,
  receipt,
  shouldAutoContinue,
  shouldContinueMidPlan,
  statusWhenConversationFound,
  type PostResultFn,
} from "#/services/modernization-control";
import { useEventStore } from "#/stores/use-event-store";
import { useLiveConversationMetrics } from "#/hooks/use-live-conversation-metrics";
import { agentClosingText, handedBackSince } from "#/lib/studio/turn-handoff";
import { forgetGoPress, goOnce, nudgeOnce } from "#/services/studio-call-claim";
import { useConversationStateStore } from "#/stores/conversation-state-store";
import { ExecutionStatus } from "#/types/agent-server/core/base/common";
import {
  planProgress,
  useModernizationStudioStore,
  type ModernizationProject,
  type ProjectSource,
} from "#/stores/modernization-studio-store";
import {
  ModernizationWorkbench,
  statusLabelKey,
} from "#/components/features/modernization/studio/modernization-workbench";
import { NEOME_SYSTEM_BRIEF } from "#/components/features/modernization/brief";
import { replayMissedModernizationCalls } from "#/services/modernization-missed-calls";
import { useStudioCatchUpHistory } from "#/hooks/use-studio-catch-up-history";
import { flushReceiptOutbox } from "#/services/client-tool-receipts";
import { createWorkspaceRunner } from "#/lib/modernization/replay-harness";
import { launchWithRea } from "#/lib/modernization/rea-mcp";
import {
  displayErrorToast,
  displaySuccessToast,
} from "#/utils/custom-toast-handlers";
import type { Branch, GitRepository } from "#/types/git";
import type { Provider } from "#/types/settings";
import type { LocalWorkspace } from "#/types/workspace";

/** Quiet time before unanswered calls in the loaded history are replayed. */
const REPLAY_SETTLE_MS = 1500;

/** Tab ids for the mobile layout; not user-facing text. */
const MOBILE_TABS = ["chat", "workbench"] as const;

/** The shared chat without the coding chrome; receipts stay hidden. */
function StudioChat() {
  const { t } = useTranslation("openhands");
  const surface = React.useMemo(
    () => ({
      showGitControls: false,
      placeholder: t(I18nKey.NEOME$COMPOSER_PLACEHOLDER),
      hideEvent: isModernizationReceiptEvent,
    }),
    [t],
  );
  return (
    <ChatSurfaceProvider value={surface}>
      <ChatInterface />
    </ChatSurfaceProvider>
  );
}

/**
 * Nudge the agent once when it goes idle right after the user answered a
 * card (see shouldAutoContinue). Receipt times come from the store: a
 * question flipping to answered or an approval being resolved.
 */
function useStudioAutoContinue(
  project: ModernizationProject,
  sendUserMessage: (text: string) => Promise<unknown>,
) {
  // Live status from the conversation socket (the legacy agent store is
  // never set for agent-server conversations, so the nudge never fired).
  const executionStatus = useConversationStateStore((s) => s.execution_status);
  const lastReceiptAtRef = React.useRef<number | null>(null);
  // The newest event when the card was answered (see handedBackSince).
  const receiptEventIdRef = React.useRef<string | null>(null);
  const nudgedForRef = React.useRef<number | null>(null);
  const answeredCount = project.questions.filter(
    (q) => q.status === "answered",
  ).length;
  const resolvedCount = project.approvals.filter(
    (a) => a.status !== "pending",
  ).length;
  const seenRef = React.useRef({ answeredCount, resolvedCount });
  React.useEffect(() => {
    const seen = seenRef.current;
    if (
      answeredCount > seen.answeredCount ||
      resolvedCount > seen.resolvedCount
    ) {
      lastReceiptAtRef.current = Date.now();
      receiptEventIdRef.current =
        useEventStore.getState().events.at(-1)?.id ?? null;
    }
    seenRef.current = { answeredCount, resolvedCount };
  }, [answeredCount, resolvedCount]);
  // Idle periods: each transition into idle gets its own id (the time), so
  // the mid-plan nudge fires at most once per stop.
  // STUCK (the runtime's repetition detector) also ends the run until a
  // user message arrives, so it counts as a stop that needs a nudge.
  const stuck = executionStatus === ExecutionStatus.STUCK;
  const agentIdle =
    stuck ||
    executionStatus === ExecutionStatus.FINISHED ||
    executionStatus === ExecutionStatus.IDLE;
  const [idleAt, setIdleAt] = React.useState<number | null>(null);
  React.useEffect(() => {
    setIdleAt(agentIdle ? Date.now() : null);
  }, [agentIdle]);
  const lastAgentText = useEventStore((state) =>
    agentClosingText(state.events),
  );
  // Progress resets the give-up counter: steps settled, log lines, checkpoints.
  const progressKey = `${project.plan.filter((s) => s.status === "done").length}:${project.log.length}:${project.checkpoints.length}`;
  const midPlanRef = React.useRef({
    nudgedForIdleAt: null as number | null,
    nudges: 0,
    progressKey,
  });
  if (midPlanRef.current.progressKey !== progressKey) {
    midPlanRef.current = { ...midPlanRef.current, nudges: 0, progressKey };
  }

  React.useEffect(() => {
    const lastReceiptAt = lastReceiptAtRef.current;
    if (
      shouldAutoContinue({
        agentIdle,
        lastReceiptAt,
        nudgedForReceiptAt: nudgedForRef.current,
        now: Date.now(),
        project,
        handedBack: handedBackSince(
          useEventStore.getState().events,
          receiptEventIdRef.current,
        ),
      })
    ) {
      nudgedForRef.current = lastReceiptAt;
      midPlanRef.current.nudgedForIdleAt = idleAt;
      // Give the receipt a moment to be delivered before nudging.
      const t = setTimeout(() => {
        void nudgeOnce(useEventStore.getState().events.at(-1)?.id, () =>
          sendUserMessage(AUTO_CONTINUE_MESSAGE),
        );
      }, 2500);
      return () => clearTimeout(t);
    }
    const midPlan = midPlanRef.current;
    if (
      shouldContinueMidPlan({
        agentIdle,
        idleAt,
        nudgedForIdleAt: midPlan.nudgedForIdleAt,
        nudgesWithoutProgress: midPlan.nudges,
        lastAgentText,
        project,
      })
    ) {
      // Wait a little: a receipt or the user may be about to arrive.
      const t = setTimeout(() => {
        midPlan.nudgedForIdleAt = idleAt;
        midPlan.nudges += 1;
        void nudgeOnce(useEventStore.getState().events.at(-1)?.id, () =>
          sendUserMessage(
            stuck ? STUCK_CONTINUE_MESSAGE : MID_PLAN_CONTINUE_MESSAGE,
          ),
        );
      }, 4000);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [agentIdle, idleAt, lastAgentText, project, sendUserMessage, stuck]);
}

/**
 * Spend checkpoint (see shouldPauseForSpend): pause the run at the approved
 * limit and ask; on approval raise the limit by one step and resume.
 */
function useStudioSpendLimit(
  project: ModernizationProject,
  conversationId: string,
) {
  const { t } = useTranslation("openhands");
  const { cost } = useLiveConversationMetrics();
  const running =
    useConversationStateStore((s) => s.execution_status) ===
    ExecutionStatus.RUNNING;
  const requestApproval = useModernizationStudioStore((s) => s.requestApproval);
  const setSpendLimit = useModernizationStudioStore((s) => s.setSpendLimit);
  const limit = project.spendLimitUsd ?? SPEND_STEP_USD;

  React.useEffect(() => {
    if (
      !shouldPauseForSpend({
        costUsd: cost,
        limitUsd: limit,
        running,
        approvals: project.approvals,
      })
    ) {
      return;
    }
    requestApproval(project.id, {
      id: spendApprovalId(limit),
      what: t(I18nKey.NEOME$SPEND_WHAT, { limit }),
      why: t(I18nKey.NEOME$SPEND_WHY, {
        spent: (cost ?? 0).toFixed(2),
        next: limit + SPEND_STEP_USD,
      }),
      status: "pending",
      at: new Date().toISOString(),
    });
    void pauseConversation(conversationId).catch(() => {});
  }, [cost, limit, running, project.approvals, project.id, conversationId]);

  const approved = project.approvals.some(
    (a) => a.id === spendApprovalId(limit) && a.status === "approved",
  );
  React.useEffect(() => {
    if (!approved) return;
    setSpendLimit(project.id, limit + SPEND_STEP_USD);
    void AgentServerConversationService.resumeConversation(
      conversationId,
    ).catch(() => {});
  }, [approved]);
}

/**
 * Applies calls the agent made while this page was not listening (reload,
 * tab closed, the seconds before the socket opened): they only reach the
 * page through the loaded history, which the socket never dispatches
 * (BF-399). Runs once the history stops changing, and again after it grows.
 */
function useReplayMissedCalls(
  conversationId: string,
  postResult: PostResultFn,
) {
  const eventCount = useEventStore((s) => s.events.length);
  const { data: conversation } = useUserConversation(conversationId);
  const conversationUrl = conversation?.conversation_url ?? null;
  const sessionApiKey = conversation?.session_api_key ?? null;
  const loaded = conversation !== undefined && conversation !== null;
  const withOlderHistory = useStudioCatchUpHistory(
    conversationId,
    conversationUrl,
    sessionApiKey,
    MODERNIZATION_RESULT_PREFIX,
  );
  React.useEffect(() => {
    // Without the conversation's runtime address a replayed verify could
    // not read the harness reports and would be wrongly refused.
    if (eventCount === 0 || !loaded) return undefined;
    const timer = setTimeout(() => {
      const { events, loadedConversationId } = useEventStore.getState();
      // Never apply another conversation's calls left over from the page
      // the user came from.
      if (loadedConversationId !== conversationId) return;
      void withOlderHistory(events)
        .then(async (history) => {
          await replayMissedModernizationCalls(history, {
            postResult,
            conversationId,
            runInWorkspace: createWorkspaceRunner(
              conversationId,
              conversationUrl,
              sessionApiKey,
            ),
          });
          // Receipts a closed page never delivered (BF-572).
          await flushReceiptOutbox(
            conversationId,
            history,
            MODERNIZATION_RESULT_PREFIX,
          );
        })
        .catch(() => {});
    }, REPLAY_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [
    eventCount,
    loaded,
    conversationId,
    conversationUrl,
    sessionApiKey,
    postResult,
    withOlderHistory,
  ]);
}

function StudioPanes({ project }: { project: ModernizationProject }) {
  const { t } = useTranslation("openhands");
  const isMobile = useBreakpoint();
  const [mobileTab, setMobileTab] = React.useState<"chat" | "workbench">(
    "chat",
  );
  const [busy, setBusy] = React.useState(false);
  const setStatus = useModernizationStudioStore((s) => s.setStatus);
  const requestApproval = useModernizationStudioStore((s) => s.requestApproval);
  const conversationId = project.conversationId!;
  // Every turn's spend lands in usage_events like a normal conversation.
  useTrackRealUsage();

  const { leftWidth, rightWidth, isDragging, containerRef, handleMouseDown } =
    useResizablePanels({
      defaultLeftWidth: 45,
      minLeftWidth: 30,
      maxLeftWidth: 65,
      storageKey: "neome-panel-width",
    });

  const postResult = React.useMemo(
    () => createModernizationResultPoster(conversationId),
    [conversationId],
  );
  const sendUserMessage = React.useCallback(
    (text: string) =>
      AgentServerConversationService.sendMessage(conversationId, {
        role: "user",
        content: [{ type: "text", text }],
      }),
    [conversationId],
  );

  useStudioAutoContinue(project, sendUserMessage);
  useStudioSpendLimit(project, conversationId);
  useReplayMissedCalls(conversationId, postResult);

  const onStart = React.useCallback(async () => {
    setBusy(true);
    try {
      // The button is the user's approval to start building; the dispatcher
      // refuses scaffold/migrate/data steps without one.
      requestApproval(project.id, {
        id: START_MIGRATION_APPROVAL_ID,
        what: t(I18nKey.NEOME$START_MIGRATION),
        status: "approved",
        at: new Date().toISOString(),
      });
      await goOnce(conversationId, async () => {
        await sendUserMessage(t(I18nKey.NEOME$START_MIGRATION_MESSAGE));
      });
      setStatus(project.id, "migrating");
    } catch {
      displayErrorToast(t(I18nKey.NEOME$ACTION_ERROR));
    } finally {
      setBusy(false);
    }
  }, [sendUserMessage, setStatus, requestApproval, project.id, t]);

  const onPause = React.useCallback(async () => {
    setBusy(true);
    const before = project.status;
    // Paused first: from here every receipt is recorded without starting
    // the agent (isModernizationRunHeld). The paused receipt used to be an
    // ordinary message that started the run again right after /interrupt,
    // so the agent finished the migration under "Paused" (break/fix
    // 2026-12-26, seen live).
    setStatus(project.id, "paused");
    try {
      await pauseConversation(conversationId);
      forgetGoPress(conversationId);
      postResult(
        receipt({ status: "paused_by_user", next: PAUSED_RECEIPT_NEXT }),
      );
    } catch {
      setStatus(project.id, before);
      displayErrorToast(t(I18nKey.NEOME$ACTION_ERROR));
    } finally {
      setBusy(false);
    }
  }, [conversationId, postResult, setStatus, project.id, project.status, t]);

  const onResume = React.useCallback(async () => {
    setBusy(true);
    try {
      await goOnce(conversationId, async () => {
        await AgentServerConversationService.resumeConversation(conversationId);
        await sendUserMessage(t(I18nKey.NEOME$RESUME_PROMPT));
      });
      // A run paused before Start migration (Pause is offered during
      // characterize too) goes back to its step's status, not "migrating".
      const started = project.approvals.some(
        (a) => a.id === START_MIGRATION_APPROVAL_ID && a.status === "approved",
      );
      setStatus(
        project.id,
        started ? "migrating" : statusWhenConversationFound(project),
      );
    } catch {
      displayErrorToast(t(I18nKey.NEOME$ACTION_ERROR));
    } finally {
      setBusy(false);
    }
  }, [conversationId, sendUserMessage, setStatus, project, t]);

  // A run that stopped with plan work left (model error, page closed while it
  // ran, nudges given up): the user's way to set it going again.
  // A double click lands before `busy` re-renders the button disabled.
  const continuingRef = React.useRef(false);
  const onContinue = React.useCallback(async () => {
    if (continuingRef.current) return;
    continuingRef.current = true;
    setBusy(true);
    try {
      await goOnce(conversationId, async () => {
        await AgentServerConversationService.resumeConversation(conversationId);
        await sendUserMessage(CONTINUE_AFTER_STOP_MESSAGE);
      });
    } catch {
      displayErrorToast(t(I18nKey.NEOME$ACTION_ERROR));
    } finally {
      continuingRef.current = false;
      setBusy(false);
    }
  }, [conversationId, sendUserMessage, t]);

  const workbench = (
    <ModernizationWorkbench
      projectId={project.id}
      postResult={postResult}
      onStart={onStart}
      onPause={onPause}
      onResume={onResume}
      onContinue={onContinue}
      busy={busy}
      onShowChat={isMobile ? () => setMobileTab("chat") : undefined}
    />
  );

  if (isMobile) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 gap-1 border-b border-[var(--border-color)] px-2">
          {MOBILE_TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              data-testid={`neome-mobile-tab-${tab}`}
              onClick={() => setMobileTab(tab)}
              className={cn(
                "-mb-px border-b-2 px-3 py-2 text-sm",
                mobileTab === tab
                  ? "border-[var(--primary-500)] text-[var(--text-primary)]"
                  : "border-transparent text-[var(--text-tertiary)]",
              )}
            >
              {tab === "chat"
                ? t(I18nKey.NEOME$MOBILE_CHAT)
                : t(I18nKey.NEOME$MOBILE_WORKBENCH)}
            </button>
          ))}
        </div>
        <div className="min-h-0 flex-1">
          {mobileTab === "chat" ? <StudioChat /> : workbench}
        </div>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="flex min-h-0 flex-1">
      <div
        style={{ width: `${leftWidth}%` }}
        className="flex min-h-0 min-w-0 flex-col"
      >
        <StudioChat />
      </div>
      <ResizeHandle onMouseDown={handleMouseDown} isDragging={isDragging} />
      <div style={{ width: `${rightWidth}%` }} className="min-h-0 min-w-0">
        {workbench}
      </div>
    </div>
  );
}

/**
 * Overrides `NavigationContext.conversationId` so the prop-less chat tree
 * works on a route whose param is the project id, not a conversation id.
 */
function StudioShell({
  project,
  outerNavigation,
}: {
  project: ModernizationProject;
  outerNavigation: NavigationContextValue;
}) {
  const conversationId = project.conversationId!;
  const value = React.useMemo<NavigationContextValue>(
    () => ({ ...outerNavigation, conversationId }),
    [outerNavigation, conversationId],
  );
  return (
    <NavigationProvider value={value}>
      <WebSocketProviderWrapper conversationId={conversationId}>
        <EventHandler>
          <main
            data-testid="neome-studio"
            className="flex h-full min-h-0 flex-col"
          >
            <StudioPanes project={project} />
          </main>
        </EventHandler>
      </WebSocketProviderWrapper>
    </NavigationProvider>
  );
}

/* ── Conversation launch (new project and restart share it) ────────────── */

type CreateVariables = Parameters<
  ReturnType<typeof useCreateConversation>["mutateAsync"]
>[0];

/** Where the agent works, rebuilt from the project's stored source. */
function variablesForSource(source: ProjectSource): CreateVariables {
  if (source.kind === "folder") return { workingDir: source.name };
  return {
    repository: {
      name: source.name,
      gitProvider: (source.gitProvider ?? "github") as Provider,
      branch: source.branch,
    },
    // Its own checkout, so a second project on the same repository does not
    // build on the first one's spec, parity tests and reports (BF-409).
    repositoryWorkspaceKey: source.workspaceKey,
  };
}

/**
 * Registers REA, starts a Neo ME conversation for `project` and attaches it.
 * Throws on failure; the caller decides what to undo.
 */
function useLaunchNeoMeConversation() {
  const { t } = useTranslation("openhands");
  const { mutateAsync: createConversation } = useCreateConversation();
  const setConversationId = useModernizationStudioStore(
    (s) => s.setConversationId,
  );
  return React.useCallback(
    async (project: ModernizationProject, query: string) => {
      // REA first, so the conversation's MCP tool list already includes it.
      const created = await launchWithRea((rea) => {
        if (rea === "failed") displayErrorToast(t(I18nKey.NEOME$REA_FAILED));
        else if (rea === "added")
          displaySuccessToast(t(I18nKey.NEOME$REA_READY));
        return createConversation({
          ...variablesForSource(project.source),
          query,
          extraSystemSuffix: NEOME_SYSTEM_BRIEF,
          studioTool: MODERNIZATION_CONTROL_TOOL_NAME,
          entryPoint: "neome_studio",
        });
      });
      setConversationId(project.id, created.conversation_id);
      void AgentServerConversationService.updateConversationTitle(
        created.conversation_id,
        t(I18nKey.NEOME$STUDIO_CONVERSATION_TITLE, { name: project.name }),
      ).catch(() => {});
      return created.conversation_id;
    },
    [createConversation, setConversationId, t],
  );
}

/**
 * The project's conversation is gone (agent-server restart or deploy): start
 * a fresh one on the same source. The plan, answers and checkpoints are kept
 * in the store and handed back by `describe`, so the agent resumes instead of
 * starting over.
 */
function RestartConversation({ project }: { project: ModernizationProject }) {
  const { t } = useTranslation("openhands");
  const navigate = useNavigate();
  const launch = useLaunchNeoMeConversation();
  const setStatus = useModernizationStudioStore((s) => s.setStatus);
  const [restarting, setRestarting] = React.useState(false);

  const restart = async () => {
    setRestarting(true);
    try {
      await launch(project, t(I18nKey.NEOME$RESTART_PROMPT));
      setStatus(
        project.id,
        project.report
          ? "done"
          : project.plan.length
            ? "planned"
            : project.components.length
              ? "interviewing"
              : "discovering",
      );
    } catch (error) {
      displayErrorToast(
        error instanceof Error && error.message
          ? error.message
          : t(I18nKey.NEOME$START_ERROR),
      );
    } finally {
      setRestarting(false);
    }
  };

  return (
    <main
      data-testid="neome-conversation-missing"
      className="flex flex-col items-center justify-center gap-4 p-10 text-center"
    >
      <h1 className="text-xl font-semibold text-[var(--text-primary)]">
        {project.name}
      </h1>
      <p className="max-w-[52ch] text-sm text-[var(--text-secondary)]">
        {t(I18nKey.NEOME$CONVERSATION_MISSING)}
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => navigate("/modernize")}
          className="ame-btn-secondary ame-btn-sm"
        >
          {t(I18nKey.NEOME$PROJECTS)}
        </button>
        <button
          type="button"
          data-testid="neome-restart-conversation"
          disabled={restarting}
          onClick={() => void restart()}
          className="ame-btn-primary ame-btn-sm"
        >
          {restarting
            ? t(I18nKey.NEOME$STARTING)
            : t(I18nKey.NEOME$RESTART_CONVERSATION)}
        </button>
      </div>
    </main>
  );
}

/* ── Project list / intake ─────────────────────────────────────────────── */

function sourceLabel(source: ProjectSource): string {
  return source.kind === "repository"
    ? `${source.name}${source.branch ? `@${source.branch}` : ""}`
    : source.name;
}

/** Plan steps done and stack size; what is not known yet is left out. */
function projectFacts(
  project: ModernizationProject,
  stackTitle: string,
): string {
  const { done, total } = planProgress(project.plan);
  const stack = project.components.length;
  return [
    total > 0 ? `${done}/${total}` : null,
    stack > 0 ? `${stackTitle}: ${stack}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function ProjectsScreen() {
  const { t } = useTranslation("openhands");
  const navigate = useNavigate();
  const active = useActiveBackend();
  const projects = useModernizationStudioStore((s) => s.projects);
  const createProject = useModernizationStudioStore((s) => s.createProject);
  const removeProject = useModernizationStudioStore((s) => s.removeProject);
  const [deleting, setDeleting] = React.useState<{
    id: string;
    name: string;
  } | null>(null);
  const launch = useLaunchNeoMeConversation();
  const [repoDialogOpen, setRepoDialogOpen] = React.useState(false);
  const [folderOpen, setFolderOpen] = React.useState(false);
  const [starting, setStarting] = React.useState(false);

  const list = React.useMemo(
    () =>
      Object.values(projects).sort((a, b) =>
        b.updatedAt.localeCompare(a.updatedAt),
      ),
    [projects],
  );

  const startProject = async (name: string, source: ProjectSource) => {
    setStarting(true);
    const project = createProject({ name, source });
    try {
      await launch(project, t(I18nKey.NEOME$START_PROMPT));
      navigate(`/modernize/${project.id}`);
    } catch (error) {
      removeProject(project.id);
      displayErrorToast(
        error instanceof Error && error.message
          ? error.message
          : t(I18nKey.NEOME$START_ERROR),
      );
    } finally {
      setStarting(false);
    }
  };

  const onRepository = (selection: {
    repository: GitRepository;
    branch: Branch;
    provider: Provider | null;
  }) => {
    setRepoDialogOpen(false);
    const name =
      selection.repository.full_name.split("/").pop() ??
      selection.repository.full_name;
    void startProject(name, {
      kind: "repository",
      name: selection.repository.full_name,
      branch: selection.branch.name,
      gitProvider: selection.provider ?? selection.repository.git_provider,
    });
  };

  const onFolder = (items: LocalWorkspace[]) => {
    setFolderOpen(false);
    const folder = items[0];
    if (!folder) return;
    void startProject(folder.name, { kind: "folder", name: folder.path });
  };

  const busy = starting;

  if (active.backend.kind === "cloud") {
    return (
      <main
        data-testid="neome-cloud-unsupported"
        className="flex flex-col items-center justify-center gap-4 p-10 text-center"
      >
        <Replace size={24} aria-hidden className="text-[var(--primary-500)]" />
        <h1 className="text-xl font-semibold text-[var(--text-primary)]">
          {t(I18nKey.NEOME$TITLE)}
        </h1>
        <p className="max-w-[52ch] text-sm text-[var(--text-secondary)]">
          {t(I18nKey.NEOME$CLOUD_UNSUPPORTED)}
        </p>
      </main>
    );
  }

  return (
    <main
      data-testid="neome-projects"
      className="flex h-full min-h-0 flex-col overflow-y-auto"
    >
      <header className="flex flex-col gap-2 px-8 pt-8 pb-4">
        <div className="flex items-center gap-2">
          <Replace
            size={22}
            aria-hidden
            className="text-[var(--primary-500)]"
          />
          <h1 className="text-2xl font-semibold text-[var(--text-primary)]">
            {t(I18nKey.NEOME$TITLE)}
          </h1>
        </div>
        <p className="max-w-[72ch] text-sm text-[var(--text-secondary)]">
          {t(I18nKey.NEOME$SUBTITLE)}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            data-testid="neome-pick-repository"
            disabled={busy}
            onClick={() => setRepoDialogOpen(true)}
            className="ame-btn-primary ame-btn-sm"
          >
            <GitBranch size={14} aria-hidden />{" "}
            {t(I18nKey.NEOME$PICK_REPOSITORY)}
          </button>
          <button
            type="button"
            data-testid="neome-pick-folder"
            disabled={busy}
            onClick={() => setFolderOpen(true)}
            className="ame-btn-secondary ame-btn-sm"
          >
            <FolderOpen size={14} aria-hidden /> {t(I18nKey.NEOME$PICK_FOLDER)}
          </button>
          {busy ? (
            <span className="self-center text-xs text-[var(--text-tertiary)]">
              {t(I18nKey.NEOME$STARTING)}
            </span>
          ) : null}
        </div>
      </header>

      <section className="flex flex-col gap-3 px-8 pb-8">
        <span className="ame-eyebrow">{t(I18nKey.NEOME$PROJECTS)}</span>
        {list.length === 0 ? (
          <div className="ame-card flex flex-col items-start gap-2 p-6">
            <Plus
              size={18}
              aria-hidden
              className="text-[var(--text-tertiary)]"
            />
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              {t(I18nKey.NEOME$EMPTY_TITLE)}
            </h2>
            <p className="max-w-[60ch] text-sm text-[var(--text-secondary)]">
              {t(I18nKey.NEOME$EMPTY_BODY)}
            </p>
          </div>
        ) : (
          <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {list.map((project) => (
              <li
                key={project.id}
                data-testid={`neome-project-${project.id}`}
                className="ame-card flex flex-col gap-2 p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate text-base font-semibold text-[var(--text-primary)]">
                      {project.name}
                    </span>
                    <span className="truncate text-xs text-[var(--text-tertiary)]">
                      {sourceLabel(project.source)}
                    </span>
                  </div>
                  <span className="ame-badge ame-badge-neutral shrink-0">
                    {t(statusLabelKey(project.status))}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-xs text-[var(--text-tertiary)]">
                    {projectFacts(project, t(I18nKey.NEOME$STACK_TITLE))}
                  </span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      data-testid={`neome-remove-${project.id}`}
                      aria-label={t(I18nKey.NEOME$DELETE)}
                      onClick={() =>
                        setDeleting({ id: project.id, name: project.name })
                      }
                      className="ame-btn-icon ame-btn-icon-sm"
                    >
                      <Trash2 size={14} aria-hidden />
                    </button>
                    <button
                      type="button"
                      data-testid={`neome-open-${project.id}`}
                      disabled={!project.conversationId}
                      onClick={() => navigate(`/modernize/${project.id}`)}
                      className="ame-btn-primary ame-btn-xs"
                    >
                      {t(I18nKey.NEOME$OPEN)}
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {deleting ? (
        <ProjectDeleteConfirm
          name={deleting.name}
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            const removed = projects[deleting.id];
            removeProject(deleting.id);
            setDeleting(null);
            void stopDeletedProjectAgent(removed?.conversationId);
          }}
        />
      ) : null}

      <OpenRepositoryDialog
        isOpen={repoDialogOpen}
        onClose={() => setRepoDialogOpen(false)}
        onConfirm={onRepository}
      />
      <FolderBrowserModal
        isOpen={folderOpen}
        onClose={() => setFolderOpen(false)}
        onAdd={onFolder}
      />
    </main>
  );
}

/* ── Route ─────────────────────────────────────────────────────────────── */

/**
 * Neo ME.
 *
 * `/modernize` lists projects and starts new ones; `/modernize/:projectId`
 * mounts the studio (chat + workbench) on that project's conversation. A
 * top-level route, never co-mounted with `/conversations/:id`: the event
 * stores are global and two live sockets would wipe each other.
 */
function ModernizeScreen() {
  const navigate = useNavigate();
  const { projectId } = useParams<{ projectId?: string }>();
  const outerNavigation = useNavigation();
  const active = useActiveBackend();
  const project = useModernizationStudioStore((s) =>
    projectId ? s.projects[projectId] : undefined,
  );
  const setActiveProject = useModernizationStudioStore(
    (s) => s.setActiveProject,
  );
  const setStatus = useModernizationStudioStore((s) => s.setStatus);

  React.useEffect(() => {
    setActiveProject(project?.id ?? null);
  }, [project?.id, setActiveProject]);

  // Backend/org switched under a live studio: leave, like the setup studio.
  const mountedBackendId = React.useRef(active.backend.id);
  const mountedOrgId = React.useRef(active.orgId);
  const backendChanged =
    mountedBackendId.current !== active.backend.id ||
    mountedOrgId.current !== active.orgId;
  React.useEffect(() => {
    if (backendChanged) navigate("/modernize", { replace: true });
  }, [backendChanged, navigate]);

  // A restarted agent-server can lose the conversation. Say so instead of
  // mounting a chat on a dead id; the project (plan, checkpoints) survives
  // and can be restarted from the list.
  const conversationId = project?.conversationId ?? null;
  const {
    data: conversation,
    isFetched,
    error,
    dataUpdatedAt,
    refetch,
  } = useUserConversation(conversationId);
  const answeredMissing =
    Boolean(conversationId) && isFetched && !error && !conversation;
  const conversationMissing = useConfirmedMissing({
    answeredMissing,
    dataUpdatedAt,
    refetch,
  });
  React.useEffect(() => {
    if (!project) return;
    if (conversationMissing && project.status !== "failed") {
      setStatus(project.id, "failed");
    } else if (conversation && project.status === "failed") {
      // It answers again: the run never stopped.
      setStatus(project.id, statusWhenConversationFound(project));
    }
  }, [conversationMissing, conversation, project, setStatus]);

  if (!projectId) return <ProjectsScreen />;

  // A backend switch redirects to the list (effect above): render nothing.
  if (backendChanged) return <main className="p-6" />;
  if (!project) {
    return (
      <main className="h-full" data-testid="neome-missing">
        <ModuleErrorPanel kind="not-found" backTo="/modernize" />
      </main>
    );
  }

  if (!project.conversationId || conversationMissing) {
    return <RestartConversation project={project} />;
  }

  return <StudioShell project={project} outerNavigation={outerNavigation} />;
}

export default ModernizeScreen;
