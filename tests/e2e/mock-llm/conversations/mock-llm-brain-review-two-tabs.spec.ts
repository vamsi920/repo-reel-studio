/**
 * Mock-LLM E2E: Neo Brain's review queue with a chat open in another tab.
 *
 * Seen live 2026-12-31: a correction approved on Usage > Brain came back to
 * "Waiting for your review" (and to BRAIN.md's waiting count) as soon as the
 * chat tab, which still held its older copy of the brain store, wrote
 * anything. Approving must stick however many tabs keep working.
 */

import { test, expect, type Page } from "@playwright/test";
import {
  activateTrajectory,
  deleteConversation,
  dismissAnalyticsModal,
  ensureMockLLMProfile,
  getConversationIdFromURL,
  registerTrajectory,
  resetMockLLM,
  routeSessionApiKey,
  seedLocalStorage,
  setChatInput,
  waitForNonUserMessageText,
  waitForPath,
  waitForTestId,
} from "../utils/mock-llm-helpers";
import { APP_HOME_PATH } from "../../support/app-paths";

const REPLY = "BRAIN_TABS_OK_7731";
const CORRECTION = "No, the helpers folder is lib in this project.";
const BRAIN_KEY = "neodevex-neo-brain";

/** Workspaces with review items in this browser's saved brain store. */
async function pendingByWorkspace(page: Page) {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    const pending = raw ? JSON.parse(raw).state?.pending : {};
    return Object.fromEntries(
      Object.entries(pending ?? {}).map(([ws, items]) => [
        ws,
        (items as { candidate: { statement: string } }[]).map(
          (item) => item.candidate.statement,
        ),
      ]),
    ) as Record<string, string[]>;
  }, BRAIN_KEY);
}

async function openBrainPanel(usage: Page, workspaceId: string) {
  await usage.goto("/usage", { waitUntil: "domcontentloaded" });
  await dismissAnalyticsModal(usage);
  await usage
    .getByTestId("usage-workspace-select")
    .selectOption(workspaceId, { timeout: 30_000 });
  await usage.getByRole("tab", { name: "Brain" }).click();
  await waitForTestId(usage, "neo-brain-panel");
}

test("an approved correction stays approved while a chat keeps working in another tab", async ({
  page,
  request,
}) => {
  test.setTimeout(6 * 60_000);
  let conversationId: string | null = null;
  try {
    await seedLocalStorage(page);
    await ensureMockLLMProfile(page);
    await resetMockLLM(request);
    await registerTrajectory(
      request,
      "brain-two-tabs",
      Array.from({ length: 8 }, () => ({ text: REPLY })),
    );
    await activateTrajectory(request, "brain-two-tabs");

    await routeSessionApiKey(page);
    await page.goto(APP_HOME_PATH, { waitUntil: "domcontentloaded" });
    await dismissAnalyticsModal(page);
    await waitForTestId(page, "home-chat-launcher");
    await setChatInput(page, `${CORRECTION} Reply OK.`);
    await page.getByTestId("submit-button").click();
    await waitForPath(page, /\/conversations\/.+/, 30_000);
    conversationId = getConversationIdFromURL(page);
    await waitForNonUserMessageText(page, REPLY, 90_000);

    let workspaceId = "";
    await expect
      .poll(
        async () => {
          const found = Object.entries(await pendingByWorkspace(page)).find(
            ([, items]) =>
              items.includes("The helpers folder is lib in this project."),
          );
          workspaceId = found?.[0] ?? "";
          return workspaceId;
        },
        { timeout: 30_000 },
      )
      .not.toBe("");

    const usage = await page.context().newPage();
    await seedLocalStorage(usage);
    await routeSessionApiKey(usage);
    await openBrainPanel(usage, workspaceId);
    await expect(usage.getByTestId("neo-brain-pending-item")).toHaveCount(1);
    await usage.getByTestId("neo-brain-approve").click();
    await expect(usage.getByTestId("neo-brain-pending-item")).toHaveCount(0);

    // The chat tab keeps working and saves its own brain bookkeeping.
    await setChatInput(page, "Thanks. Reply OK again.");
    await page.getByTestId("submit-button").click();
    await expect
      .poll(
        async () =>
          page.evaluate(
            (id) =>
              JSON.parse(localStorage.getItem("neodevex-neo-brain") ?? "{}")
                .state?.learnedThrough?.[id] ?? "",
            conversationId ?? "",
          ),
        { timeout: 60_000 },
      )
      .not.toBe("");
    await waitForNonUserMessageText(page, REPLY, 90_000);
    await page.waitForTimeout(3_000);

    expect((await pendingByWorkspace(page))[workspaceId] ?? []).toEqual([]);
    await openBrainPanel(usage, workspaceId);
    await expect(usage.getByTestId("neo-brain-pending-item")).toHaveCount(0);
    await expect(usage.getByTestId("neo-brain-layer-fact")).toContainText(
      "The helpers folder is lib in this project.",
    );
    await usage.close();
  } finally {
    if (conversationId) {
      await deleteConversation(request, conversationId).catch(() => {});
    }
  }
});
