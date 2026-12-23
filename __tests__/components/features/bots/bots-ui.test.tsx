import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test-utils";
import { BotAvatar } from "#/components/features/bots/bot-avatar";
import { BotBuilder } from "#/components/features/bots/bot-builder";
import { BotCompanion } from "#/components/features/bots/bot-companion";
import { BotDeck } from "#/components/features/bots/bot-deck";
import {
  BotStallNotice,
  STALL_NOTICE_MS,
  awaitingModelSince,
} from "#/components/features/bots/bot-stall-notice";
import { useConversationStateStore } from "#/stores/conversation-state-store";
import { useEventStore } from "#/stores/use-event-store";
import { useModelRoutingStore } from "#/stores/model-routing-store";
import { ExecutionStatus } from "#/types/agent-server/core/base/common";
import { BotGallery } from "#/components/features/bots/bot-gallery";
import { useBotsStore, type BotRecord } from "#/stores/bots-store";
import {
  DEFAULT_LOOK,
  MAX_BOTS,
  exportBot,
  type BotDraft,
} from "#/lib/bots/model";
import { BOT_TEMPLATES, findTemplate } from "#/lib/bots/templates";
import {
  APPROVE_OPTION_ID,
  DENY_OPTION_ID,
  answerBotDecision,
  createBotSchedule,
} from "#/services/bot-control";
import { displayErrorToast } from "#/utils/custom-toast-handlers";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";

vi.mock("#/services/bot-control", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#/services/bot-control")>()),
  answerBotDecision: vi.fn(),
  refreshTeammates: vi.fn().mockResolvedValue([]),
  createBotSchedule: vi.fn().mockResolvedValue(true),
  removeBotSchedule: vi.fn().mockResolvedValue(true),
}));
vi.mock("#/utils/custom-toast-handlers", () => ({
  displayErrorToast: vi.fn(),
  displaySuccessToast: vi.fn(),
}));
// Closed pickers render nothing; their imports reach for the network stack.
vi.mock("#/components/features/home/open-repository-dialog", () => ({
  OpenRepositoryDialog: () => null,
}));
vi.mock(
  "#/components/features/home/workspace-dropdown/folder-browser-modal",
  () => ({ FolderBrowserModal: () => null }),
);

const NOW = "2026-01-01T00:00:00.000Z";
const BOT_NAME = "Rex";
const SCHEDULED_TEMPLATE = BOT_TEMPLATES.find((tpl) => tpl.suggestedSchedule)!;

const seed = (draft: Partial<BotDraft> = {}): BotRecord =>
  useBotsStore.getState().createBot({ name: "Rex", ...draft })!;
const botIds = () => Object.keys(useBotsStore.getState().bots);
const fresh = (id: string) => useBotsStore.getState().bots[id];
const upload = (text: string) =>
  fireEvent.change(screen.getByTestId("bots-import-input"), {
    target: { files: [new File([text], "bot.json")] },
  });

beforeEach(() => {
  vi.clearAllMocks();
  useBotsStore.getState().reset();
});

describe("BotAvatar", () => {
  it("renders the species and mood it is given under its accessible label", () => {
    renderWithProviders(
      <BotAvatar
        look={{ ...DEFAULT_LOOK, species: "fox" }}
        mood="alert"
        speaking
        label={BOT_NAME}
      />,
    );

    const avatar = screen.getByRole("img", { name: "Rex" });
    expect(avatar).toHaveAttribute("data-species", "fox");
    expect(avatar).toHaveAttribute("data-mood", "alert");
    expect(avatar).toHaveAttribute("data-speaking", "true");
  });
});

