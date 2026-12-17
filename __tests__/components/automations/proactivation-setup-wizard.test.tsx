import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProactivationSetupWizard } from "#/components/features/automations/proactivation/proactivation-setup-wizard";

const mockUseUserProviders = vi.fn();
const mockUseActiveBackend = vi.fn();

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("#/hooks/use-user-providers", () => ({
  useUserProviders: () => mockUseUserProviders(),
}));

vi.mock("#/contexts/active-backend-context", () => ({
  useActiveBackend: () => mockUseActiveBackend(),
}));

vi.mock("#/api/git-service/github-connection-flag", () => ({
  isLocalGithubConnected: () => false,
}));

vi.mock("#/hooks/query/use-resolved-workspaces", () => ({
  useResolvedWorkspaces: () => ({ workspaces: [] }),
}));

vi.mock("#/stores/workspace-memory-store", () => ({
  useWorkspaceMemoryStore: (
    selector: (state: { activeWorkspaceId: string | null }) => unknown,
  ) => selector({ activeWorkspaceId: null }),
}));

vi.mock(
  "#/components/features/home/git-repo-dropdown/git-repo-dropdown",
  () => ({
    GitRepoDropdown: () => (
      <div data-testid="git-repo-dropdown">repo dropdown</div>
    ),
  }),
);

vi.mock(
  "#/components/features/home/git-provider-dropdown/git-provider-dropdown",
  () => ({
    GitProviderDropdown: ({
      value,
      onChange,
    }: {
      value?: string | null;
      onChange?: (provider: string) => void;
    }) => (
      <div data-testid="git-provider-dropdown">
        {value}
        <button type="button" onClick={() => onChange?.("gitlab")}>
          switch to gitlab
        </button>
      </div>
    ),
  }),
);

const queryClient = new QueryClient();

beforeEach(() => {
  mockUseActiveBackend.mockReturnValue({ backend: { kind: "cloud" } });
});

function Wizard({
  isOpen = true,
  onClose = vi.fn(),
  onEnabled = vi.fn(),
}: {
  isOpen?: boolean;
  onClose?: () => void;
  onEnabled?: () => void;
}) {
  return (
    <QueryClientProvider client={queryClient}>
      <ProactivationSetupWizard
        isOpen={isOpen}
        onClose={onClose}
        onEnabled={onEnabled}
      />
    </QueryClientProvider>
  );
}

