import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_LOG_ENTRIES,
  planProgress,
  useModernizationStudioStore,
} from "#/stores/modernization-studio-store";

describe("modernization studio store", () => {
  beforeEach(() => {
    useModernizationStudioStore.getState().reset();
  });

  it("creates a project as the active one and round-trips its conversation id", () => {
    const store = useModernizationStudioStore.getState();
    const project = store.createProject({
      name: "shop",
      source: { kind: "folder", name: "/work/shop" },
    });
    expect(useModernizationStudioStore.getState().activeProjectId).toBe(
      project.id,
    );
    store.setConversationId(project.id, "c1");
    expect(
      useModernizationStudioStore.getState().projects[project.id]
        .conversationId,
    ).toBe("c1");
    store.removeProject(project.id);
    expect(useModernizationStudioStore.getState().activeProjectId).toBeNull();
  });

  it("gives each repository project its own workspace key", () => {
    // @spec BF-409 — a second project on the same repository starts clean
    const store = useModernizationStudioStore.getState();
    const source = { kind: "repository" as const, name: "acme/app" };
    const first = store.createProject({ name: "app", source });
    const second = store.createProject({ name: "app", source });

    expect(first.source.workspaceKey).toBe(first.id);
    expect(second.source.workspaceKey).toBe(second.id);
    expect(source).not.toHaveProperty("workspaceKey");
  });

  it("counts real steps, weights the ratio and ignores skipped steps", () => {
    expect(
      planProgress([
        { id: "a", phase: "specify", title: "a", status: "done", weight: 1 },
        { id: "b", phase: "migrate", title: "b", status: "pending", weight: 3 },
        { id: "c", phase: "verify", title: "c", status: "skipped" },
      ]),
    ).toEqual({ done: 1, total: 2, ratio: 0.25 });
    expect(planProgress([])).toEqual({ done: 0, total: 0, ratio: 0 });
  });

  it("re-asking a question replaces it, and the log stays bounded", () => {
    const store = useModernizationStudioStore.getState();
    const { id } = store.createProject({
      name: "shop",
      source: { kind: "folder", name: "/work/shop" },
    });
    const base = {
      id: "q1",
      title: "Target?",
      kind: "single" as const,
      allowOther: true,
      status: "open" as const,
      selected: [],
      at: "2026-10-20T00:00:00Z",
    };
    store.askQuestion(id, { ...base, options: [{ id: "a", label: "A" }] });
    store.askQuestion(id, { ...base, options: [{ id: "b", label: "B" }] });
    const project = () => useModernizationStudioStore.getState().projects[id];
    expect(project().questions).toHaveLength(1);
    expect(project().questions[0].options[0].id).toBe("b");

    for (let i = 0; i < MAX_LOG_ENTRIES + 25; i++) {
      store.appendLog(id, {
        id: `l${i}`,
        level: "info",
        text: `${i}`,
        at: "t",
      });
    }
    expect(project().log).toHaveLength(MAX_LOG_ENTRIES);
    expect(project().log[0].text).toBe("25");
  });

  // Break/fix 2026-12-22: the same card answered in two tabs sent the agent
  // two contradicting answers.
  it("answers a card once, also when another tab already answered it", () => {
    const store = useModernizationStudioStore.getState();
    const project = store.createProject({
      name: "shop",
      source: { kind: "folder", name: "/work/shop" },
    });
    const question = {
      id: "target",
      title: "Target?",
      kind: "single" as const,
      options: [
        { id: "ts", label: "TypeScript" },
        { id: "js", label: "Modern JS" },
      ],
      allowOther: false,
      status: "open" as const,
      selected: [],
      at: new Date().toISOString(),
    };
    store.askQuestion(project.id, question);
    // Another tab answers: only localStorage has its answer.
    const key = "openhands-modernization-studio";
    const saved = JSON.parse(localStorage.getItem(key)!);
    saved.state.projects[project.id].questions[0] = {
      ...question,
      status: "answered",
      selected: ["ts"],
    };
    localStorage.setItem(key, JSON.stringify(saved));

    expect(store.answerQuestion(project.id, "target", ["js"])).toBeNull();
    const shown =
      useModernizationStudioStore.getState().projects[project.id].questions[0];
    expect(shown).toMatchObject({ status: "answered", selected: ["ts"] });
    // And this tab's own second click is refused too.
    expect(store.answerQuestion(project.id, "target", ["js"])).toBeNull();

    store.requestApproval(project.id, {
      id: "go",
      what: "Start",
      status: "pending",
      at: new Date().toISOString(),
    });
    expect(store.resolveApproval(project.id, "go", "approved")).not.toBeNull();
    expect(store.resolveApproval(project.id, "go", "changes")).toBeNull();

    // The agent may ask the same question again: that one can be answered.
    store.askQuestion(project.id, { ...question, title: "Target, again?" });
    expect(store.answerQuestion(project.id, "target", ["js"])).not.toBeNull();
    // A saved copy that cannot be read does not block an answer.
    store.askQuestion(project.id, { ...question, id: "db" });
    localStorage.setItem(key, "{not json");
    expect(store.answerQuestion(project.id, "db", ["ts"])).not.toBeNull();
  });

  it("reloads when another tab saves the studio", async () => {
    const store = useModernizationStudioStore.getState();
    const project = store.createProject({
      name: "shop",
      source: { kind: "folder", name: "/work/shop" },
    });
    const key = "openhands-modernization-studio";
    const saved = JSON.parse(localStorage.getItem(key)!);
    saved.state.projects[project.id].name = "renamed in another tab";
    const newValue = JSON.stringify(saved);
    localStorage.setItem(key, newValue);

    window.dispatchEvent(new StorageEvent("storage", { key, newValue }));

    await vi.waitFor(() =>
      expect(
        useModernizationStudioStore.getState().projects[project.id].name,
      ).toBe("renamed in another tab"),
    );
  });
});
