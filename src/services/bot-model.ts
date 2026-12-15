import AgentServerConversationService, {
  type ConversationModelChoice,
} from "#/api/conversation-service/agent-server-conversation-service.api";
import { AUTO_MODEL } from "#/lib/bots/model";
import { buildCandidates } from "#/lib/model-routing/catalog";
import { isAvailable } from "#/lib/model-routing/health";
import { selectCandidate } from "#/lib/model-routing/policy";
import {
  getConversationProfile,
  setConversationRoutingMode,
} from "#/lib/model-routing/runtime";
import { ROUTING_TIERS, type RoutingTier } from "#/lib/model-routing/types";
import { recordModelSwitchMessage } from "#/hooks/chat/record-model-switch-message";
import { pauseConversation } from "#/hooks/mutation/conversation-mutation-utils";
import { patchStoredConversationMetadata } from "#/api/conversation-metadata-store";
import { useModelRoutingStore } from "#/stores/model-routing-store";

/**
 * Which model a bot and its teammates run on.
 *
 * Two settings per bot, as in Devin: the bot's own chat and the default for
 * the sessions it starts. Either can be Auto, which uses the app's router for
 * that chat whatever the user's global preference is.
 *
 * @spec NB-014 — Models
 */

/** What the bot may ask for in `delegate {model}`, without knowing names. */
export const MODEL_STRENGTHS: Record<string, RoutingTier> = {
  fast: "light",
  balanced: "standard",
  strongest: "frontier",
};

function usableCandidates() {
  const { profiles, prefs, health } = useModelRoutingStore.getState();
  const now = Date.now();
  return buildCandidates(profiles).filter(
    (candidate) =>
      !prefs.excludedProfiles.includes(candidate.profileName) &&
      isAvailable(health[candidate.profileName], now),
  );
}

export function modelChoice(setting: string): ConversationModelChoice {
  return setting === AUTO_MODEL
    ? { mode: "auto" }
    : { mode: "manual", profile: setting };
}

/** The saved profile that best fits a strength, or null when none does. */
export function profileForStrength(strength: string): string | null {
  const tier = MODEL_STRENGTHS[strength];
  if (!tier) return null;
  const { prefs, health } = useModelRoutingStore.getState();
  return (
    selectCandidate(tier, usableCandidates(), prefs.policy, health, Date.now())
      ?.profileName ?? null
  );
}

/**
 * The model a teammate starts on: the strength or profile the bot named for
 * this job, else the bot's team setting.
 */
export function teammateModel(requested: string, teamSetting: string): string {
  if (!requested) return teamSetting;
  const { profiles } = useModelRoutingStore.getState();
  if (profiles.some((profile) => profile.name === requested)) return requested;
  return profileForStrength(requested) ?? teamSetting;
}

/** The next model to try when the current one does not answer. */
export function alternativeProfile(current: string | null): string | null {
  const pool = usableCandidates().filter((c) => c.profileName !== current);
  const model = useModelRoutingStore
    .getState()
    .profiles.find((profile) => profile.name === current)?.model;
  const provider = model?.split("/")[0];
  // An account problem takes out every model of a provider at once, so
  // another provider comes first when there is one, then the nearest tier.
  const tier =
    buildCandidates(current && model ? [{ name: current, model } as never] : [])
      .map((c) => c.tier)
      .at(0) ?? "standard";
  const rank = (t: RoutingTier) => ROUTING_TIERS.indexOf(t);
  return (
    [...pool].sort(
      (a, b) =>
        Number(a.model.split("/")[0] === provider) -
          Number(b.model.split("/")[0] === provider) ||
        Math.abs(rank(a.tier) - rank(tier)) -
          Math.abs(rank(b.tier) - rank(tier)) ||
        (a.costPerMTok ?? Number.MAX_SAFE_INTEGER) -
          (b.costPerMTok ?? Number.MAX_SAFE_INTEGER),
    )[0]?.profileName ?? null
  );
}

/** Moves a running chat onto a bot's model setting. */
export async function applyBotModel(
  conversationId: string,
  setting: string,
): Promise<void> {
  setConversationRoutingMode(
    conversationId,
    setting === AUTO_MODEL ? "auto" : "manual",
  );
  if (
    setting === AUTO_MODEL ||
    getConversationProfile(conversationId) === setting
  )
    return;
  await AgentServerConversationService.switchProfile(conversationId, setting);
  useModelRoutingStore.getState().setCurrentProfile(conversationId, setting);
  patchStoredConversationMetadata(conversationId, { active_profile: setting });
  recordModelSwitchMessage(conversationId, setting);
}

/**
 * Stops a turn that is getting no answer and runs it again, on another model
 * when one is given. The waiting message is still in the conversation, so
 * nothing has to be typed again.
 */
export async function retryTurn(
  conversationId: string,
  profileName: string | null,
): Promise<void> {
  await pauseConversation(conversationId).catch(() => undefined);
  if (profileName) {
    const store = useModelRoutingStore.getState();
    const silent = getConversationProfile(conversationId);
    if (silent) store.markFailure(silent, "timeout", null);
    await AgentServerConversationService.switchProfile(
      conversationId,
      profileName,
    );
    store.setCurrentProfile(conversationId, profileName);
    patchStoredConversationMetadata(conversationId, {
      active_profile: profileName,
    });
    recordModelSwitchMessage(conversationId, profileName);
  }
  await AgentServerConversationService.resumeConversation(conversationId);
}
