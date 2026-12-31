import React from "react";
import { useTranslation } from "react-i18next";

import { getStoredConversationMetadata } from "#/api/conversation-metadata-store";
import { readRecords } from "#/api/workspace-memory/workspace-memory-store.api";
import { useActiveBackend } from "#/contexts/active-backend-context";
import { I18nKey } from "#/i18n/declaration";
import { useResolvedWorkspaces } from "#/hooks/query/use-resolved-workspaces";
import { useActiveTeam, useTeamWorkspaces } from "#/hooks/query/use-teams";
import { teamWorkspaceLabel } from "#/components/features/teams/team-labels";
import {
  computeWorkspaceId,
  listKnownWorkspaceIds,
} from "#/lib/workspace-memory";

import { useNeoBrainStore } from "#/stores/neo-brain-store";
import useRealUsageStore from "#/stores/real-usage-store";
import useWorkspaceMemoryStore from "#/stores/workspace-memory-store";

import type { UsageSelection } from "./use-usage-data";

export const ALL_WORKSPACES_VALUE = "__all__";

export interface UsageWorkspaceOption {
  value: string;
  label: string;
}

/**
 * Shortens an opaque `ws_...` id to something a user can at least tell apart
 * from another, for data that outlived the workspace it came from (removed
 * from the picker, or from a different browser profile).
 */
export function shortWorkspaceId(workspaceId: string): string {
  return workspaceId.slice(0, 10);
}

/**
 * What the conversations behind a workspace's data were started on: their
 * repository, else the folder that was opened. Null when nothing recorded
 * says so, or when they disagree -- a name is shown only if it is known.
 */
function sourceNameOf(workspaceId: string): string | null {
  const conversationIds = new Set(
    [
      ...readRecords(workspaceId).map((record) => record.provenance),
      ...(useRealUsageStore.getState().eventsByWorkspace[workspaceId] ?? []),
      ...(useWorkspaceMemoryStore.getState().samplesByWorkspace[workspaceId] ??
        []),
      ...(useNeoBrainStore.getState().pending[workspaceId] ?? []).map(
        (learning) => learning.candidate.provenance,
      ),
    ].map((entry) => entry.conversationId),
  );
  const names = new Set<string>();
  conversationIds.forEach((id) => {
    const source = id ? getStoredConversationMetadata(id) : null;
    const name =
      source?.selected_repository ||
      source?.selected_workspace?.split(/[\\/]/).filter(Boolean).pop();
    if (name) names.add(name);
  });
  return names.size === 1 ? [...names][0] : null;
}

/**
 * Builds the dropdown's options: every workspace Home's own picker knows
 * about (so the two pages agree on names), plus any workspace id that has
 * recorded memory data but no longer has a matching entry there. Those are
 * named from the team's workspace list when it knows the folder (a chat
 * without a project, a folder opened from another backend), else after the
 * repository or folder its conversations worked on. Only data that nothing
 * stored can name is called unknown.
 */
export function useUsageWorkspaceOptions(): {
  options: UsageWorkspaceOption[];
  labelByWorkspaceId: Record<string, string>;
  isLoading: boolean;
} {
  const { t } = useTranslation("openhands");
  const { backend } = useActiveBackend();
  const { workspaces, isLoading } = useResolvedWorkspaces();
  const { data: team } = useActiveTeam();
  const { data: teamWorkspaces } = useTeamWorkspaces(team?.id);
  // A correction waiting for review is brain content too: without it, a
  // project with nothing else learned yet could not be picked to review it.
  const pending = useNeoBrainStore((state) => state.pending);

  return React.useMemo(() => {
    const labelByWorkspaceId: Record<string, string> = {};
    const options: UsageWorkspaceOption[] = [];

    workspaces.forEach((workspace) => {
      const workspaceId = computeWorkspaceId(backend?.id, workspace.path);
      if (!workspaceId) return;
      labelByWorkspaceId[workspaceId] = workspace.name;
      options.push({ value: workspaceId, label: workspace.name });
    });

    const teamLabelById: Record<string, string> = {};
    (teamWorkspaces ?? []).forEach((workspace) => {
      const workspaceId = computeWorkspaceId(
        workspace.backendId,
        workspace.path,
      );
      if (workspaceId) {
        teamLabelById[workspaceId] = teamWorkspaceLabel(workspace, t);
      }
    });

    const reviewIds = Object.keys(pending).filter(
      (id) => (pending[id]?.length ?? 0) > 0,
    );
    const goneIds = [
      ...new Set([...listKnownWorkspaceIds(), ...reviewIds]),
    ].filter((id) => !labelByWorkspaceId[id]);
    const sourceNames = Object.fromEntries(
      goneIds
        .filter((id) => !teamLabelById[id])
        .map((id) => [id, sourceNameOf(id)]),
    );
    // Every chat on a repository has its own copy of it: tell those apart.
    const sourceLabel = (id: string): string | null => {
      const name = sourceNames[id];
      if (!name) return null;
      const isShared =
        Object.values(sourceNames).filter((other) => other === name).length > 1;
      return isShared ? `${name} (${shortWorkspaceId(id)})` : name;
    };

    goneIds.forEach((id) => {
      const label =
        teamLabelById[id] ??
        sourceLabel(id) ??
        t(I18nKey.USAGE$UNKNOWN_WORKSPACE, {
          id: shortWorkspaceId(id),
        });
      labelByWorkspaceId[id] = label;
      options.push({ value: id, label });
    });

    // Usage recorded without memory (the breakdown tables) is named too.
    Object.entries(teamLabelById).forEach(([id, label]) => {
      labelByWorkspaceId[id] ??= label;
    });

    return { options, labelByWorkspaceId, isLoading };
  }, [workspaces, teamWorkspaces, pending, backend?.id, isLoading, t]);
}

export function selectionFromValue(value: string): UsageSelection {
  return value === ALL_WORKSPACES_VALUE
    ? { all: true }
    : { workspaceId: value };
}

export function valueFromSelection(selection: UsageSelection): string {
  return "workspaceId" in selection
    ? selection.workspaceId
    : ALL_WORKSPACES_VALUE;
}

interface UsageWorkspaceSelectProps {
  selection: UsageSelection;
  onChange: (selection: UsageSelection) => void;
}

export function UsageWorkspaceSelect({
  selection,
  onChange,
}: UsageWorkspaceSelectProps) {
  const { t } = useTranslation("openhands");
  const { options } = useUsageWorkspaceOptions();

  return (
    <select
      data-testid="usage-workspace-select"
      aria-label={t(I18nKey.USAGE$WORKSPACE_COLUMN)}
      className="ame-input w-auto max-w-xs px-2 py-1.5 text-sm"
      value={valueFromSelection(selection)}
      onChange={(event) => onChange(selectionFromValue(event.target.value))}
    >
      <option value={ALL_WORKSPACES_VALUE}>
        {t(I18nKey.USAGE$ALL_WORKSPACES_OPTION)}
      </option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}
