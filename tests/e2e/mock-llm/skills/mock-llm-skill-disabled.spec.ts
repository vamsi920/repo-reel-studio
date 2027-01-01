/**
 * Mock-LLM E2E: a skill switched off on the Skills page stays off.
 *
 * The Skills page lists the user's own skills (`~/.openhands/skills/`) and
 * the workspace's project skills next to the bundled catalog, each with an
 * on/off toggle, and promises that a disabled skill is not loaded into the
 * agent's context. Before the fix only the bundled catalog honoured the
 * toggle: the agent-server loads user/project skills itself, so a user skill
 * switched off still triggered in every new chat.
 *
 * The user's real flow is exercised end to end: switch the skill off on the
 * page, reload (the choice must survive), restart the agent-server with
 * kill -9 (a release does this), start a new chat with the skill's trigger
 * word (must NOT activate), switch it back on, new chat (must activate).
 */

import { execSync } from "child_process";
import {
  test,
  expect,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import {
  BACKEND_URL,
  SESSION_API_KEY,
  seedLocalStorage,
  routeSessionApiKey,
  dismissAnalyticsModal,
  waitForNonUserMessageText,
  deleteConversation,
  registerTrajectory,
  activateTrajectory,
  resetMockLLM,
  ensureMockLLMProfile,
  setChatInput,
  waitForPath,
  getConversationIdFromURL,
} from "../utils/mock-llm-helpers";
import { writeUserSkill, removeUserSkill } from "../utils/skill-test-helpers";

const SKILL_NAME = "e2e-break-fix-toggle-skill";
const SKILL_TRIGGER = "quuxbreakfixtoggle";
const REPLY_TOKEN = "SKILL_TOGGLE_E2E_OK";
const AGENT_SERVER_PORT = process.env.BOT_AGENT_SERVER_PORT ?? "";

async function activatedSkills(
  request: APIRequestContext,
  conversationId: string,
): Promise<string[] | null> {
  const resp = await request.get(
    `${BACKEND_URL}/api/conversations/${encodeURIComponent(conversationId)}/events/search`,
    {
      headers: { "X-Session-API-Key": SESSION_API_KEY },
      params: { limit: "100" },
    },
  );
  if (!resp.ok()) return null;
  const body = (await resp.json()) as { items?: Record<string, unknown>[] };
  const names: string[] = [];
  for (const e of body.items ?? []) {
    const skills =
      (e.activated_skills as string[] | undefined) ??
      (e.activated_microagents as string[] | undefined);
    if (skills) names.push(...skills);
  }
  return names;
}

async function openSkillCardToggle(page: Page) {
  await page.goto("/skills", { waitUntil: "domcontentloaded" });
  await dismissAnalyticsModal(page);
  const toggle = page.getByTestId(`skill-toggle-${SKILL_NAME}`);
  await expect(toggle).toBeVisible({ timeout: 30_000 });
  return toggle;
}

async function chatWithTrigger(
  page: Page,
  request: APIRequestContext,
  trajectory: string,
): Promise<string> {
  await registerTrajectory(request, trajectory, [
    { text: "" },
    { text: `Done. ${REPLY_TOKEN}` },
  ]);
  await activateTrajectory(request, trajectory);
  await expect(async () => {
    await page
      .getByTestId("sidebar-conversations-link")
      .click({ timeout: 5_000 });
    await expect(page).toHaveURL(/\/conversations\/?$/, { timeout: 5_000 });
  }).toPass({ timeout: 30_000 });
  await setChatInput(page, `Please help with ${SKILL_TRIGGER} today`);
  await page.getByTestId("submit-button").click();
  await waitForPath(page, /\/conversations\/.+/, 30_000);
  const id = getConversationIdFromURL(page);
  await waitForNonUserMessageText(page, REPLY_TOKEN, 60_000);
  return id;
}

test.describe.configure({ mode: "serial" });

test.describe("skills page toggle", () => {
  const conversationIds: string[] = [];

  test.beforeEach(async ({ page }) => {
    await seedLocalStorage(page);
    await routeSessionApiKey(page);
  });

  test.afterAll(async ({ request }) => {
    removeUserSkill(SKILL_NAME);
    for (const id of conversationIds) {
      await deleteConversation(request, id).catch(() => {});
    }
    await resetMockLLM(request).catch(() => {});
  });

  test("a user skill switched off does not load in new chats, and loads again once switched on", async ({
    page,
    request,
  }) => {
    test.setTimeout(420_000);
    await ensureMockLLMProfile(page);
    writeUserSkill(SKILL_NAME, SKILL_TRIGGER);
    // Start from "every skill on" even if an earlier run left it off.
    await request.patch(`${BACKEND_URL}/api/settings`, {
      headers: { "X-Session-API-Key": SESSION_API_KEY },
      data: {
        misc_settings_diff: { app_preferences: { disabled_skills: [] } },
      },
    });

    await test.step("switch the skill off on the Skills page", async () => {
      const toggle = await openSkillCardToggle(page);
      await expect(toggle).toHaveAttribute("aria-checked", "true");
      // A click in the first instants after the card paints can land before
      // the page has settled (seen only at machine speed), so let it settle.
      await page.waitForLoadState("networkidle");
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-checked", "false");
    });

    await test.step("the choice survives a reload", async () => {
      // Give the PATCH a moment to land before reloading.
      await expect
        .poll(
          async () => {
            const resp = await request.get(`${BACKEND_URL}/api/settings`, {
              headers: { "X-Session-API-Key": SESSION_API_KEY },
            });
            const text = await resp.text();
            return text.includes(SKILL_NAME);
          },
          { timeout: 15_000 },
        )
        .toBe(true);
      const toggle = await openSkillCardToggle(page);
      await expect(toggle).toHaveAttribute("aria-checked", "false");
    });

    await test.step("the agent-server restarts (kill -9, like a release)", async () => {
      test.skip(!AGENT_SERVER_PORT, "BOT_AGENT_SERVER_PORT is not set");
      const pid = execSync(`lsof -tiTCP:${AGENT_SERVER_PORT} -sTCP:LISTEN`)
        .toString()
        .trim()
        .split("\n")[0];
      execSync(`kill -9 ${pid}`);
      await page.waitForTimeout(5_000);
      await expect
        .poll(
          async () =>
            (
              await request
                .get(`${BACKEND_URL}/server_info`, {
                  headers: { "X-Session-API-Key": SESSION_API_KEY },
                })
                .catch(() => null)
            )?.status() ?? 0,
          { timeout: 180_000, intervals: [2_000] },
        )
        .toBe(200);
    });

    await test.step("a new chat with the trigger word does not load it", async () => {
      const id = await chatWithTrigger(page, request, "skill-off");
      conversationIds.push(id);
      await expect
        .poll(() => activatedSkills(request, id), { timeout: 15_000 })
        .not.toBeNull();
      expect(await activatedSkills(request, id)).not.toContain(SKILL_NAME);
    });

    await test.step("switched on again, the next chat loads it", async () => {
      const toggle = await openSkillCardToggle(page);
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-checked", "true");
      await expect
        .poll(
          async () => {
            const resp = await request.get(`${BACKEND_URL}/api/settings`, {
              headers: { "X-Session-API-Key": SESSION_API_KEY },
            });
            return (await resp.text()).includes(SKILL_NAME);
          },
          { timeout: 15_000 },
        )
        .toBe(false);
      const id = await chatWithTrigger(page, request, "skill-on");
      conversationIds.push(id);
      await expect
        .poll(async () => (await activatedSkills(request, id)) ?? [], {
          timeout: 25_000,
        })
        .toContain(SKILL_NAME);
    });
  });
});
