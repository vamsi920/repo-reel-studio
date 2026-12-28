import { beforeEach, describe, expect, it, vi } from "vitest";
import { createCatchUpHistoryLoader } from "#/services/studio-catch-up-history";
import {
  COMMAND_SHAPES,
  RECEIPT_NEXT_STEP,
  clearStaleGenerating,
  completionBlockers,
  handleSynthControlAction,
  replayMissedSynthCommands,
  runGeneration,
  shouldAutoContinue,
  shouldContinueMidPlan,
  withNextStep,
} from "#/services/synth-control";
import { SYNTH_RESULT_PREFIX } from "#/constants/synth-control";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import { isSynthReceiptEvent } from "#/utils/synth-receipt";
import { getCachedRun, useSynthStudioStore } from "#/stores/synth-studio-store";
import type { SynthControlAction } from "#/types/agent-server/core";
import type { RunInWorkspace } from "#/lib/modernization/replay-harness";
import { PRISMA_SHOP } from "../lib/synth/fixtures";
import { clearDocumentCache, ingestDocument } from "#/services/synth-documents";

vi.mock(
  "#/api/conversation-service/agent-server-conversation-service.api",
  () => ({
    default: { sendMessage: vi.fn().mockResolvedValue(undefined) },
  }),
);

const leaving = vi.hoisted(() => ({ value: false }));
vi.mock("#/utils/page-leaving", () => ({
  isPageLeaving: () => leaving.value,
}));

const CONVERSATION = "conv-synth";

function action(
  command: string,
  payload?: Record<string, unknown>,
): SynthControlAction {
  return {
    kind: "ClientAction_synth_control",
    command,
    payload: payload ?? null,
  } as unknown as SynthControlAction;
}

function parseReceipt(message: string): Record<string, unknown> {
  expect(message.startsWith(SYNTH_RESULT_PREFIX)).toBe(true);
  return JSON.parse(message.slice(SYNTH_RESULT_PREFIX.length));
}

/** A fake workspace: a Prisma schema on disk, writes recorded. */
function fakeWorkspace() {
  const written: string[] = [];
  const files: Record<string, string> = { "prisma/schema.prisma": PRISMA_SHOP };
  const run: RunInWorkspace = async (command) => {
    if (command.startsWith("find "))
      return { exit_code: 0, stdout: "./prisma/schema.prisma\n" };
    const read = command.match(
      /^test -f '([^']+)' && head -c \d+ '[^']+' \| base64/,
    );
    if (read) {
      const content = files[read[1]];
      return content === undefined
        ? { exit_code: 0, stdout: "" }
        : {
            exit_code: 0,
            stdout: Buffer.from(content, "utf8").toString("base64"),
          };
    }
    if (command.startsWith("mkdir ")) return { exit_code: 0, stdout: "" };
    const write = command.match(/base64 -d >>? (\S+)$/);
    if (write) {
      if (!written.includes(write[1])) written.push(write[1]);
      return { exit_code: 0, stdout: "" };
    }
    return { exit_code: 0, stdout: "" };
  };
  return { run, written };
}

async function dispatch(
  command: string,
  payload?: Record<string, unknown>,
  runInWorkspace?: RunInWorkspace,
) {
  const postResult = vi.fn();
  await handleSynthControlAction(action(command, payload), {
    postResult,
    conversationId: CONVERSATION,
    runInWorkspace,
    now: () => Date.parse("2026-10-21T12:00:00Z"),
  });
  return postResult.mock.calls.map((call) => parseReceipt(call[0] as string));
}

function seedProject() {
  const store = useSynthStudioStore.getState();
  store.reset();
  const project = store.createProject({
    name: "shop",
    source: { kind: "repository", name: "acme/shop", branch: "main" },
  });
  store.setConversationId(project.id, CONVERSATION);
  return project.id;
}

const USERS_ENTITY = {
  name: "User",
  table: "users",
  evidence: ["src/models/user.py"],
  fields: [
    { name: "id", type: "integer", primary_key: true },
    { name: "email", type: "varchar(255)", unique: true },
    { name: "role", type: "string", enum_values: ["admin", "member"] },
    { name: "created_at", type: "timestamptz" },
  ],
};
const ORDERS_ENTITY = {
  name: "Order",
  evidence: ["src/models/order.py"],
  fields: [
    { name: "id", type: "integer", primary_key: true },
    { name: "user_id", type: "integer", references: "user.id" },
    {
      name: "status",
      type: "string",
      enum_values: ["pending", "paid", "shipped"],
    },
    { name: "total_cents", type: "integer", min: 0 },
    { name: "shipped_at", type: "datetime", nullable: true },
  ],
};