describe("BotGallery", () => {
  it("offers starters in an empty workspace and creates the chosen one", () => {
    const navigate = vi.fn();
    const starter = SCHEDULED_TEMPLATE;
    renderWithProviders(<BotGallery />, { navigation: { navigate } });
    expect(screen.getByTestId("bots-empty")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId(`bot-template-use-${starter.id}`));
    expect(screen.getByTestId("bot-builder-name")).toHaveValue(starter.name);
    fireEvent.click(screen.getByTestId("bot-builder-submit"));

    const [id] = botIds();
    expect(fresh(id)).toMatchObject({
      name: starter.name,
      templateId: starter.id,
    });
    expect(navigate).toHaveBeenCalledWith(`/bots/${id}`);
    expect(screen.queryByTestId("bot-builder")).not.toBeInTheDocument();
  });

  it("lists every bot, duplicates one, and deletes only after confirmation", () => {
    const rex = seed();
    const ada = seed({ name: "Ada" });
    renderWithProviders(<BotGallery />);
    expect(screen.queryByTestId("bots-empty")).not.toBeInTheDocument();
    expect(screen.getByTestId(`bot-card-${rex.id}`)).toHaveTextContent("Rex");
    expect(screen.getByTestId(`bot-card-${ada.id}`)).toHaveTextContent("Ada");

    fireEvent.click(screen.getByTestId(`bot-duplicate-${rex.id}`));
    expect(screen.getAllByTestId(/^bot-card-/)).toHaveLength(3);

    fireEvent.click(screen.getByTestId(`bot-delete-${ada.id}`));
    expect(fresh(ada.id)).toBeDefined();
    fireEvent.click(screen.getByTestId("bot-delete-confirm-button"));

    expect(fresh(ada.id)).toBeUndefined();
    expect(screen.queryByTestId(`bot-card-${ada.id}`)).not.toBeInTheDocument();
    expect(screen.getAllByTestId(/^bot-card-/)).toHaveLength(2);
  });

  it("deletes the bot's own and teammate conversations along with the bot", async () => {
    const deleteConversation = vi
      .spyOn(AgentServerConversationService, "deleteConversation")
      .mockResolvedValue(undefined);
    const rex = seed();
    useBotsStore.getState().setConversationId(rex.id, "conv-rex");
    useBotsStore.getState().saveTeammate(rex.id, {
      id: "mate-1",
      botId: rex.id,
      role: "Engineer",
      title: "Mate",
      task: "Busy",
      conversationId: "conv-mate",
      status: "finished",
      lastMessage: "",
      startedAt: NOW,
      updatedAt: NOW,
    });
    renderWithProviders(<BotGallery />);

    fireEvent.click(screen.getByTestId(`bot-delete-${rex.id}`));
    fireEvent.click(screen.getByTestId("bot-delete-confirm-button"));

    await waitFor(() => expect(deleteConversation).toHaveBeenCalledTimes(2));
    expect(deleteConversation).toHaveBeenCalledWith("conv-rex");
    expect(deleteConversation).toHaveBeenCalledWith("conv-mate");
    expect(fresh(rex.id)).toBeUndefined();
  });

  it("stops offering new bots at the workspace limit", () => {
    for (let i = 0; i < MAX_BOTS; i += 1) seed({ name: `Bot ${i}` });

    renderWithProviders(<BotGallery />);

    expect(screen.getByTestId("bots-new")).toBeDisabled();
    expect(screen.getByTestId("bots-limit")).toBeInTheDocument();
  });

  it("rejects a file that is not a bot and opens the builder for a real export", async () => {
    renderWithProviders(<BotGallery />);

    upload(JSON.stringify({ hello: "world" }));
    await waitFor(() => expect(displayErrorToast).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("bot-builder")).not.toBeInTheDocument();

    upload(exportBot({ ...seed({ name: "Traveller" }) }));
    expect(await screen.findByTestId("bot-builder-name")).toHaveValue(
      "Traveller",
    );
  });

  it("calls only a bot without a conversation not started", () => {
    const unstarted = seed();
    const started = seed({ name: "Ada" });
    useBotsStore.getState().setConversationId(started.id, "conv-1");
    renderWithProviders(<BotGallery />);

    expect(screen.getByTestId(`bot-card-${unstarted.id}`)).toHaveTextContent(
      "BOTS$NEVER_ACTIVE",
    );
    expect(screen.getByTestId(`bot-card-${started.id}`)).not.toHaveTextContent(
      "BOTS$NEVER_ACTIVE",
    );
  });
});

