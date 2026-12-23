import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { Capability } from "#/lib/environment/types/capability";
import type { ProbeResult } from "#/lib/environment/types/probe";
import type { ReadinessReport } from "#/lib/environment/types/requirements";
import type {
  DiscoveryConfidence,
  DiscoverySection,
} from "#/constants/onboarding-control";
import { registerCloudSyncedStore } from "#/lib/data-platform/cloud-state-sync";
import { safeLocalStorage } from "#/utils/safe-local-storage";

/**
 * The setup studio's right-hand workbench.
 *
 * Everything the agent produces during onboarding lands here as a card, in the
 * order it happened, and the conversation on the left never navigates away.
 * That ordering is the product: the original implementation teleported the
 * user to a form grid the moment the agent wanted to show providers, which
 * ended the conversation mid-sentence.
 *
 * Like `onboarding-copilot-store.ts`, this store is structurally incapable of
 * holding a credential: a `form` card carries field NAMES, and the values live
 * only in the form component's own state until they are posted to the Edge
 * Function. `__tests__/stores/onboarding-studio-store.test.ts` asserts it.
 */

export interface DiscoveryFact {
  /** Stable id so the agent can correct a fact instead of duplicating it. */
  key: string;
  section: DiscoverySection;
  text: string;
  confidence: DiscoveryConfidence;
  at: string;
}

export interface SetupStep {
  id: string;
  /** Free text from the agent -- this is a plan it authored, not a fixed list. */
  title: string;
  capability?: Capability;
  status: "pending" | "active" | "done" | "skipped";
  note?: string;
}

/**
 * A connection checked from the agent's own machine (a provider on the
 * company's private network, which the Edge Function cannot reach). The
 * `connections` row stays as the Edge Function left it; this record is what
 * says the agent's network reached it. Never holds a credential.
 */
export interface RuntimeCheckRecord {
  providerId: string;
  capability: Capability;
  instanceKey: string;
  ok: boolean;
  /** "https" or, when only plain HTTP answered, "http" (reported as a warning). */
  scheme: "https" | "http" | null;
  failure?: string;
  /** Environment variable names the connection was synced to. */
  envNames: string[];
  at: string;
}

export type WorkbenchCard =
  | { id: string; kind: "discovery" }
  | { id: string; kind: "plan" }
  | {
      id: string;
      kind: "picker";
      capability: Capability;
      providerIds: string[];
    }
  | {
      id: string;
      kind: "form";
      capability: Capability;
      providerId: string;
      instanceKey: string;
      /** Field NAMES only. `"all"` means the manifest's full field set. */
      fields: string[] | "all";
      /** Set once a probe has come back for this card. */
      result?: ProbeResult;
      status: "open" | "submitting" | "ok" | "failed";
    }
  | { id: string; kind: "probe"; label: string; result: ProbeResult }
  | {
      id: string;
      kind: "proposal";
      patch: Record<string, unknown>;
      rationale: string;
      status: "pending" | "applied" | "discarded";
    }
  | { id: string; kind: "checklist"; featureIds: string[] }
  | { id: string; kind: "summary"; readiness: ReadinessReport | null }
  | { id: string; kind: "handoff"; markdown: string };

interface OnboardingStudioState {
  /** Conversation the studio is attached to; persisted on the company profile. */
  conversationId: string | null;
  cards: WorkbenchCard[];
  facts: DiscoveryFact[];
  steps: SetupStep[];
  currentStepId: string | null;
  /** Which workbench view is focused, when the agent asks for one. */
  view: string | null;
  runtimeChecks: RuntimeCheckRecord[];
}

interface OnboardingStudioActions {
  setConversationId: (id: string | null) => void;
  pushCard: (card: WorkbenchCard) => void;
  updateCard: (id: string, patch: Partial<WorkbenchCard>) => void;
  removeCard: (id: string) => void;
  mergeFacts: (facts: DiscoveryFact[]) => void;
  setPlan: (steps: SetupStep[], currentStepId: string | null) => void;
  advancePlan: (stepId: string, status: SetupStep["status"]) => void;
  setView: (view: string | null) => void;
  recordRuntimeCheck: (record: RuntimeCheckRecord) => void;
  reset: () => void;
}

export type OnboardingStudioStore = OnboardingStudioState &
  OnboardingStudioActions;

const EMPTY_STATE: OnboardingStudioState = {
  conversationId: null,
  cards: [],
  facts: [],
  steps: [],
  currentStepId: null,
  view: null,
  runtimeChecks: [],
};