describe("synth_control dispatcher", () => {
  let projectId: string;
  beforeEach(() => {
    leaving.value = false;
    projectId = seedProject();
  });

  it("rejects unknown commands with the valid list, and rejects when no project owns the conversation", async () => {
    const [unknown] = await dispatch("explode");
    expect(unknown.status).toBe("rejected");
    expect(unknown.valid_commands).toContain("describe");
    useSynthStudioStore.getState().reset();
    const [orphan] = await dispatch("describe");
    expect(orphan).toMatchObject({ status: "rejected", reason: "no_project" });
  });

  it("keeps database column names from an import through later record_model calls", async () => {
    const { run } = fakeWorkspace();
    await dispatch("import_schema", { paths: ["prisma/schema.prisma"] }, run);
    const user = () =>
      useSynthStudioStore
        .getState()
        .projects[projectId].model.entities.find((e) => e.id === "user")!;
    const before = user().fields.length;
    await dispatch("record_model", {
      entities: [
        {
          name: "User",
          evidence: ["prisma/schema.prisma"],
          fields: [
            { name: "firstName", type: "string", max_length: 50 },
            // The agent read the database, not the Prisma model.
            { name: "last_name", type: "string", max_length: 60 },
            { name: "nickName", type: "string", column: "nick_name" },
          ],
        },
      ],
    });
    const byName = new Map(user().fields.map((f) => [f.name, f]));
    expect(byName.get("firstName")).toMatchObject({
      column: "first_name",
      maxLength: 50,
    });
    expect(byName.get("lastName")).toMatchObject({
      column: "last_name",
      maxLength: 60,
    });
    expect(byName.get("nickName")?.column).toBe("nick_name");
    expect(user().fields).toHaveLength(before + 1);
    const [described] = await dispatch("describe", undefined, run);
    expect(JSON.stringify(described.model)).toContain("column=first_name");
  });

  it("describe returns the project, shapes, built-in scenarios and the schema files it found", async () => {
    const { run } = fakeWorkspace();
    const [r] = await dispatch("describe", undefined, run);
    expect(r.status).toBe("ok");
    expect(r.resumed).toBe(false);
    expect(r.commands).toEqual(COMMAND_SHAPES);
    expect(r.schema_files_found).toEqual(["prisma/schema.prisma"]);
    expect((r.scenarios as { id: string }[]).map((s) => s.id)).toEqual([
      "smoke",
      "realistic",
      "edge_cases",
      "load",
    ]);
    expect(r.completion_blockers).toEqual([
      "no_entities",
      "no_valid_run",
      "no_verified_run",
    ]);
  });

  it("answers calls sent back to back in order: generate waits for the import before it", async () => {
    // Arrange: a slow workspace read, and the agent's calls fired without
    // waiting for receipts (as a client tool is answered "dispatched").
    const { run: fast } = fakeWorkspace();
    const slow: RunInWorkspace = async (command) => {
      await new Promise((resolve) => {
        setTimeout(resolve, 30);
      });
      return fast(command);
    };
    const postResult = vi.fn();
    const context = {
      postResult,
      conversationId: CONVERSATION,
      runInWorkspace: slow,
      now: () => Date.parse("2026-10-21T12:00:00Z"),
    };

    // Act
    await Promise.all([
      handleSynthControlAction(
        action("import_schema", { paths: ["prisma/schema.prisma"] }),
        { ...context, actionId: "call-import" },
      ),
      handleSynthControlAction(
        action("generate", { scenario_id: "smoke", write: false }),
        { ...context, actionId: "call-generate" },
      ),
    ]);

    // Assert
    const [imported, generated] = postResult.mock.calls.map((call) =>
      parseReceipt(call[0] as string),
    );
    expect(imported).toMatchObject({ status: "ok", entities_total: 6 });
    expect(generated).toMatchObject({ status: "ok" });
    expect(
      useSynthStudioStore.getState().projects[projectId].runs,
    ).toHaveLength(1);
  });

  it("import_schema parses workspace files into the model and needs a runtime", async () => {
    const [noRuntime] = await dispatch("import_schema", {
      paths: ["prisma/schema.prisma"],
    });
    expect(noRuntime).toMatchObject({
      status: "rejected",
      reason: "no_runtime",
    });
    const { run } = fakeWorkspace();
    const [r] = await dispatch(
      "import_schema",
      { paths: ["prisma/schema.prisma", "missing.sql"] },
      run,
    );
    expect(r.status).toBe("ok");
    expect(r.entities_total).toBe(6);
    expect(r.model_problems).toEqual([]);
    const imported = r.imported as {
      path: string;
      error?: string;
      entities?: string[];
    }[];
    expect(imported[0].entities).toContain("order_item");
    expect(imported[1].error).toBe("not_found_or_unreadable");
    expect(useSynthStudioStore.getState().projects[projectId].status).toBe(
      "modeling",
    );
  });

  it("record_model normalises types, references and enums, merges by id, and refuses secrets", async () => {
    const [r] = await dispatch("record_model", {
      entities: [USERS_ENTITY, ORDERS_ENTITY],
    });
    expect(r).toMatchObject({
      status: "ok",
      recorded: ["user", "order"],
      entities_total: 2,
      model_problems: [],
    });
    const model = useSynthStudioStore.getState().projects[projectId].model;
    const user = model.entities.find((e) => e.id === "user")!;
    expect(user.fields.find((f) => f.name === "email")).toMatchObject({
      type: "string",
      unique: true,
      semantic: "email",
    });
    expect(user.fields.find((f) => f.name === "role")).toMatchObject({
      type: "enum",
      enumValues: ["admin", "member"],
    });
    expect(user.fields.find((f) => f.name === "created_at")?.type).toBe(
      "datetime",
    );
    const order = model.entities.find((e) => e.id === "order")!;
    expect(order.fields.find((f) => f.name === "user_id")?.references).toEqual({
      entity: "user",
      field: "id",
    });

    // A later mention adds a field without erasing the earlier ones.
    const [again] = await dispatch("record_model", {
      entities: [
        {
          name: "User",
          fields: [{ name: "phone", type: "string", nullable: true }],
        },
      ],
    });
    expect(again.status).toBe("ok");
    const merged = useSynthStudioStore
      .getState()
      .projects[projectId].model.entities.find((e) => e.id === "user")!;
    expect(merged.fields.map((f) => f.name)).toEqual([
      "id",
      "email",
      "role",
      "created_at",
      "phone",
    ]);

    const [secret] = await dispatch("record_model", {
      entities: [
        {
          name: "Cfg",
          fields: [
            {
              name: "token",
              type: "string",
              description: "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
            },
          ],
        },
      ],
    });
    expect(secret).toMatchObject({
      status: "rejected",
      reason: "looks_like_credential",
    });
    const [empty] = await dispatch("record_model", {
      entities: [{ name: "Nothing" }],
    });
    expect(empty).toMatchObject({ status: "rejected", reason: "no_entities" });
  });

  it("record_rules / record_flows / record_profile validate against the model", async () => {
    await dispatch("record_model", { entities: [USERS_ENTITY, ORDERS_ENTITY] });
    const [rules] = await dispatch("record_rules", {
      rules: [
        {
          entity: "order",
          description: "shipped orders have shipped_at",
          spec: {
            kind: "implies",
            if: { field: "status", in: ["shipped"] },
            then: { field: "shipped_at", isNull: false },
          },
        },
        {
          entity: "order",
          description: "bad field",
          spec: { kind: "range", field: "nope", min: 0 },
        },
        {
          entity: "ghost",
          description: "bad entity",
          spec: { kind: "range", field: "x" },
        },
      ],
    });
    expect(rules.status).toBe("ok");
    expect(rules.recorded).toHaveLength(1);
    expect(rules.invalid).toHaveLength(2);

    const [flows] = await dispatch("record_flows", {
      flows: [
        {
          name: "Checkout",
          from: "POST /checkout",
          to: "orders table",
          via: "HTTP",
          entities: ["order", "user", "unknown"],
        },
      ],
    });
    expect(flows).toMatchObject({ status: "ok", recorded: ["checkout"] });
    expect(
      useSynthStudioStore.getState().projects[projectId].model.flows[0]
        .entities,
    ).toEqual(["order", "user"]);

    const [profile] = await dispatch("record_profile", {
      entity: "order",
      field: "status",
      distribution: {
        kind: "categorical",
        weights: { paid: 70, pending: 20, shipped: 10 },
      },
    });
    expect(profile).toMatchObject({ status: "ok", kind: "categorical" });
    const [personal] = await dispatch("record_profile", {
      entity: "user",
      field: "email",
      distribution: { kind: "categorical", weights: { "someone@corp.com": 3 } },
    });
    expect(personal).toMatchObject({
      status: "rejected",
      reason: "labels_look_personal",
    });
    const [unknownField] = await dispatch("record_profile", {
      entity: "user",
      field: "zzz",
      distribution: { kind: "null_rate", rate: 0.5 },
    });
    expect(unknownField).toMatchObject({
      status: "rejected",
      reason: "unknown_field",
    });
  });

  it("record_rules removes rules by id and reports unknown ids", async () => {
    await dispatch("record_model", { entities: [USERS_ENTITY, ORDERS_ENTITY] });
    await dispatch("record_rules", {
      rules: [
        {
          id: "total_600_900",
          entity: "order",
          description: "total between 600 and 900",
          spec: { kind: "range", field: "total_cents", min: 600, max: 900 },
        },
      ],
    });

    const [receipt] = await dispatch("record_rules", {
      remove: ["total_600_900", "no_such_rule"],
    });

    expect(receipt).toMatchObject({
      status: "ok",
      removed: ["total_600_900"],
      unknown_rule_ids: ["no_such_rule"],
    });
    expect(
      useSynthStudioStore.getState().projects[projectId].model.rules,
    ).toEqual([]);
  });

  it("record_rules applies a single-field unique to the field and explains unreadable specs", async () => {
    await dispatch("record_model", { entities: [USERS_ENTITY, ORDERS_ENTITY] });
    const [receipt] = await dispatch("record_rules", {
      rules: [
        {
          entity: "user",
          description: "email is unique",
          spec: { kind: "unique_together", fields: ["email"] },
        },
        {
          entity: "order",
          description: "one order per total",
          evidence: ["src/models/order.py"],
          spec: { kind: "unique", field: "total_cents" },
        },
        {
          entity: "order",
          description: "broken",
          spec: { kind: "compare", field: "total_cents", op: "above" },
        },
      ],
    });
    expect(receipt).toMatchObject({
      status: "ok",
      already_covered: ["user.email unique"],
      recorded: ["order.total_cents unique"],
    });
    const { model } = useSynthStudioStore.getState().projects[projectId];
    const field = (entity: string, name: string) =>
      model.entities
        .find((e) => e.id === entity)
        ?.fields.find((f) => f.name === name);
    expect(field("order", "total_cents")?.unique).toBe(true);
    expect(model.rules).toEqual([]);
    const [invalid] = receipt.invalid as string[];
    expect(invalid).toContain("{kind:'compare', field, op:");
    expect(invalid).not.toContain("kind:'range'");
  });

  it("ask_choice renders a card and waits; the answer is posted by the UI", async () => {
    const [r] = await dispatch("ask_choice", {
      question_id: "purpose",
      title: "What is the data for?",
      options: [
        { id: "tests", label: "Automated tests", recommended: true },
        { id: "demo", label: "Demo" },
      ],
    });
    expect(r).toMatchObject({ status: "pending_user", question_id: "purpose" });
    const project = useSynthStudioStore.getState().projects[projectId];
    expect(project.status).toBe("interviewing");
    expect(project.questions[0].options[0].recommended).toBe(true);
    const [bad] = await dispatch("ask_choice", { title: "no options" });
    expect(bad).toMatchObject({ status: "rejected", reason: "no_options" });
    useSynthStudioStore
      .getState()
      .answerQuestion(projectId, "purpose", ["demo"]);
    const [again] = await dispatch("ask_choice", {
      question_id: "purpose",
      title: "again?",
      options: [{ id: "x", label: "X" }],
    });
    expect(again).toMatchObject({
      status: "answered",
      question_id: "purpose",
      selected: ["demo"],
    });
    expect(
      useSynthStudioStore.getState().projects[projectId].questions[0].status,
    ).toBe("answered");
  });

  it("generate refuses an invalid model, then generates, validates, writes and reports; report_verification and complete are gated", async () => {
    const { run, written } = fakeWorkspace();
    const [noModel] = await dispatch("generate", {}, run);
    expect(noModel).toMatchObject({
      status: "rejected",
      reason: "model_invalid",
    });

    await dispatch("record_model", { entities: [USERS_ENTITY, ORDERS_ENTITY] });
    await dispatch("record_rules", {
      rules: [
        {
          entity: "order",
          description: "shipped has date",
          spec: {
            kind: "implies",
            if: { field: "status", in: ["shipped"] },
            then: { field: "shipped_at", isNull: false },
          },
        },
      ],
    });
    const [unknownScenario] = await dispatch(
      "generate",
      { scenario_id: "nope" },
      run,
    );
    expect(unknownScenario).toMatchObject({
      status: "rejected",
      reason: "unknown_scenario",
    });

    const [set] = await dispatch("set_scenarios", {
      scenarios: [
        {
          id: "churn",
          name: "Churn",
          counts: { user: 30, order: 90 },
          overrides: [
            { entity: "order", field: "status", values: ["shipped"] },
          ],
        },
      ],
    });
    expect(set.status).toBe("ok");
    const [gen] = await dispatch(
      "generate",
      { scenario_id: "churn", seed: 7, formats: ["json", "sql_postgres"] },
      run,
    );
    expect(gen.status).toBe("ok");
    expect(gen.rows_total).toBe(120);
    expect(gen.validation).toMatchObject({ ok: true });
    expect(gen.dir).toMatch(/^synthetic-data\/run_/);
    expect(written.some((p) => p.endsWith("/seed.postgres.sql"))).toBe(true);
    expect(written.some((p) => p.endsWith("/manifest.json"))).toBe(true);
    expect(written.some((p) => p.endsWith("/privacy-report.md"))).toBe(true);
    const runId = gen.run_id as string;
    const project = useSynthStudioStore.getState().projects[projectId];
    expect(project.runs[0]).toMatchObject({
      id: runId,
      seed: 7,
      triggeredBy: "agent",
      rowsTotal: 120,
    });
    expect(project.runs[0].preview.order.length).toBeLessThanOrEqual(8);
    expect(
      getCachedRun(runId)?.dataset.tables.order.every(
        (r) => r.status === "shipped" && r.shipped_at !== null,
      ),
    ).toBe(true);
    expect(project.status).toBe("ready");

    const [tooEarly] = await dispatch("complete", { summary: "done" });
    expect(tooEarly).toMatchObject({
      status: "rejected",
      reason: "verification_required",
    });
    expect(tooEarly.missing).toEqual(["no_verified_run"]);

    const [nothing] = await dispatch("report_verification", { run_id: runId });
    expect(nothing).toMatchObject({
      status: "rejected",
      reason: "nothing_verified",
    });
    const [badTests] = await dispatch("report_verification", {
      run_id: runId,
      tests_total: 3,
      tests_passing: 4,
    });
    expect(badTests).toMatchObject({
      status: "rejected",
      reason: "tests_passing_exceeds_total",
    });
    const [failing] = await dispatch("report_verification", {
      run_id: runId,
      tests_total: 3,
      tests_passing: 2,
    });
    expect(failing).toMatchObject({ status: "ok", verified: false });
    const [verified] = await dispatch("report_verification", {
      run_id: runId,
      loaded_into: "postgres shop_test",
      rows_loaded: 120,
      tests_total: 3,
      tests_passing: 3,
    });
    expect(verified).toMatchObject({ status: "ok", verified: true });
    expect(
      completionBlockers(useSynthStudioStore.getState().projects[projectId]),
    ).toEqual([]);

    // A card still on screen holds completion, and the receipt names it.
    await dispatch("ask_choice", {
      question_id: "ssn",
      title: "How should SSNs look?",
      options: [{ id: "mask", label: "Masked" }],
    });
    const [waiting] = await dispatch("complete", { summary: "done" });
    expect(waiting).toMatchObject({
      status: "rejected",
      missing: ["open_questions"],
      open_questions: ["ssn"],
    });
    useSynthStudioStore.getState().answerQuestion(projectId, "ssn", ["mask"]);

    const [done] = await dispatch("complete", {
      summary: "120 rows, loaded and tested",
      artifacts: ["synthetic-data"],
    });
    expect(done).toMatchObject({ status: "ok", completed: true });
    expect(useSynthStudioStore.getState().projects[projectId].status).toBe(
      "done",
    );
  });

  it("runGeneration from the UI records a user-triggered run even without a runtime", async () => {
    await dispatch("record_model", { entities: [USERS_ENTITY, ORDERS_ENTITY] });
    const outcome = await runGeneration(
      projectId,
      { scenarioId: "smoke", seed: "abc" },
      { triggeredBy: "user" },
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.run.triggeredBy).toBe("user");
    expect(outcome.run.workspaceDir).toBeUndefined();
    expect(outcome.run.writtenFiles).toEqual([]);
    expect(
      getCachedRun(outcome.run.id)?.files.some(
        (f) => f.path === "seed.postgres.sql",
      ),
    ).toBe(true);
  });

  it("log appends without a receipt; receipts carry the next-step nudge and are hidden from the transcript", async () => {
    const receipts = await dispatch("log", {
      text: "reading models",
      level: "info",
    });
    expect(receipts).toEqual([]);
    expect(useSynthStudioStore.getState().projects[projectId].log[0].text).toBe(
      "reading models",
    );
    const nudged = withNextStep(`${SYNTH_RESULT_PREFIX}{"status":"ok"}`);
    expect(JSON.parse(nudged.slice(SYNTH_RESULT_PREFIX.length)).next).toBe(
      RECEIPT_NEXT_STEP,
    );
    expect(withNextStep("plain")).toBe("plain");
    const event = {
      id: "e1",
      kind: "MessageEvent",
      source: "user",
      timestamp: "2026-10-21T12:00:00Z",
      llm_message: {
        role: "user",
        content: [
          { type: "text", text: `${SYNTH_RESULT_PREFIX}{"status":"ok"}` },
        ],
      },
    } as never;
    expect(isSynthReceiptEvent(event)).toBe(true);
  });

  it("auto-continue fires once per answered receipt and never while a card is open", () => {
    const base = {
      agentIdle: true,
      lastReceiptAt: 1000,
      nudgedForReceiptAt: null,
      now: 2000,
    };
    const idle = { status: "ready" as const, questions: [] };
    expect(shouldAutoContinue({ ...base, project: idle })).toBe(true);
    expect(
      shouldAutoContinue({ ...base, nudgedForReceiptAt: 1000, project: idle }),
    ).toBe(false);
    expect(
      shouldAutoContinue({ ...base, agentIdle: false, project: idle }),
    ).toBe(false);
    expect(
      shouldAutoContinue({ ...base, now: 1000 + 121_000, project: idle }),
    ).toBe(false);
    expect(
      shouldAutoContinue({
        ...base,
        project: { status: "ready", questions: [{ status: "open" } as never] },
      }),
    ).toBe(false);
    expect(
      shouldAutoContinue({
        ...base,
        project: { status: "done", questions: [] },
      }),
    ).toBe(false);
  });

  it("mid-plan nudge fires once per idle period while the dataset is incomplete, not on questions, not after giving up", async () => {
    await dispatch("record_model", { entities: [USERS_ENTITY, ORDERS_ENTITY] });
    const project = useSynthStudioStore.getState().projects[projectId];
    const base = {
      agentIdle: true,
      idleAt: 10,
      nudgedForIdleAt: null,
      nudgesWithoutProgress: 0,
      lastAgentText: "Importing the schema now.",
      project,
    };
    expect(shouldContinueMidPlan(base)).toBe(true);
    expect(
      shouldContinueMidPlan({
        ...base,
        lastAgentText: "The model is recorded. Let me know when to generate.",
      }),
    ).toBe(false);
    expect(shouldContinueMidPlan({ ...base, nudgedForIdleAt: 10 })).toBe(false);
    expect(shouldContinueMidPlan({ ...base, nudgesWithoutProgress: 3 })).toBe(
      false,
    );
    expect(
      shouldContinueMidPlan({
        ...base,
        lastAgentText: "Which database do you use?",
      }),
    ).toBe(false);
    expect(shouldContinueMidPlan({ ...base, agentIdle: false })).toBe(false);
    expect(
      shouldContinueMidPlan({
        ...base,
        project: { ...project, status: "done" },
      }),
    ).toBe(false);
    // The studio is still writing a dataset the agent waits for.
    expect(
      shouldContinueMidPlan({
        ...base,
        project: { ...project, status: "generating" },
      }),
    ).toBe(false);
    expect(
      shouldContinueMidPlan({
        ...base,
        project: { ...project, questions: [{ status: "open" } as never] },
      }),
    ).toBe(false);
  });

  it("a run whose rule checks failed is not verified, even when its rows loaded", async () => {
    // Arrange
    await dispatch("record_model", { entities: [USERS_ENTITY, ORDERS_ENTITY] });
    const [generated] = await dispatch("generate", {
      scenario_id: "smoke",
      write: false,
    });

    // Act
    const [reported] = await dispatch("report_verification", {
      run_id: generated.run_id,
      rows_loaded: 48,
      tests_total: 2,
      tests_passing: 0,
    });
    const [completed] = await dispatch("complete", { summary: "done" });

    // Assert
    expect(reported).toMatchObject({ status: "ok", verified: false });
    expect(completed).toMatchObject({
      status: "rejected",
      missing: ["no_verified_run"],
    });
  });

  it("nudges an agent that stopped after a verified run without completing (seen live)", async () => {
    // Arrange: a valid, verified run, "complete" not called yet.
    await dispatch("record_model", { entities: [USERS_ENTITY, ORDERS_ENTITY] });
    const [generated] = await dispatch("generate", {
      scenario_id: "smoke",
      write: false,
    });
    await dispatch("report_verification", {
      run_id: generated.run_id,
      rows_loaded: 10,
    });
    const project = useSynthStudioStore.getState().projects[projectId];
    expect(completionBlockers(project)).toEqual([]);

    // Act
    const nudge = shouldContinueMidPlan({
      agentIdle: true,
      idleAt: 10,
      nudgedForIdleAt: null,
      nudgesWithoutProgress: 0,
      lastAgentText:
        "I've asked the studio for the current state. I'll wait for it before I file the summary.",
      project,
    });

    // Assert
    expect(nudge).toBe(true);
  });

  // @spec BF-560 — a page frozen or closed for more than ten minutes.
  it("replay applies an unanswered call over ten minutes old and records its receipt without starting the agent", async () => {
    const send = vi.mocked(AgentServerConversationService.sendMessage);
    send.mockClear();
    const postResult = vi.fn();
    const projectId = Object.keys(useSynthStudioStore.getState().projects)[0];
    const replayed = await replayMissedSynthCommands(
      [
        {
          id: "r0",
          kind: "MessageEvent",
          source: "user",
          llm_message: {
            role: "user",
            content: [
              {
                type: "text",
                text: `${SYNTH_RESULT_PREFIX}${JSON.stringify({ status: "ok", action_id: "z0" })}`,
              },
            ],
          },
        } as never,
        {
          id: "late1",
          kind: "ActionEvent",
          source: "agent",
          timestamp: "2026-10-21T11:00:00Z",
          tool_name: "synth_control",
          tool_call_id: "late1",
          action: {
            kind: "ClientAction_synth_control",
            command: "record_model",
            payload: { entities: [ORDERS_ENTITY] },
          },
        } as never,
      ],
      {
        postResult,
        conversationId: CONVERSATION,
        now: () => Date.parse("2026-10-21T12:01:00Z"),
      },
    );
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));

    expect(replayed).toEqual(["late1"]);
    expect(postResult).not.toHaveBeenCalled();
    expect(send.mock.calls[0][3]).toEqual({ run: false });
    expect(
      useSynthStudioStore
        .getState()
        .projects[projectId].model.entities.map((e) => e.name),
    ).toContain(ORDERS_ENTITY.name);
  });

  // @spec BF-570 — the receipt that proves the call unanswered is not loaded.
  it("replay applies a late call when its last receipt lies before the loaded events", async () => {
    const send = vi.mocked(AgentServerConversationService.sendMessage);
    send.mockClear();
    const receipt = {
      id: "r9",
      kind: "MessageEvent",
      source: "user",
      timestamp: "2026-10-21T10:00:00Z",
      llm_message: {
        role: "user",
        content: [
          {
            type: "text",
            text: `${SYNTH_RESULT_PREFIX}${JSON.stringify({ status: "ok", action_id: "z9" })}`,
          },
        ],
      },
    } as never;
    const lateCall = {
      id: "late2",
      kind: "ActionEvent",
      source: "agent",
      timestamp: "2026-10-21T11:00:00Z",
      tool_name: "synth_control",
      tool_call_id: "late2",
      action: {
        kind: "ClientAction_synth_control",
        command: "record_model",
        payload: { entities: [ORDERS_ENTITY] },
      },
    } as never;
    const load = createCatchUpHistoryLoader(
      SYNTH_RESULT_PREFIX,
      async () => ({ items: [receipt, lateCall], nextPageId: null }),
      () => Date.parse("2026-10-21T12:01:00Z"),
    );

    const replayed = await replayMissedSynthCommands(await load([lateCall]), {
      postResult: vi.fn(),
      conversationId: CONVERSATION,
      now: () => Date.parse("2026-10-21T12:01:00Z"),
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));

    expect(replayed).toEqual(["late2"]);
    expect(send.mock.calls[0][3]).toEqual({ run: false });
  });

  it("dispatches an action id at most once and replays unhandled commands from history (generate rejected, log skipped)", async () => {
    const postResult = vi.fn();
    // Five minutes after the calls: too old to run a missed generate.
    const ctx = {
      postResult,
      conversationId: CONVERSATION,
      now: () => Date.parse("2026-10-21T12:05:00Z"),
    };
    await handleSynthControlAction(
      action("record_model", { entities: [USERS_ENTITY] }),
      { ...ctx, actionId: "a1" },
    );
    await handleSynthControlAction(
      action("record_model", { entities: [USERS_ENTITY] }),
      { ...ctx, actionId: "a1" },
    );
    expect(postResult).toHaveBeenCalledTimes(1);

    const mk = (
      id: string,
      command: string,
      payload: Record<string, unknown>,
    ) =>
      ({
        id,
        kind: "ActionEvent",
        source: "agent",
        timestamp: "2026-10-21T12:00:00Z",
        tool_name: "synth_control",
        tool_call_id: id,
        action: { kind: "ClientAction_synth_control", command, payload },
      }) as never;
    postResult.mockClear();
    const replayed = await replayMissedSynthCommands(
      [
        mk("a1", "record_model", { entities: [USERS_ENTITY] }),
        mk("a2", "log", { text: "x" }),
        mk("a3", "record_model", { entities: [ORDERS_ENTITY] }),
        mk("a4", "generate", { scenario_id: "smoke" }),
        {
          id: "m1",
          kind: "MessageEvent",
          source: "user",
          llm_message: { role: "user", content: [] },
        } as never,
      ],
      ctx,
    );
    expect(replayed).toEqual(["a3", "a4"]);
    const receipts = postResult.mock.calls.map((c) =>
      parseReceipt(c[0] as string),
    );
    expect(receipts[0]).toMatchObject({ status: "ok", recorded: ["order"] });
    expect(receipts[1]).toMatchObject({
      status: "rejected",
      reason: "studio_was_away",
    });
    expect(
      useSynthStudioStore.getState().projects[projectId].handledActionIds,
    ).toEqual(["a1", "a2", "a3", "a4"]);
    // A second pass finds nothing new.
    expect(
      await replayMissedSynthCommands([mk("a3", "record_model", {})], ctx),
    ).toEqual([]);
  });

  it("runs a generate missed seconds ago (the page was loading) instead of rejecting it", async () => {
    // Arrange
    await dispatch("record_model", { entities: [USERS_ENTITY] });
    const postResult = vi.fn();
    const missed = {
      id: "gen-1",
      kind: "ActionEvent",
      source: "agent",
      timestamp: "2026-10-21T12:00:00Z",
      tool_name: "synth_control",
      tool_call_id: "gen-1",
      action: {
        kind: "ClientAction_synth_control",
        command: "generate",
        payload: { scenario_id: "smoke", write: false },
      },
    } as never;

    // Act
    await replayMissedSynthCommands([missed], {
      postResult,
      conversationId: CONVERSATION,
      now: () => Date.parse("2026-10-21T12:00:20Z"),
    });

    // Assert
    const [r] = postResult.mock.calls.map((c) => parseReceipt(c[0] as string));
    expect(r).toMatchObject({ status: "ok", action_id: "gen-1" });
    expect(
      useSynthStudioStore.getState().projects[projectId].runs,
    ).toHaveLength(1);
  });

  it("a missed generate replayed by two catch-ups at once makes one dataset", async () => {
    // Arrange
    await dispatch("record_model", { entities: [USERS_ENTITY] });
    const postResult = vi.fn();
    const missed = {
      id: "gen-2",
      kind: "ActionEvent",
      source: "agent",
      timestamp: "2026-10-21T12:00:00Z",
      tool_name: "synth_control",
      tool_call_id: "gen-2",
      action: {
        kind: "ClientAction_synth_control",
        command: "generate",
        payload: { scenario_id: "smoke", write: false },
      },
    } as never;
    const ctx = {
      postResult,
      conversationId: CONVERSATION,
      now: () => Date.parse("2026-10-21T12:00:20Z"),
    };

    // Act: the live path's catch-up and the page's timer, together.
    await Promise.all([
      replayMissedSynthCommands([missed], ctx),
      replayMissedSynthCommands([missed], ctx),
    ]);

    // Assert
    expect(postResult).toHaveBeenCalledTimes(1);
    expect(
      useSynthStudioStore.getState().projects[projectId].runs,
    ).toHaveLength(1);
  });

  it("a generate cut off by the page closing records nothing, says nothing and is left for the next page", async () => {
    // Arrange: the page is leaving and its workspace requests fail.
    await dispatch("record_model", { entities: [USERS_ENTITY] });
    leaving.value = true;
    const cutOff: RunInWorkspace = async () => {
      throw new Error("Failed to fetch");
    };
    const postResult = vi.fn();

    // Act
    await handleSynthControlAction(
      action("generate", { scenario_id: "smoke" }),
      {
        postResult,
        conversationId: CONVERSATION,
        runInWorkspace: cutOff,
        actionId: "gen-cut",
        now: () => Date.parse("2026-10-21T12:00:00Z"),
      },
    );

    // Assert
    const project = useSynthStudioStore.getState().projects[projectId];
    expect(postResult).not.toHaveBeenCalled();
    expect(project.runs).toHaveLength(0);
    expect(project.status).not.toBe("generating");
    expect(project.handledActionIds ?? []).not.toContain("gen-cut");
  });

  it("a project left on generating by a closed page is set back when the studio opens", () => {
    // Arrange
    useSynthStudioStore.getState().setStatus(projectId, "generating");

    // Act
    const fixed = clearStaleGenerating(projectId);

    // Assert
    expect(fixed).toBe(true);
    expect(useSynthStudioStore.getState().projects[projectId].status).toBe(
      "ready",
    );
  });

  it("record_model carries privacy choices and column context; describe lists pending privacy decisions; generate honours total_rows", async () => {
    const [r] = await dispatch("record_model", {
      entities: [
        {
          name: "Member",
          fields: [
            { name: "id", type: "integer", primary_key: true },
            { name: "ssn", type: "string" },
            { name: "card_number", type: "string", treatment: "mask" },
            { name: "nickname", type: "string", pii: false },
            {
              name: "lvl",
              type: "string",
              context: "membership level",
              examples: ["gold", " silver ", ""],
            },
            { name: "bad", type: "string", treatment: "shred", pii: "maybe" },
          ],
        },
      ],
    });
    expect(r.status).toBe("ok");
    const member =
      useSynthStudioStore.getState().projects[projectId].model.entities[0];
    const field = (name: string) => member.fields.find((f) => f.name === name)!;
    expect(field("card_number").treatment).toBe("mask");
    expect(field("nickname").pii).toBe("none");
    expect(field("lvl")).toMatchObject({
      context: "membership level",
      examples: ["gold", "silver"],
    });
    expect(field("bad").treatment).toBeUndefined();
    expect(field("bad").pii).toBeUndefined();

    const [d] = await dispatch("describe");
    const model = d.model as {
      privacy: { decisions_pending: string[] };
      entities: { column_context: unknown[] }[];
    };
    expect(model.privacy.decisions_pending).toEqual(["member.ssn (ssn)"]);
    expect(model.entities[0].column_context).toEqual([
      {
        field: "lvl",
        context: "membership level",
        examples: ["gold", "silver"],
      },
    ]);

    const [g] = await dispatch("generate", {
      scenario_id: "smoke",
      seed: 1,
      total_rows: 37,
      write: false,
    });
    expect(g).toMatchObject({ status: "ok", rows_total: 37 });
    const run = useSynthStudioStore.getState().projects[projectId].runs[0];
    expect(
      run.preview.member.every((row) =>
        /^\*{12}\d{4}$|^\*{11}\d{4}$/.test(String(row.card_number)),
      ),
    ).toBe(true);
    expect(
      run.preview.member.every((row) =>
        ["gold", "silver"].includes(String(row.lvl)),
      ),
    ).toBe(true);
  });
});