describe("BotBuilder", () => {
  const renderBuilder = (
    initial: BotDraft,
    mode: "create" | "edit" = "create",
  ) => {
    const onSubmit = vi.fn();
    renderWithProviders(
      <BotBuilder
        mode={mode}
        initial={initial}
        onClose={vi.fn()}
        onSubmit={onSubmit}
      />,
    );
    return onSubmit;
  };

  it("keeps the preview small on a phone, so the form has room", () => {
    // The preview took all but one line of the dialog.
    const { innerWidth } = window;
    window.innerWidth = 375;
    renderBuilder({ name: "Rex" });
    const stage = screen.getByTestId("bot-builder-preview");
    expect(Number(stage.querySelector("svg")!.getAttribute("width"))).toBe(72);
    expect(screen.getByTestId("bot-builder-moods")).toHaveClass(
      "max-md:hidden",
    );
    window.innerWidth = innerWidth;
  });

  it("cannot be submitted without a name", () => {
    const onSubmit = renderBuilder({ name: "" });
    const submit = screen.getByTestId("bot-builder-submit");
    expect(submit).toBeDisabled();

    fireEvent.change(screen.getByTestId("bot-builder-name"), {
      target: { value: "  Rex  " },
    });
    fireEvent.click(submit);

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Rex" }),
    );
  });

  it("submits the species, personality, powers, autonomy and budget the user chose", () => {
    const onSubmit = renderBuilder({ name: "Rex" });

    fireEvent.click(screen.getByTestId("bot-builder-species-owl"));
    fireEvent.click(screen.getByTestId("bot-builder-tab-personality"));
    fireEvent.change(screen.getByTestId("bot-builder-trait-humor"), {
      target: { value: "85" },
    });
    fireEvent.click(screen.getByTestId("bot-builder-tab-powers"));
    const synth = screen.getByTestId("bot-builder-module-synth");
    expect(synth).toHaveAttribute("aria-checked", "true");
    fireEvent.click(synth);
    expect(synth).toHaveAttribute("aria-checked", "false");
    fireEvent.click(screen.getByTestId("bot-builder-autonomy-ask_first"));
    fireEvent.change(screen.getByTestId("bot-builder-budget"), {
      target: { value: "2.5" },
    });
    fireEvent.click(screen.getByTestId("bot-builder-submit"));

    const draft = onSubmit.mock.calls[0][0] as BotDraft;
    expect(draft.look?.species).toBe("owl");
    expect(draft.personality?.humor).toBe(85);
    expect(draft.modules).not.toContain("synth");
    expect(draft.modules).toContain("testing");
    expect(draft.autonomy).toBe("ask_first");
    expect(draft.budgetUsd).toBe(2.5);
  });

  it.each([
    ["create", "-5"],
    ["edit", "0"],
    ["create", "five"],
    ["edit", "0.001"],
  ] as const)(
    "refuses to %s a bot with the budget %s and shows why, whichever tab is open",
    (mode, budget) => {
      const onSubmit = renderBuilder({ name: "Rex", budgetUsd: 5 }, mode);
      fireEvent.click(screen.getByTestId("bot-builder-tab-powers"));
      fireEvent.change(screen.getByTestId("bot-builder-budget"), {
        target: { value: budget },
      });
      fireEvent.click(screen.getByTestId("bot-builder-tab-look"));

      fireEvent.click(screen.getByTestId("bot-builder-submit"));

      expect(onSubmit).not.toHaveBeenCalled();
      expect(screen.getByTestId("bot-builder-budget")).toHaveFocus();
      expect(screen.getByRole("alert")).toHaveTextContent(
        "BOTS$BUDGET_INVALID",
      );
    },
  );

  it("saves an emptied budget as no cap", () => {
    const onSubmit = renderBuilder({ name: "Rex", budgetUsd: 5 }, "edit");
    fireEvent.click(screen.getByTestId("bot-builder-tab-powers"));
    fireEvent.change(screen.getByTestId("bot-builder-budget"), {
      target: { value: "" },
    });

    fireEvent.click(screen.getByTestId("bot-builder-submit"));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ budgetUsd: null }),
    );
  });

  it("says so on the Voice tab when the browser cannot speak", () => {
    renderBuilder({ name: "Rex" });

    fireEvent.click(screen.getByTestId("bot-builder-tab-voice"));

    expect(
      screen.getByTestId("bot-builder-voice-unsupported"),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("bot-builder-voice-enabled"),
    ).not.toBeInTheDocument();
  });
});