/**
 * A form card for a provider is replaced rather than stacked.
 *
 * An agent that retries a failed connection would otherwise leave a trail of
 * dead forms for the same provider, and the user would not know which one is
 * live.
 */
function replaceOrAppend(
  cards: WorkbenchCard[],
  card: WorkbenchCard,
): WorkbenchCard[] {
  if (card.kind === "form") {
    const existing = cards.findIndex(
      (candidate) =>
        candidate.kind === "form" &&
        candidate.providerId === card.providerId &&
        candidate.instanceKey === card.instanceKey,
    );
    if (existing >= 0) {
      const next = [...cards];
      next[existing] = card;
      return next;
    }
  }
  // Discovery and plan are singletons: they represent current state, not
  // events, so a second one would just be a stale copy of the first.
  if (card.kind === "discovery" || card.kind === "plan") {
    if (cards.some((candidate) => candidate.kind === card.kind)) return cards;
  }
  return [...cards, card];
}

/**
 * Discovery facts and the setup plan survive a page reload.
 *
 * Connecting a provider by OAuth leaves the app and comes back as a fresh page
 * load, which used to wipe everything the agent had learned mid-interview --
 * the brief promises "what you already learned in earlier sessions", and this
 * was where it quietly broke. Only `facts`, `steps`, `currentStepId` and the
 * owning `conversationId` are kept. Cards are deliberately NOT persisted: a
 * form card carries live submit state, and a restored "submitting" form would
 * be a lie. Nothing credential-shaped can be in what is kept -- facts pass
 * `scanForSecrets` before they are recorded.
 */
const STUDIO_STORAGE_KEY = "openhands-onboarding-studio";

export const useOnboardingStudioStore = create<OnboardingStudioStore>()(
  persist(
    (set) => ({
      ...EMPTY_STATE,

      setConversationId: (id) => set({ conversationId: id }),

      pushCard: (card) =>
        set((state) => ({ cards: replaceOrAppend(state.cards, card) })),

      updateCard: (id, patch) =>
        set((state) => ({
          cards: state.cards.map((card) =>
            card.id === id ? ({ ...card, ...patch } as WorkbenchCard) : card,
          ),
        })),

      removeCard: (id) =>
        set((state) => ({
          cards: state.cards.filter((card) => card.id !== id),
        })),

      mergeFacts: (incoming) =>
        set((state) => {
          // Keyed merge, so the agent correcting itself updates the fact in
          // place instead of leaving the contradiction on screen.
          const byKey = new Map(state.facts.map((fact) => [fact.key, fact]));
          for (const fact of incoming) byKey.set(fact.key, fact);
          return { facts: [...byKey.values()] };
        }),

      setPlan: (steps, currentStepId) => set({ steps, currentStepId }),

      advancePlan: (stepId, status) =>
        set((state) => {
          const steps = state.steps.map((step) =>
            step.id === stepId ? { ...step, status } : step,
          );
          // The agent just told us this step is the one it's working on now --
          // trust that directly rather than falling back to array order, which
          // would point at an earlier, untouched step whenever the agent
          // revisits or reorders work.
          if (status === "active") {
            return { steps, currentStepId: stepId };
          }
          // Move the pointer to the first step that still needs doing, so the
          // plan card always shows where the user actually is.
          const next = steps.find((step) => step.status === "pending");
          return {
            steps,
            currentStepId: next?.id ?? null,
          };
        }),

      setView: (view) => set({ view }),

      recordRuntimeCheck: (record) =>
        set((state) => ({
          runtimeChecks: [
            ...state.runtimeChecks.filter(
              (existing) =>
                existing.providerId !== record.providerId ||
                existing.instanceKey !== record.instanceKey,
            ),
            record,
          ],
        })),

      reset: () => set({ ...EMPTY_STATE }),
    }),
    {
      name: STUDIO_STORAGE_KEY,
      storage: createJSONStorage(() => safeLocalStorage),
      version: 1,
      partialize: (state) => ({
        conversationId: state.conversationId,
        facts: state.facts,
        steps: state.steps,
        currentStepId: state.currentStepId,
        runtimeChecks: state.runtimeChecks,
      }),
    },
  ),
);

// A merged cloud copy (another browser, localhost or production) replaces
// the in-memory state.
registerCloudSyncedStore(STUDIO_STORAGE_KEY, useOnboardingStudioStore);