describe("document projects", () => {
  const BRD = [
    "# Loans BRD",
    "",
    "BR-1: The system shall capture the following details for each customer: full name, email address and date of birth.",
    "BR-2: Each customer can have many loans.",
    "BR-3: The loan amount must be between 500 and 50,000.",
    "BR-4: Loan status can be Open, Closed or Defaulted.",
    "BR-5: A defaulted loan is handed to the collections team within 30 days.",
    "Contact for questions: jane.doe@gmail.com",
  ].join("\n");
  let projectId: string;

  beforeEach(() => {
    const store = useSynthStudioStore.getState();
    store.reset();
    clearDocumentCache();
    projectId = store.createProject({
      name: "loans",
      source: { kind: "document", name: "loans-brd.md" },
    }).id;
    store.setConversationId(projectId, CONVERSATION);
  });

  it("builds the model from a document before any runtime exists, then hands the agent the scrubbed text", async () => {
    const outcome = await ingestDocument(
      projectId,
      { name: "loans-brd.md", bytes: new TextEncoder().encode(BRD) },
      { addedBy: "user" },
    );
    expect(outcome.ok).toBe(true);
    const project = useSynthStudioStore.getState().projects[projectId];
    expect(project.model.entities.map((e) => e.id).sort()).toEqual([
      "customer",
      "loan",
    ]);
    expect(project.status).toBe("modeling");
    expect(project.documents[0]).toMatchObject({
      workspacePath: null,
      personalValuesRemoved: 1,
    });

    const ws = fakeWorkspace();
    const [described] = await dispatch("describe", {}, ws.run);
    const docDir = `synth-input/${projectId}`;
    expect(ws.written).toContain(`'${docDir}/loans_brd.md'`);
    expect(described.documents).toEqual([
      expect.objectContaining({
        id: "loans_brd",
        path: `${docDir}/loans_brd.md`,
        text_available: true,
      }),
    ]);
    // BR-5 talks about loans but nothing in the model expresses it yet.
    const requirements = described.requirements as {
      uncovered: { id: string }[];
      covered: number;
      data: number;
    };
    expect(requirements.uncovered.map((r) => r.id)).toEqual(["BR-5"]);

    const [chunk] = await dispatch("describe", { document_id: "loans_brd" });
    const text = (chunk.document_text as { text: string }).text;
    expect(text).toContain("BR-3");
    expect(text).not.toContain("jane.doe@gmail.com");
  });

  it("counts a requirement covered once the agent cites it", async () => {
    await ingestDocument(
      projectId,
      { name: "loans-brd.md", bytes: new TextEncoder().encode(BRD) },
      { addedBy: "user" },
    );
    await dispatch("record_rules", {
      rules: [
        {
          entity: "loan",
          description:
            "Defaulted loans go to collections within 30 days (not generated).",
          evidence: ["loans-brd.md BR-5"],
          spec: { kind: "range", field: "amount", min: 500, max: 50000 },
        },
      ],
    });
    const [described] = await dispatch("describe");
    const requirements = described.requirements as {
      uncovered: unknown[];
      covered: number;
      data: number;
    };
    expect(requirements.uncovered).toEqual([]);
    expect(requirements.covered).toBe(requirements.data);
  });

  it("reports a requirement as a gap again once its field left the model", async () => {
    await ingestDocument(
      projectId,
      {
        name: "loans-brd.md",
        bytes: new TextEncoder().encode(
          `${BRD}\nBR-6: The purpose of a loan is mandatory.`,
        ),
      },
      { addedBy: "user" },
    );
    const uncovered = async () => {
      const [described] = await dispatch("describe");
      const { uncovered: gaps } = described.requirements as {
        uncovered: { id: string }[];
      };
      return gaps.map((r) => r.id);
    };
    expect(await uncovered()).toEqual(["BR-5"]);

    const { entities } =
      useSynthStudioStore.getState().projects[projectId].model;
    const loan = entities.find((e) => e.id === "loan")!;
    const kept = loan.fields.filter((f) => !f.name.includes("purpose"));
    expect(kept.length).toBeLessThan(loan.fields.length);
    useSynthStudioStore.getState().upsertEntities(
      projectId,
      entities.map((e) =>
        // The agent's own version of the table, key renamed, nothing cited.
        e.id === "loan"
          ? {
              ...e,
              evidence: [],
              fields: kept.map((f) =>
                f.name === "id" ? { ...f, name: "loan_id" } : f,
              ),
            }
          : e,
      ),
      { replace: true },
    );

    expect(await uncovered()).toEqual(["BR-5", "BR-6"]);
  });

  it("import_schema reads requirement documents from the workspace and keeps originals it cannot read", async () => {
    const ws = fakeWorkspace();
    const files: Record<string, string> = {
      "docs/Loans BRD.md": BRD,
      "docs/scan.pdf": "%PDF-1.4\n%%EOF",
    };
    const run: RunInWorkspace = async (command) => {
      const read = command.match(
        /^test -f '([^']+)' && head -c \d+ '[^']+' \| base64/,
      );
      if (read && files[read[1]] !== undefined) {
        return {
          exit_code: 0,
          stdout: Buffer.from(files[read[1]], "utf8").toString("base64"),
        };
      }
      return ws.run(command);
    };
    const [receiptBody] = await dispatch(
      "import_schema",
      { paths: ["docs/Loans BRD.md", "docs/scan.pdf"] },
      run,
    );
    expect(receiptBody.status).toBe("ok");
    const imported = receiptBody.imported as Record<string, unknown>[];
    expect(imported[0]).toMatchObject({
      document_id: "loans_brd",
      entities: ["customer", "loan"],
    });
    expect(imported[1]).toMatchObject({ document_id: "scan", entities: [] });
    const project = useSynthStudioStore.getState().projects[projectId];
    const scan = project.documents.find((d) => d.id === "scan")!;
    expect(scan).toMatchObject({ unreadable: true, addedBy: "agent" });
    expect(scan.originalPath).toBe(
      `synth-input/${projectId}/scan.original.pdf`,
    );
    expect(ws.written).toContain(
      `'synth-input/${projectId}/scan.original.pdf'`,
    );
  });

  it("refuses files it cannot read at all", async () => {
    const outcome = await ingestDocument(
      projectId,
      { name: "broken.docx", bytes: new TextEncoder().encode("not a zip") },
      { addedBy: "user" },
    );
    expect(outcome).toMatchObject({ ok: false });
    expect(
      useSynthStudioStore.getState().projects[projectId].documents,
    ).toEqual([]);
  });
});

