/**
 * Layout contracts for phones and tablets. jsdom has no layout, so these pin
 * the classes that keep each surface inside a 375px (phone) or 768px (tablet)
 * window; every one of them was seen broken in a real browser first.
 */
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test-utils";

import { AuditList } from "#/components/features/agentops/audit-list";
import { ToolsContextMenu } from "#/components/features/controls/tools-context-menu";
import { SaveAsSecretToggle } from "#/components/features/mcp-page/save-as-secret-toggle";
import { ManifestSubpageLayout } from "#/components/features/manifest/manifest-subpage-layout";
import { PluginsToolbar } from "#/components/features/plugins/plugins-toolbar";
import { SettingsLayout } from "#/components/features/settings/settings-layout";
import { ActiveBackendProvider } from "#/contexts/active-backend-context";
import { ModalBody } from "#/components/shared/modals/modal-body";

vi.mock("#/hooks/query/use-active-conversation", () => ({
  useActiveConversation: () => ({ data: undefined }),
}));
vi.mock("#/hooks/use-user-providers", () => ({
  useUserProviders: () => ({ providers: [] }),
}));

describe("dialogs", () => {
  it("never makes a dialog wider than the window", () => {
    // The 640px "Generate data from requirements" dialog lost its left edge,
    // including the start of every line, on a phone.
    render(
      <ModalBody testID="body" width="lg">
        text
      </ModalBody>,
    );
    expect(screen.getByTestId("body")).toHaveClass("max-w-[90vw]");
  });

  it("lets a long secret name wrap instead of leaving the card", () => {
    render(
      <SaveAsSecretToggle
        fieldKey="GITHUB_PERSONAL_ACCESS_TOKEN"
        checked
        onToggle={vi.fn()}
      />,
    );
    expect(
      screen.getByTestId(
        "mcp-install-save-secret-GITHUB_PERSONAL_ACCESS_TOKEN",
      ),
    ).toHaveClass("flex-wrap");
    expect(screen.getByText("GITHUB_PERSONAL_ACCESS_TOKEN")).toHaveClass(
      "break-all",
    );
  });
});

describe("section navigation beside the main sidebar", () => {
  // Main sidebar (300px) plus section navigation (260px) left about 150px for
  // the page itself on a 768px tablet.
  it("stacks above the settings content until there is room for a column", () => {
    renderWithProviders(
      <ActiveBackendProvider>
        <MemoryRouter>
          <SettingsLayout navigationItems={[]}>page</SettingsLayout>
        </MemoryRouter>
      </ActiveBackendProvider>,
    );
    const nav = screen.getByTestId("settings-navbar-desktop");
    expect(nav).toHaveClass("lg:w-[260px]");
    expect(nav).not.toHaveClass("md:w-[260px]");
    expect(nav.parentElement).toHaveClass("flex-col", "lg:flex-row");
  });

  it("stacks above the automations content too", () => {
    render(
      <MemoryRouter>
        <ManifestSubpageLayout heading="H" navTestIdBase="nav" items={[]}>
          page
        </ManifestSubpageLayout>
      </MemoryRouter>,
    );
    expect(screen.getByTestId("nav-desktop")).toHaveClass("lg:flex");
    expect(screen.getByTestId("nav-desktop")).not.toHaveClass("md:flex");
    expect(screen.getByTestId("nav-mobile")).toHaveClass("lg:hidden");
  });
});

describe("narrow content", () => {
  it("breaks a long path in the audit list instead of widening the page", () => {
    render(
      <AuditList
        audit={[
          {
            id: "1",
            at: "2026-01-01T00:00:00.000Z",
            actor: "user",
            action: "task.started",
            summary: "Run started in /home/openhands/workspace/project/abc",
            entityType: "run",
            entityId: "r",
          },
        ]}
        emptyMessage=""
      />,
    );
    expect(
      screen.getByTestId("agentops-audit-list").querySelector("li div > span"),
    ).toHaveClass("break-words");
  });

  it("gives the plugin search its own line on a phone", () => {
    render(
      <PluginsToolbar
        search=""
        onSearchChange={vi.fn()}
        statusFilter="all"
        onStatusFilterChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId("plugins-toolbar")).toHaveClass("flex-wrap");
  });
});

describe("chat tools menu", () => {
  it("opens a submenu below its entry on a phone, where there is no room beside it", () => {
    renderWithProviders(
      <ToolsContextMenu
        onClose={vi.fn()}
        onShowSkills={vi.fn()}
        onShowPlugins={vi.fn()}
        onShowHooks={vi.fn()}
        onShowAgentTools={vi.fn()}
      />,
    );
    const flyout = screen.getByTestId("macros-submenu").parentElement!;
    // Closed, it must not take up room in the menu either.
    expect(flyout).toHaveClass("max-md:static", "max-md:hidden");
  });
});
