import { act, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi, beforeEach } from "vitest";
import AutomationService from "#/api/automation-service/automation-service.api";
import type { DeploymentCapabilities } from "#/manifests/types";
import {
  BugFixerConnectors,
  buildAutomationSpec,
} from "#/components/features/automations/bug-fixer-connectors";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("#/context/navigation-context", () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));

vi.mock("#/contexts/active-backend-context", () => ({
  useActiveBackend: () => ({ backend: { kind: "local" } }),
}));

vi.mock("#/hooks/use-tracking", () => ({
  useTracking: () => ({
    trackAutomationCreatedButton: vi.fn(),
    trackAutomationImported: vi.fn(),
  }),
}));

const { userProviders } = vi.hoisted(() => ({
  userProviders: { providers: [] as string[] },
}));

vi.mock("#/hooks/use-user-providers", () => ({
  useUserProviders: () => userProviders,
}));

// The real picker lists repositories through the GitHub connection; a stub
// that offers one repository is enough to drive the modal.
vi.mock("#/components/features/home/git-repo-dropdown", () => ({
  GitRepoDropdown: ({
    onChange,
  }: {
    onChange: (repo: { full_name: string }) => void;
  }) => (
    <button
      type="button"
      data-testid="git-repo-dropdown"
      onClick={() => onChange({ full_name: "acme/app" })}
    />
  ),
}));

vi.mock("#/components/shared/modals/modal-backdrop", () => ({
  ModalBackdrop: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

vi.mock("#/components/shared/modals/modal-close-button", () => ({
  // eslint-disable-next-line i18next/no-literal-string
  ModalCloseButton: () => <button type="button">close</button>,
}));

// Cards read deployment capabilities through react-query.
function renderWithQueryClient(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

// No GitHub receiver is advertised, so github event triggers read as unsupported.
const CAPABILITIES_WITHOUT_GITHUB: DeploymentCapabilities = {
  ready: true,
  triggerKinds: ["cron", "event"],
  eventSources: ["jira"],
  eventTypes: [],
  triggers: {},
  features: [],
};

beforeEach(() => {
  userProviders.providers = [];
  vi.spyOn(AutomationService, "getCapabilities").mockResolvedValue(
    CAPABILITIES_WITHOUT_GITHUB,
  );
  vi.spyOn(AutomationService, "createAutomation").mockReset();
  vi.mocked(AutomationService.createAutomation).mockReturnValue(
    new Promise(() => {}),
  );
});

describe("BugFixerConnectors", () => {
  it("warns upfront that the GitHub trigger has no backend receiver yet", async () => {
    const user = userEvent.setup();
    renderWithQueryClient(<BugFixerConnectors />);

    await user.click(screen.getByTestId("bug-fixer-connect-github"));

    expect(
      screen.getByTestId("bug-fixer-unsupported-trigger-warning"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("AUTOMATIONS$UNSUPPORTED_TRIGGER_WARNING"),
    ).toBeInTheDocument();
  });

  it("does not show the warning for the Jira connector", async () => {
    const user = userEvent.setup();
    renderWithQueryClient(<BugFixerConnectors />);

    await user.click(screen.getByTestId("bug-fixer-connect-jira"));

    expect(
      screen.queryByTestId("bug-fixer-unsupported-trigger-warning"),
    ).not.toBeInTheDocument();
  });

  it("picks the repository from the connected GitHub account", async () => {
    userProviders.providers = ["github"];
    const user = userEvent.setup();
    renderWithQueryClient(<BugFixerConnectors />);

    await user.click(screen.getByTestId("bug-fixer-connect-github"));
    await user.click(screen.getByTestId("git-repo-dropdown"));
    await user.click(screen.getByTestId("bug-fixer-repository-confirm"));

    expect(
      screen.queryByTestId("bug-fixer-repository-input"),
    ).not.toBeInTheDocument();
    await waitFor(() =>
      expect(AutomationService.createAutomation).toHaveBeenCalledWith(
        expect.objectContaining({ repository: "acme/app" }),
      ),
    );
  });

  it("creates one automation for a double click", async () => {
    const user = userEvent.setup();
    renderWithQueryClient(<BugFixerConnectors />);
    await user.click(screen.getByTestId("bug-fixer-connect-github"));
    await user.type(
      await screen.findByTestId("bug-fixer-repository-input"),
      "acme/app",
    );
    const confirm = screen.getByTestId("bug-fixer-repository-confirm");

    // Both clicks arrive before React re-renders the disabled button.
    await act(async () => {
      confirm.click();
      confirm.click();
    });

    await waitFor(() =>
      expect(AutomationService.createAutomation).toHaveBeenCalled(),
    );
    expect(AutomationService.createAutomation).toHaveBeenCalledTimes(1);
  });
});

describe("buildAutomationSpec", () => {
  it("scopes the GitHub Bug Fixer to its repository", () => {
    expect(buildAutomationSpec("github", "acme/app").trigger).toEqual({
      type: "event",
      source: "github",
      on: ["issues.labeled", "issues.opened"],
      filter: "repository.full_name == 'acme/app'",
    });
  });

  // It listened for "issue.created", which Jira never sends, and cloned the
  // Jira project key as if it were a repository.
  it("triggers the Jira Bug Fixer on Jira's real event for one project and fixes in the GitHub repo", () => {
    const spec = buildAutomationSpec("jira", "acme/app", "proj");

    expect(spec.trigger).toEqual({
      type: "event",
      source: "jira",
      on: ["jira:issue_created"],
      filter: "(issue.fields.project.key || fields.project.key) == 'PROJ'",
    });
    expect(spec.repository).toBe("acme/app");
  });
});
