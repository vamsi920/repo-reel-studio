import { act, fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { renderWithProviders } from "test-utils";

import {
  readRecords,
  resetWorkspaceMemoryStorage,
} from "#/api/workspace-memory/workspace-memory-store.api";
import { resetMirrorQueue } from "#/api/workspace-memory/workspace-memory-mirror";
import { NeoBrainPanel } from "#/components/features/neo-brain/neo-brain-panel";
import {
  computeWorkspaceId,
  drainMemoryUpdater,
  resetMemoryUpdater,
  WorkspaceContextService,
} from "#/lib/workspace-memory";
import { mergeSyncedValue } from "#/lib/data-platform/cloud-state-sync";
import { buildStartBrainContext, ingestUserMessage } from "#/services/neo-brain";
import { useNeoBrainStore } from "#/stores/neo-brain-store";

const WORKSPACE = computeWorkspaceId("backend-1", "/work/shop")!;

function say(text: string) {
  ingestUserMessage(text, { workspaceId: WORKSPACE, conversationId: "c1" });
  drainMemoryUpdater();
}

beforeEach(() => {
  resetWorkspaceMemoryStorage();
  resetMirrorQueue();
  resetMemoryUpdater();
  WorkspaceContextService.resetCache();
  useNeoBrainStore.getState().reset();
});

describe("NeoBrainPanel", () => {
  it("shows what the brain learned, by layer", () => {
    say("Use pnpm, not npm. Never push directly to main.");

    renderWithProviders(<NeoBrainPanel workspaceId={WORKSPACE} />);

    expect(
      within(screen.getByTestId("neo-brain-layer-gate")).getByText(
        "Never push directly to main.",
      ),
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId("neo-brain-layer-convention")).getByText(
        "Use pnpm instead of npm.",
      ),
    ).toBeInTheDocument();
  });

  it("moves an approved correction from review into the brain", () => {
    say("No, the payments service lives in services/billing.");
    renderWithProviders(<NeoBrainPanel workspaceId={WORKSPACE} />);
    expect(screen.getByTestId("neo-brain-empty")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("neo-brain-approve"));

    expect(screen.queryByTestId("neo-brain-pending-item")).toBeNull();
    expect(
      within(screen.getByTestId("neo-brain-layer-fact")).getByText(
        "The payments service lives in services/billing.",
      ),
    ).toBeInTheDocument();
  });

  it("forgets a wrong rule, keeps it gone after a cloud merge, and can learn it again", () => {
    say("Use pnpm, not npm.");
    const cloudCopy = { [WORKSPACE]: readRecords(WORKSPACE) };
    renderWithProviders(<NeoBrainPanel workspaceId={WORKSPACE} />);

    fireEvent.click(screen.getByTestId("neo-brain-forget"));

    expect(screen.queryByText("Use pnpm instead of npm.")).toBeNull();
    // The cloud still holds the live copy; merging must not bring it back.
    const merged = mergeSyncedValue(
      { [WORKSPACE]: readRecords(WORKSPACE) } as never,
      cloudCopy as never,
      {},
      true,
    ) as unknown as Record<string, { status: string }[]>;
    expect(merged[WORKSPACE].map((record) => record.status)).toEqual([
      "superseded",
    ]);
    expect(buildStartBrainContext({ workspaceId: WORKSPACE, task: "" })).not.toContain(
      "pnpm",
    );

    act(() => say("Use pnpm, not npm."));
    expect(screen.getByText("Use pnpm instead of npm.")).toBeInTheDocument();
  });

  it("lists every learned rule, so each one can be forgotten", () => {
    const tools = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];
    tools.forEach((x) => say(`Never push directly to branch-${x}.`));

    renderWithProviders(<NeoBrainPanel workspaceId={WORKSPACE} />);

    expect(screen.getAllByTestId("neo-brain-forget")).toHaveLength(
      tools.length,
    );
  });

  it("asks for a workspace when none is selected", () => {
    renderWithProviders(<NeoBrainPanel workspaceId={null} />);
    expect(screen.getByTestId("neo-brain-pick-workspace")).toBeInTheDocument();
  });
});