describe("historic actions re-sent by the socket (BF-273)", () => {
  const NOW = Date.parse("2026-12-18T12:00:00Z");
  const OLD = "2026-11-15T09:00:00Z";
  const FRESH = "2026-12-18T11:59:50Z";

  it("answers a fresh action with no project once, and an old one never", async () => {
    useSynthStudioStore.getState().reset();
    const postResult = vi.fn();
    const ctx = { postResult, conversationId: "conv-orphan", now: () => NOW };

    await handleSynthControlAction(action("describe"), {
      ...ctx,
      actionId: "fresh-1",
      actionAt: FRESH,
    });
    await handleSynthControlAction(action("describe"), {
      ...ctx,
      actionId: "fresh-1",
      actionAt: FRESH,
    });
    await handleSynthControlAction(action("describe"), {
      ...ctx,
      actionId: "old-1",
      actionAt: OLD,
    });

    expect(postResult).toHaveBeenCalledTimes(1);
    expect(parseReceipt(postResult.mock.calls[0][0] as string).reason).toBe(
      "no_project",
    );
  });

  it("does not dispatch an old action against the project active in this browser", async () => {
    const activeId = seedProject();
    const postResult = vi.fn();

    await handleSynthControlAction(action("describe"), {
      postResult,
      conversationId: "conv-month-old",
      actionId: "old-2",
      actionAt: OLD,
      now: () => NOW,
    });

    expect(postResult).not.toHaveBeenCalled();
    expect(
      useSynthStudioStore.getState().projects[activeId].handledActionIds ?? [],
    ).not.toContain("old-2");
  });
});

