import { afterEach, describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { BackendUnavailable } from "#/components/features/automations/backend-not-configured";
import { I18nKey } from "#/i18n/declaration";
import {
  __resetActiveStoreForTests,
  setActiveSelection,
  setRegisteredBackends,
} from "#/api/backend-registry/active-store";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: { host?: string }) => {
      const translations: Record<string, string> = {
        [I18nKey.AUTOMATIONS$BACKEND_UNAVAILABLE_TITLE]:
          "Automations Unavailable",
        [I18nKey.AUTOMATIONS$BACKEND_UNAVAILABLE_MESSAGE]:
          "The automations backend is not available right now.",
        [I18nKey.AUTOMATIONS$BACKEND_UNAVAILABLE_RETRY]: "Retry",
        [I18nKey.AUTOMATIONS$BACKEND_UNAVAILABLE_HINT]: "Run npm run dev.",
        [I18nKey.AUTOMATIONS$BACKEND_UNAVAILABLE_HINT_REMOTE]: `The automation service at ${options?.host} isn't answering.`,
      };
      return translations[key] || key;
    },
  }),
}));

describe("BackendUnavailable", () => {
  it("renders the unavailable message", () => {
    const onRetry = vi.fn();
    render(<BackendUnavailable onRetry={onRetry} />);

    expect(screen.getByText("Automations Unavailable")).toBeInTheDocument();
    expect(
      screen.getByText("The automations backend is not available right now."),
    ).toBeInTheDocument();
  });

  it("displays the retry button", () => {
    const onRetry = vi.fn();
    render(<BackendUnavailable onRetry={onRetry} />);

    const retryButton = screen.getByRole("button", { name: "Retry" });
    expect(retryButton).toBeInTheDocument();
  });

  it("calls onRetry when retry button is clicked", () => {
    const onRetry = vi.fn();
    render(<BackendUnavailable onRetry={onRetry} />);

    const retryButton = screen.getByRole("button", { name: "Retry" });
    fireEvent.click(retryButton);

    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  describe("hint", () => {
    afterEach(() => {
      __resetActiveStoreForTests();
    });

    function activate(host: string) {
      setRegisteredBackends([
        { id: "b", name: "B", host, apiKey: "", kind: "local" },
      ]);
      setActiveSelection({ backendId: "b" });
    }

    it("tells a local user how to start the stack", () => {
      activate("http://localhost:8000");
      render(<BackendUnavailable onRetry={vi.fn()} />);

      expect(screen.getByText("Run npm run dev.")).toBeInTheDocument();
    });

    it("does not tell a hosted user to run npm; it names the remote host", () => {
      activate("https://neo-agent-server.fly.dev");
      render(<BackendUnavailable onRetry={vi.fn()} />);

      expect(screen.queryByText("Run npm run dev.")).not.toBeInTheDocument();
      expect(
        screen.getByText(
          "The automation service at neo-agent-server.fly.dev isn't answering.",
        ),
      ).toBeInTheDocument();
    });
  });
});