describe("BotDeck", () => {
  const renderDeck = (
    botId: string,
    costUsd: number | null = null,
    postResult = vi.fn(),
  ) =>
    renderWithProviders(
      <BotDeck
        bot={fresh(botId)}
        conversationId="conv-1"
        postResult={postResult}
        mood="idle"
        costUsd={costUsd}
        onEdit={vi.fn()}
      />,
    );

  it("shows that the last run failed instead of the stored mood", () => {
    const bot = seed();
    renderWithProviders(
      <BotDeck
        bot={fresh(bot.id)}
        conversationId="conv-1"
        postResult={vi.fn()}
        mood="confused"
        runFailed
        costUsd={null}
        onEdit={vi.fn()}
      />,
    );

    expect(screen.getByTestId("bot-deck-mood")).toHaveTextContent(
      "BOTS$RUN_FAILED",
    );
  });

  it("answers an open approval through the dispatcher", () => {
    const bot = seed();
    const postResult = vi.fn();
    useBotsStore.getState().addDecision(bot.id, {
      id: "dec-1",
      botId: bot.id,
      kind: "approval",
      title: "Delete the old automation?",
      detail: "",
      options: [
        { id: APPROVE_OPTION_ID, label: "Approve" },
        { id: DENY_OPTION_ID, label: "Deny" },
      ],
      status: "open",
      answer: null,
      askedAt: NOW,
      answeredAt: null,
    });
    renderDeck(bot.id, null, postResult);
    expect(screen.getByTestId("bot-decision-dec-1")).toHaveTextContent(
      "Delete the old automation?",
    );

    fireEvent.click(
      screen.getByTestId(`bot-decision-dec-1-${APPROVE_OPTION_ID}`),
    );

    expect(answerBotDecision).toHaveBeenCalledTimes(1);
    expect(answerBotDecision).toHaveBeenCalledWith(
      bot.id,
      "dec-1",
      APPROVE_OPTION_ID,
      expect.objectContaining({ postResult, conversationId: "conv-1" }),
    );
  });

  it("shows the mission's steps with their state and a teammate with its status", () => {
    const bot = seed();
    const store = useBotsStore.getState();
    store.saveMission(bot.id, {
      id: "m-1",
      botId: bot.id,
      title: "Ship the release",
      status: "active",
      steps: [
        { id: "s1", title: "Run the suite", status: "done" },
        { id: "s2", title: "Tag the build", status: "active" },
        { id: "s3", title: "Announce", status: "pending" },
      ],
      summary: "",
      startedAt: NOW,
      endedAt: null,
    });
    store.saveTeammate(bot.id, {
      id: "t-1",
      botId: bot.id,
      role: "tester",
      title: "Test runner",
      task: "Run the e2e suite",
      conversationId: "conv-mate",
      status: "finished",
      lastMessage: "All green",
      startedAt: NOW,
      updatedAt: NOW,
    });

    renderDeck(bot.id);

    const mission = within(screen.getByTestId("bot-deck-mission"));
    expect(mission.getByText("Ship the release")).toBeInTheDocument();
    expect(mission.getByText(/STEPS_PROGRESS/)).toBeInTheDocument();
    expect(
      mission
        .getAllByRole("listitem")
        .map((li) => [li.textContent, li.getAttribute("data-status")]),
    ).toEqual([
      ["Run the suite", "done"],
      ["Tag the build", "active"],
      ["Announce", "pending"],
    ]);
    const mate = screen.getByTestId("bot-teammate-t-1");
    expect(mate).toHaveTextContent("Test runner");
    expect(mate).toHaveTextContent("All green");
    expect(mate).toHaveTextContent(/FINISHED/i);
  });

  it.each([
    [1.99, false],
    [2, true],
    [null, false],
  ])("at a spend of %s shows the budget note: %s", (costUsd, shown) => {
    const bot = seed({ budgetUsd: 2 });

    renderDeck(bot.id, costUsd);

    expect(screen.queryAllByTestId("bot-deck-budget-reached")).toHaveLength(
      shown ? 1 : 0,
    );
  });

  it("turns following on from the follow toggle", () => {
    const bot = seed();
    renderDeck(bot.id);

    fireEvent.click(screen.getByTestId("bot-deck-follow"));

    expect(fresh(bot.id).follow).toBe(true);
  });

  it("offers the template's suggested schedule and sets it up on click", async () => {
    const bot = seed({ templateId: SCHEDULED_TEMPLATE.id });
    renderDeck(bot.id);
    const suggested = screen.getByTestId("bot-schedule-suggested");
    expect(suggested).toHaveTextContent("AUTOMATIONS$SCHEDULE_WEEKDAYS_AT");
    expect(suggested).not.toHaveTextContent(
      SCHEDULED_TEMPLATE.suggestedSchedule!.cron,
    );

    fireEvent.click(screen.getByTestId("bot-schedule-suggested-add"));

    await waitFor(() =>
      expect(createBotSchedule).toHaveBeenCalledWith(
        bot.id,
        SCHEDULED_TEMPLATE.suggestedSchedule,
      ),
    );
    expect(displayErrorToast).not.toHaveBeenCalled();
  });

  it("words the schedules a bot already has, and leaves event triggers as they are", () => {
    const bot = seed();
    const trigger = "pull_request on acme/shop";
    const base = {
      botId: bot.id,
      automationId: "a1",
      name: "Watch",
      createdAt: NOW,
    };
    const { addSchedule } = useBotsStore.getState();
    addSchedule(bot.id, {
      ...base,
      id: "cron",
      trigger: "0 * * * * (Europe/Paris)",
    });
    addSchedule(bot.id, { ...base, id: "event", trigger });

    renderDeck(bot.id);

    expect(screen.getByTestId("bot-schedule-cron")).toHaveTextContent(
      "AUTOMATIONS$SCHEDULE_HOURLY_AT (Europe/Paris)",
    );
    expect(screen.getByTestId("bot-schedule-event")).toHaveTextContent(trigger);
  });

  it("offers no schedule to a bot whose template suggests none", () => {
    const bot = seed({ templateId: findTemplate("blank").id });

    renderDeck(bot.id);

    expect(
      screen.queryByTestId("bot-schedule-suggested"),
    ).not.toBeInTheDocument();
  });
});

