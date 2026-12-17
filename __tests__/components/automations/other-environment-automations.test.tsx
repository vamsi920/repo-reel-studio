import { act, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AutomationService from "#/api/automation-service/automation-service.api";
import { OtherEnvironmentAutomations } from "#/components/features/automations/other-environment-automations";
import { ActiveBackendProvider } from "#/contexts/active-backend-context";
import { listOtherOriginAutomations } from "#/lib/data-platform/automation-index";

vi.mock("#/lib/data-platform/automation-index", () => ({
  listOtherOriginAutomations: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(listOtherOriginAutomations).mockResolvedValue([
    {
      origin: "https://neo.example.com",
      automation_id: "auto-1",
      name: "Deploy watch",
      enabled: true,
      trigger: null,
      spec: {
        name: "Deploy watch",
        prompt: "Watch the deploy",
        trigger: { type: "cron", schedule: "0 9 * * *" },
        enabled: true,
      },
      updated_at: "2026-01-01T00:00:00Z",
    },
  ]);
});

describe("OtherEnvironmentAutomations", () => {
  it("makes one copy for a double click", async () => {
    // Arrange
    const create = vi
      .spyOn(AutomationService, "createAutomation")
      .mockReturnValue(new Promise(() => {}));
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ActiveBackendProvider>
          <OtherEnvironmentAutomations />
        </ActiveBackendProvider>
      </QueryClientProvider>,
    );
    const copy = await screen.findByTestId("copy-automation-auto-1");

    // Act: both clicks arrive before React re-renders the disabled button.
    await act(async () => {
      copy.click();
      copy.click();
    });

    // Assert
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create).toHaveBeenCalledTimes(1);
  });
});
