import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";

import { I18nKey } from "#/i18n/declaration";
import AutomationService from "#/api/automation-service/automation-service.api";
import {
  __resetActiveStoreForTests,
  setActiveSelection,
  setRegisteredBackends,
} from "#/api/backend-registry/active-store";
import { ActiveBackendProvider } from "#/contexts/active-backend-context";
import { BackLink } from "#/components/features/automations/detail/back-link";
import { EditAutomationModal } from "#/components/features/automations/detail/edit-automation-modal";
import { createCommandMenuItems } from "#/components/features/command-menu/command-menu-items";
import AutomationsList from "#/routes/automations-list";
import AutomationTemplates from "#/routes/automation-templates";
import type { Automation } from "#/types/automation";

// Runs against the interface manifest the pinned package really publishes,
// whose copy is English only. The test `t` returns keys, so a key on screen
// means the caption is translated and English means it is not.

vi.mock("#/api/automation-service/automation-service.api", () => ({
  default: {
    getAutomations: vi.fn(),
    getAutomationRuns: vi.fn(),
    checkHealth: vi.fn(),
    getCapabilities: vi.fn(),
  },
}));

const automation: Automation = {
  id: "a-1",
  name: "Nightly audit",
  trigger: { type: "cron", schedule: "0 9 * * *" },
  enabled: true,
  prompt: "Audit",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

function renderPage(page: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ActiveBackendProvider>
        <MemoryRouter>{page}</MemoryRouter>
      </ActiveBackendProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  __resetActiveStoreForTests();
  vi.mocked(AutomationService.checkHealth).mockResolvedValue({ status: "ok" });
  vi.mocked(AutomationService.getAutomations).mockResolvedValue({
    automations: [automation],
    total: 1,
  });
  vi.mocked(AutomationService.getAutomationRuns).mockResolvedValue({
    runs: [],
    total: 0,
  });
  setRegisteredBackends([
    {
      id: "local-1",
      name: "Local 1",
      host: "http://localhost:8000",
      apiKey: "session-key",
      kind: "local",
    },
  ]);
  setActiveSelection({ backendId: "local-1" });
});

afterEach(() => {
  window.localStorage.clear();
  __resetActiveStoreForTests();
});

describe("the published automation manifest's copy", () => {
  it("is translated on the dashboard", async () => {
    renderPage(<AutomationsList />);

    const card = await screen.findByTestId("automation-card-a-1");
    expect(
      screen.getByRole("heading", {
        name: I18nKey.AUTOMATIONS$DASHBOARD$TITLE,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(I18nKey.AUTOMATIONS$DASHBOARD$SUBTITLE),
    ).toBeInTheDocument();
    const tile = screen.getByTestId("overview-tile-automations");
    within(tile).getByText(I18nKey.AUTOMATIONS$TITLE);
    within(tile).getByText(I18nKey.AUTOMATIONS$DASHBOARD$ACTIVE_COUNT);
    screen.getByLabelText(I18nKey.AUTOMATIONS$DASHBOARD$FILTER_STATUS);
    screen.getByLabelText(I18nKey.AUTOMATIONS$DASHBOARD$SORT_LABEL);
    await within(card).findByText(I18nKey.AUTOMATIONS$DASHBOARD$NEVER_RUN);
    within(card).getByText(I18nKey.AUTOMATIONS$DASHBOARD$RECENT_SUCCESS);
    const nav = screen.getByTestId("automations-navbar-desktop");
    within(nav).getByText(I18nKey.AUTOMATIONS$DASHBOARD$TITLE);
    within(nav).getByText(I18nKey.AUTOMATIONS$TEMPLATES$TITLE);
  });

  it("is translated on the templates page", async () => {
    renderPage(<AutomationTemplates />);

    expect(
      await screen.findByRole("heading", {
        name: I18nKey.AUTOMATIONS$TEMPLATES$TITLE,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(I18nKey.AUTOMATIONS$TEMPLATES$DESCRIPTION),
    ).toBeInTheDocument();
  });

  it("is translated in the back link and the edit dialog", () => {
    renderPage(
      <>
        <BackLink />
        <EditAutomationModal automation={automation} isOpen onClose={vi.fn()} />
      </>,
    );

    for (const key of [
      I18nKey.AUTOMATIONS$DETAIL$BACK_TO_LIST,
      I18nKey.AUTOMATIONS$EDIT_TITLE,
      I18nKey.AUTOMATIONS$NAME,
      I18nKey.AUTOMATIONS$TIMEOUT_HINT,
    ]) {
      expect(screen.getByText(key)).toBeInTheDocument();
    }
  });

  it("leaves the command menu entry to its own translation keys", () => {
    const entry = createCommandMenuItems({
      toggleSidebar: vi.fn(),
      startTutorial: vi.fn(),
      openAiGuide: vi.fn(),
      openOnboardingAgent: vi.fn(),
    } as never).find((item) => item.id === "automations");

    expect(entry).toMatchObject({
      title: undefined,
      description: undefined,
      keywords: undefined,
    });
  });
});