// Previously this wizard rendered its own backdrop/close markup instead of
// the shared `ModalBackdrop`, the same pre-fix pattern `DeleteConfirmationModal`
// and `TurnOffConfirmationModal` had: its Escape handler lived on a plain
// `role="presentation"` div beside the dialog content, not above it, so a
// keydown bubbling up from a focused control inside the dialog never reached
// it -- Escape did nothing -- and neither Tab-trapping nor initial focus were
// wired up at all.
describe("ProactivationSetupWizard modal accessibility", () => {
  it("closes on Escape while focus is inside the dialog", async () => {
    mockUseUserProviders.mockReturnValue({ providers: ["github"] });

    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<Wizard onClose={onClose} />);

    // Focus starts inside the dialog (moved there on open); Escape from here
    // used to be swallowed because the old handler lived on a DOM sibling.
    await user.keyboard("{Escape}");

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("ProactivationSetupWizard repositories step", () => {
  it("re-syncs selectedProvider once the async provider list resolves, instead of staying stuck with no input", async () => {
    // Mirrors the real flow: useUserProviders resolves providers
    // asynchronously, so the wizard's first render (and the render at the
    // moment the user reaches the repositories step) can see an empty list.
    mockUseUserProviders.mockReturnValue({ providers: [] });

    const user = userEvent.setup();
    const { rerender } = render(<Wizard />);
    await user.click(screen.getByText("AUTOMATIONS$PROACTIVATION_NEXT"));

    // Bug reproduction: with providers still empty, selectedProvider is
    // null and canListRepositories is true, so neither the dropdown nor
    // the manual-entry input renders -- a dead end.
    expect(screen.queryByTestId("git-repo-dropdown")).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("proactivation-manual-repo"),
    ).not.toBeInTheDocument();

    // The provider list resolves after mount (e.g. the GitHub connection
    // query finishes) and the component re-renders without remounting.
    mockUseUserProviders.mockReturnValue({ providers: ["github"] });
    rerender(<Wizard />);

    expect(await screen.findByTestId("git-repo-dropdown")).toBeInTheDocument();
  });

  it("does not nest the repo picker inside the scrollable step body, so its popover can't be clipped or its click target stolen by the footer", async () => {
    // Regression test: the picker's suggestion popover is positioned with
    // plain `absolute` CSS (no portal). Nesting it inside an
    // `overflow-y-auto` ancestor clips the popover out of paint and
    // hit-testing once it extends past that ancestor, letting the wizard's
    // footer (a later sibling) intercept clicks at the same screen position.
    mockUseUserProviders.mockReturnValue({ providers: ["github"] });

    const user = userEvent.setup();
    render(<Wizard />);
    await user.click(screen.getByText("AUTOMATIONS$PROACTIVATION_NEXT"));

    const dropdown = await screen.findByTestId("git-repo-dropdown");
    let ancestor: HTMLElement | null = dropdown.parentElement;
    // The dialog root itself may scroll: it fills the window, so a popover
    // makes it longer instead of being cut off.
    while (ancestor && ancestor.getAttribute("role") !== "dialog") {
      expect(ancestor.className).not.toContain("overflow-y-auto");
      ancestor = ancestor.parentElement;
    }
  });
});

describe("ProactivationSetupWizard state reset on reopen", () => {
  it("resets step, repo selection, and watch areas when reopened after being cancelled", async () => {
    // The parent always renders this component and only toggles `isOpen`
    // (see ProactivationFeatureCard), so the instance never unmounts on
    // close -- reproduce that by keeping the same tree across rerenders and
    // only flipping the `isOpen` prop.
    mockUseUserProviders.mockReturnValue({ providers: ["github"] });
    mockUseActiveBackend.mockReturnValue({ backend: { kind: "local" } });

    const user = userEvent.setup();
    const { rerender } = render(<Wizard isOpen />);

    // Advance from "workspace" to "repositories" and add a repo manually
    // (canListRepositories is false for a local backend with no GitHub
    // connection, per the mocked isLocalGithubConnected).
    await user.click(screen.getByText("AUTOMATIONS$PROACTIVATION_NEXT"));
    await user.type(
      screen.getByTestId("proactivation-manual-repo"),
      "acme/repo",
    );
    await user.click(screen.getByTestId("proactivation-manual-repo-add"));

    // Advance to "watch" and flip on an area that isn't part of the default
    // selection.
    await user.click(screen.getByText("AUTOMATIONS$PROACTIVATION_NEXT"));
    await user.click(
      screen.getByLabelText("AUTOMATIONS$PROACTIVATION_WATCH_CI"),
    );
    expect(
      screen.getByLabelText("AUTOMATIONS$PROACTIVATION_WATCH_CI"),
    ).toBeChecked();

    // Cancel out without submitting, then reopen.
    rerender(<Wizard isOpen={false} />);
    rerender(<Wizard isOpen />);

    // Back on the first ("workspace") step, not the stale "watch" step.
    expect(
      screen.queryByLabelText("AUTOMATIONS$PROACTIVATION_WATCH_CI"),
    ).not.toBeInTheDocument();

    // The repositories step shows its empty state again -- the manually
    // added repo did not survive the reopen.
    await user.click(screen.getByText("AUTOMATIONS$PROACTIVATION_NEXT"));
    expect(
      screen.getByText("AUTOMATIONS$PROACTIVATION_NO_REPOSITORIES"),
    ).toBeInTheDocument();
  });

  it("resets the selected git provider when reopened after switching it", async () => {
    // Every other field in this same reset effect (repo selection, watch
    // areas, autonomy, schedule) already starts fresh on reopen; the
    // selected provider previously did not, so cancelling after switching
    // providers silently kept the old choice on the next open.
    mockUseUserProviders.mockReturnValue({ providers: ["github", "gitlab"] });
    mockUseActiveBackend.mockReturnValue({ backend: { kind: "cloud" } });

    const user = userEvent.setup();
    const { rerender } = render(<Wizard isOpen />);

    await user.click(screen.getByText("AUTOMATIONS$PROACTIVATION_NEXT"));
    expect(screen.getByTestId("git-provider-dropdown")).toHaveTextContent(
      "github",
    );

    await user.click(screen.getByText("switch to gitlab"));
    expect(screen.getByTestId("git-provider-dropdown")).toHaveTextContent(
      "gitlab",
    );

    // Cancel out without submitting, then reopen.
    rerender(<Wizard isOpen={false} />);
    rerender(<Wizard isOpen />);

    await user.click(screen.getByText("AUTOMATIONS$PROACTIVATION_NEXT"));
    expect(screen.getByTestId("git-provider-dropdown")).toHaveTextContent(
      "github",
    );
  });
});
