import React from "react";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AutomationPolicyService from "#/api/automation-policy-service";
import AutomationService from "#/api/automation-service/automation-service.api";
import { ActiveBackendProvider } from "#/contexts/active-backend-context";
import { useAutomationRunSummaries } from "#/hooks/query/use-automation-run-summaries";
import {
  useAutomations,
  useDeleteAutomation,
} from "#/hooks/query/use-automations";
import { createAgentServerQueryClient } from "#/query-client-config";
import type { Automation } from "#/types/automation";

vi.mock("#/hooks/use-tracking", () => ({
  useTracking: () => ({ trackAutomationDeleted: vi.fn() }),
}));

const automation = (id: string): Automation => ({
  id,
  name: id,
  prompt: "p",
  trigger: { type: "schedule", schedule_human: "Daily" },
  enabled: true,
  repository: "acme/repo",
  model: "daily-profile",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
});

const wrapperFor = (client: QueryClient) =>
  function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <ActiveBackendProvider>{children}</ActiveBackendProvider>
      </QueryClientProvider>
    );
  };

/** What the automations list page loads: the list, then runs per automation. */
const useListPage = () => {
  const { data } = useAutomations();
  useAutomationRunSummaries(data?.automations ?? []);
  return data;
};

describe("useDeleteAutomation", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(AutomationService, "deleteAutomation").mockResolvedValue(
      undefined,
    );
    vi.spyOn(AutomationPolicyService, "forget").mockResolvedValue(undefined);
  });

  it("does not let the list ask for the runs of an automation that is gone", async () => {
    // Arrange — the list page was open before the delete, so it is cached.
    const wrapper = wrapperFor(createAgentServerQueryClient());
    const getRuns = vi
      .spyOn(AutomationService, "getAutomationRuns")
      .mockResolvedValue({ runs: [], total: 0 });
    const getList = vi
      .spyOn(AutomationService, "getAutomations")
      .mockResolvedValue({
        automations: [automation("gone"), automation("kept")],
        total: 2,
      });
    const before = renderHook(useListPage, { wrapper });
    await waitFor(() => expect(getRuns).toHaveBeenCalledTimes(2));
    before.unmount();
    getRuns.mockClear();
    getList.mockResolvedValue({ automations: [automation("kept")], total: 1 });

    // Act — delete on the detail page, then return to the list.
    const remove = renderHook(useDeleteAutomation, { wrapper });
    await remove.result.current.mutateAsync("gone");
    const after = renderHook(useListPage, { wrapper });

    // Assert
    expect(after.result.current).toEqual({
      automations: [automation("kept")],
      total: 1,
    });
    await waitFor(() => expect(getList).toHaveBeenCalledTimes(2));
    expect(getRuns).not.toHaveBeenCalledWith("gone", expect.anything(), 0);
  });
});