describe("mount-time replay of an old conversation (BF-279)", () => {
  const NOW = Date.parse("2026-12-19T14:00:00Z");
  const MONTH_OLD = "2026-11-20T09:00:00Z";
  const ONE_MINUTE_OLD = "2026-12-19T13:59:00Z";

  const call = (id: string, command: string, timestamp: string) =>
    ({
      id,
      kind: "ActionEvent",
      source: "agent",
      timestamp,
      tool_name: "synth_control",
      tool_call_id: id,
      action: { kind: "ClientAction_synth_control", command, payload: {} },
    }) as never;
  const receipt = (id: string, timestamp: string) =>
    ({
      id,
      kind: "MessageEvent",
      source: "user",
      timestamp,
      llm_message: {
        role: "user",
        content: [{ type: "text", text: `${SYNTH_RESULT_PREFIX}{}` }],
      },
    }) as never;
  const agentMessage = (id: string, timestamp: string) =>
    ({
      id,
      kind: "MessageEvent",
      source: "agent",
      timestamp,
      llm_message: { role: "assistant", content: [] },
    }) as never;

  it("posts nothing for answered calls even when the handled list is empty", async () => {
    const projectId = seedProject();
    const postResult = vi.fn();

    const replayed = await replayMissedSynthCommands(
      [
        call("o1", "describe", MONTH_OLD),
        receipt("r1", MONTH_OLD),
        call("o2", "generate", MONTH_OLD),
        receipt("r2", MONTH_OLD),
        call("o3", "describe", ONE_MINUTE_OLD),
        agentMessage("a1", ONE_MINUTE_OLD),
      ],
      { postResult, conversationId: CONVERSATION, now: () => NOW },
    );

    expect(replayed).toEqual([]);
    expect(postResult).not.toHaveBeenCalled();
    expect(
      useSynthStudioStore.getState().projects[projectId].handledActionIds,
    ).toEqual(expect.arrayContaining(["o1", "o2", "o3"]));
  });

  it("never answers a month-old trailing call that has no receipt", async () => {
    seedProject();
    const postResult = vi.fn();

    await replayMissedSynthCommands(
      [call("o4", "describe", MONTH_OLD), call("o5", "generate", MONTH_OLD)],
      { postResult, conversationId: CONVERSATION, now: () => NOW },
    );
    await handleSynthControlAction(action("describe"), {
      postResult,
      conversationId: CONVERSATION,
      actionId: "o6",
      actionAt: MONTH_OLD,
      now: () => NOW,
    });

    expect(postResult).not.toHaveBeenCalled();
  });

  // @spec BF-399 — a call made before the socket opened is not "answered"
  // just because the agent wrote something after it (client tools are
  // fire-and-forget, so it always does).
  it("replays a recent call the agent moved on from when no receipt names it", async () => {
    seedProject();
    const postResult = vi.fn();
    const idReceipt = (id: string, actionId: string) =>
      ({
        ...(receipt(id, ONE_MINUTE_OLD) as object),
        llm_message: {
          role: "user",
          content: [
            {
              type: "text",
              text: `${SYNTH_RESULT_PREFIX}${JSON.stringify({ status: "ok", action_id: actionId })}`,
            },
          ],
        },
      }) as never;

    const replayed = await replayMissedSynthCommands(
      [
        call("m1", "describe", ONE_MINUTE_OLD),
        idReceipt("r3", "m1"),
        call("m2", "describe", ONE_MINUTE_OLD),
        agentMessage("a2", ONE_MINUTE_OLD),
      ],
      { postResult, conversationId: CONVERSATION, now: () => NOW },
    );

    expect(replayed).toEqual(["m2"]);
    expect(parseReceipt(postResult.mock.calls[0][0] as string).action_id).toBe(
      "m2",
    );
  });

  it("still replays a call missed a minute ago", async () => {
    seedProject();
    const postResult = vi.fn();

    const replayed = await replayMissedSynthCommands(
      [call("f1", "describe", ONE_MINUTE_OLD)],
      { postResult, conversationId: CONVERSATION, now: () => NOW },
    );

    expect(replayed).toEqual(["f1"]);
    expect(parseReceipt(postResult.mock.calls[0][0] as string).status).toBe(
      "ok",
    );
  });
});

describe("synth_control with the browser's storage full", () => {
  it("still answers record_model when saving to localStorage fails", async () => {
    // Arrange
    seedProject();
    const setItem = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });

    // Act
    let receipts: Record<string, unknown>[] = [];
    try {
      receipts = await dispatch("record_model", { entities: [USERS_ENTITY] });
    } finally {
      setItem.mockRestore();
    }

    // Assert
    expect(receipts[0]?.status).toBe("ok");
  });
});