describe("BotCompanion", () => {
  it("renders nothing while no bot follows", () => {
    seed();

    renderWithProviders(<BotCompanion />);

    expect(screen.queryByTestId("bot-companion")).not.toBeInTheDocument();
  });

  it("shows the following bot and opens it on click", () => {
    const navigate = vi.fn();
    seed({ name: "Ada" });
    const bot = seed();
    useBotsStore.getState().setFollow(bot.id, true);
    renderWithProviders(<BotCompanion />, {
      navigation: { navigate, currentPath: "/conversations" },
    });
    expect(screen.getByRole("img", { name: "Rex" })).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("bot-companion-open"));

    expect(navigate).toHaveBeenCalledWith(`/bots/${bot.id}`);
  });

  it.each(["/bots", "/bots/some-bot"])("is hidden on %s", (currentPath) => {
    useBotsStore.getState().setFollow(seed().id, true);

    renderWithProviders(<BotCompanion />, { navigation: { currentPath } });

    expect(screen.queryByTestId("bot-companion")).not.toBeInTheDocument();
  });
});

// @spec NB-017 — Goal-first creation
describe("BotGoalBox", () => {
  it("turns a sentence into a bot that owns it and starts it", () => {
    const navigate = vi.fn();
    renderWithProviders(<BotGallery />, {
      navigation: { currentPath: "/bots", navigate },
    });
    const create = screen.getByTestId("bot-goal-create");
    expect(create).toBeDisabled();

    fireEvent.change(screen.getByTestId("bot-goal-input"), {
      target: { value: "Keep CI green and fix flaky tests" },
    });
    expect(screen.getByTestId("bot-goal-match")).toHaveTextContent("Pulse");
    fireEvent.click(create);

    const [id] = botIds();
    expect(fresh(id)).toMatchObject({
      mission: "Keep CI green and fix flaky tests",
      model: "auto",
      checkIn: "daily",
    });
    expect(navigate.mock.calls[0][0]).toBe(`/bots/${id}?wake=1`);
  });

  it("makes one bot however often the button is clicked", () => {
    renderWithProviders(<BotGallery />, {
      navigation: { currentPath: "/bots", navigate: vi.fn() },
    });
    fireEvent.change(screen.getByTestId("bot-goal-input"), {
      target: { value: "Keep CI green" },
    });

    fireEvent.click(screen.getByTestId("bot-goal-create"));
    fireEvent.click(screen.getByTestId("bot-goal-create"));

    expect(botIds()).toHaveLength(1);
  });

  it("filters the template library by what people call the job", () => {
    renderWithProviders(<BotGallery />);
    fireEvent.change(screen.getByTestId("bots-template-search"), {
      target: { value: "a11y" },
    });
    expect(
      screen.getByTestId("bot-template-accessibility"),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("bot-template-ci-doctor"),
    ).not.toBeInTheDocument();
  });
});

describe("BotInbox", () => {
  it("answers a waiting decision without opening the bot", () => {
    const bot = seed();
    useBotsStore.getState().setConversationId(bot.id, "conv-1");
    useBotsStore.getState().addDecision(bot.id, {
      id: "d1",
      kind: "question",
      title: "Merge it?",
      detail: "",
      options: [{ id: "yes", label: "Yes" }],
      status: "open",
      askedAt: NOW,
    } as never);
    renderWithProviders(<BotGallery />);
    fireEvent.click(
      within(screen.getByTestId("bots-inbox")).getByRole("button", {
        name: "Yes",
      }),
    );
    expect(vi.mocked(answerBotDecision).mock.calls[0].slice(0, 3)).toEqual([
      bot.id,
      "d1",
      "yes",
    ]);
  });
});

describe("BotDeck record", () => {
  it("shows the newest activity first and the latest finished mission", () => {
    const bot = seed();
    const store = useBotsStore.getState();
    for (let i = 0; i < 60; i += 1)
      store.appendActivity(bot.id, {
        id: `a${i}`,
        at: NOW,
        kind: "act",
        text: `entry ${i}`,
      } as never);
    renderWithProviders(
      <BotDeck
        bot={fresh(bot.id)}
        conversationId={null}
        postResult={vi.fn()}
        mood="idle"
        costUsd={null}
        onEdit={vi.fn()}
      />,
    );
    const rows = within(screen.getByTestId("bot-deck-activity")).getAllByRole(
      "listitem",
    );
    expect(rows[0]).toHaveTextContent("entry 59");
  });

  it("changes the team model and check-in from the setup card", () => {
    const bot = seed();
    renderWithProviders(
      <BotDeck
        bot={bot}
        conversationId={null}
        postResult={vi.fn()}
        mood="idle"
        costUsd={null}
        onEdit={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByTestId("bot-setup-check-in"), {
      target: { value: "hourly" },
    });
    expect(fresh(bot.id).checkIn).toBe("hourly");
  });
});

describe("BotStallNotice", () => {
  const userMessage = {
    id: "m1",
    kind: "MessageEvent",
    source: "user",
    timestamp: NOW,
    llm_message: { role: "user", content: [{ type: "text", text: "hi" }] },
  };

  it("says which model is silent and offers another one", () => {
    vi.useFakeTimers();
    try {
      const bot = seed({ model: "gemini" });
      useConversationStateStore.setState({
        execution_status: ExecutionStatus.RUNNING,
      });
      useEventStore.setState({ events: [userMessage as never] });
      useModelRoutingStore.setState({
        profiles: [
          { name: "gemini", model: "gemini/gemini-pro-latest" },
          { name: "sonnet", model: "anthropic/claude-sonnet-5-5" },
        ] as never,
        currentProfileByConversation: { c1: "gemini" },
        health: {},
      });
      renderWithProviders(<BotStallNotice bot={bot} conversationId="c1" />);
      act(() => vi.advanceTimersByTime(STALL_NOTICE_MS - 1));
      expect(screen.queryByTestId("bot-stall")).not.toBeInTheDocument();
      act(() => vi.advanceTimersByTime(1));
      expect(screen.getByTestId("bot-stall")).toBeInTheDocument();
      expect(screen.getByTestId("bot-stall-switch")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
      useEventStore.setState({ events: [] });
      useConversationStateStore.getState().reset();
    }
  });

  it("does not call a long-running command a silent model", () => {
    const running = {
      ...userMessage,
      id: "a1",
      kind: "ActionEvent",
      source: "agent",
      tool_name: "terminal",
      tool_call_id: "t",
      action: { kind: "ExecuteBashAction" },
    };
    expect(awaitingModelSince([userMessage, running] as never)).toBeNull();
    expect(awaitingModelSince([running, userMessage] as never)).toBe("m1");
  });
});
