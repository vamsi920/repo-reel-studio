import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorMessageBanner } from "#/components/features/chat/error-message-banner";

const toastMocks = vi.hoisted(() => ({
  displayErrorToast: vi.fn(),
}));

vi.mock("#/utils/custom-toast-handlers", () => ({
  displayErrorToast: toastMocks.displayErrorToast,
}));

describe("ErrorMessageBanner", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    toastMocks.displayErrorToast.mockClear();
  });

  it("calls onDismiss when the close button is clicked", async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();

    render(
      <ErrorMessageBanner
        message="Something went wrong"
        onDismiss={onDismiss}
      />,
    );

    await user.click(screen.getByTestId("error-message-banner-dismiss"));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("calls onRetry when the retry button is clicked", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();

    render(
      <ErrorMessageBanner
        message="Unable to connect to server"
        onRetry={onRetry}
      />,
    );

    await user.click(screen.getByTestId("error-message-banner-retry"));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("shows a red error icon beside the message", () => {
    render(<ErrorMessageBanner message="Something went wrong" />);

    const icon = screen.getByTestId("error-message-banner-icon");
    expect(icon).toHaveStyle({ color: "var(--oh-status-error)" });
  });

  it("uses greyscale theme tokens instead of red error styling", () => {
    render(<ErrorMessageBanner message="Something went wrong" />);

    const banner = screen.getByTestId("error-message-banner");
    expect(banner.className).toContain("border-[var(--oh-border)]");
    expect(banner.className).toContain("bg-[var(--oh-surface-raised)]");
    expect(banner.className).not.toContain("#FF0006");
    expect(banner.className).not.toContain("#4A0709");
  });

  it("shows a View More / View Less toggle for long messages", async () => {
    const user = userEvent.setup();
    const longMessage = "a".repeat(400);

    render(<ErrorMessageBanner message={longMessage} />);

    const toggle = screen.getByTestId("error-message-banner-toggle");
    expect(toggle).toHaveTextContent("COMMON$VIEW_MORE");

    await user.click(toggle);
    expect(toggle).toHaveTextContent("COMMON$VIEW_LESS");
  });

  it("collapses a new long message even if the previous one was expanded", async () => {
    const user = userEvent.setup();
    const firstMessage = "a".repeat(400);
    const secondMessage = "b".repeat(400);

    const { rerender } = render(<ErrorMessageBanner message={firstMessage} />);

    await user.click(screen.getByTestId("error-message-banner-toggle"));
    expect(screen.getByTestId("error-message-banner-toggle")).toHaveTextContent(
      "COMMON$VIEW_LESS",
    );

    rerender(<ErrorMessageBanner message={secondMessage} />);

    expect(screen.getByTestId("error-message-banner-toggle")).toHaveTextContent(
      "COMMON$VIEW_MORE",
    );
  });

  it("copies the full error message when the copy button is clicked", async () => {
    const user = userEvent.setup();
    const longMessage = `first line\n${"long error detail ".repeat(40)}`;
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(navigator.clipboard, "writeText").mockImplementation(writeText);

    render(<ErrorMessageBanner message={longMessage} onDismiss={vi.fn()} />);

    await user.click(screen.getByTestId("error-message-banner-copy"));

    expect(writeText).toHaveBeenCalledWith(longMessage);
    await waitFor(() =>
      expect(
        screen.getByTestId("error-message-banner-copy"),
      ).toHaveAccessibleName("BUTTON$COPIED"),
    );
  });

  it("shows an error toast when the copy button cannot write to the clipboard", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    vi.spyOn(navigator.clipboard, "writeText").mockImplementation(writeText);

    render(<ErrorMessageBanner message="copy failed" />);

    await user.click(screen.getByTestId("error-message-banner-copy"));

    expect(writeText).toHaveBeenCalledWith("copy failed");
    expect(toastMocks.displayErrorToast).toHaveBeenCalledWith(
      "CHAT_INTERFACE$CHAT_MESSAGE_COPY_FAILED",
    );
    expect(
      screen.getByTestId("error-message-banner-copy"),
    ).toHaveAccessibleName("BUTTON$COPY");
  });

  it("renders a code-specific header for a known ACP error code", () => {
    render(
      <ErrorMessageBanner
        message="[-32603] Internal error: 401 invalid x-api-key"
        code="ACPAuthRequired"
      />,
    );

    const header = screen.getByTestId("error-message-banner-header");
    expect(header).toHaveTextContent("ERROR$ACP_AUTH_REQUIRED_TITLE");
    // The detail is still shown verbatim below the header.
    expect(
      screen.getByTestId("error-message-banner-content"),
    ).toHaveTextContent("invalid x-api-key");
  });

  it("renders a plain-English header for a litellm rate-limit code, keeping the raw detail collapsed", () => {
    render(
      <ErrorMessageBanner
        message={`litellm.RateLimitError: geminiException - Quota exceeded for metric: generativelanguage.googleapis.com/generate_requests_per_model_per_day, limit: 250, model: gemini-3.1-pro. ${"Please retry later. ".repeat(10)}`}
        code="LLMRateLimitError"
      />,
    );

    const header = screen.getByTestId("error-message-banner-header");
    expect(header).toHaveTextContent("ERROR$LLM_RATE_LIMITED_TITLE");
    expect(screen.getByTestId("error-message-banner-toggle")).toHaveTextContent(
      "COMMON$VIEW_MORE",
    );
  });

  it("renders a plain-English header for a litellm service-unavailable code", () => {
    render(
      <ErrorMessageBanner
        message="litellm.APIConnectionError: Missing Gemini API key. Set the GEMINI_API_KEY or GOOGLE_API_KEY environment variable."
        code="LLMServiceUnavailableError"
      />,
    );

    expect(screen.getByTestId("error-message-banner-header")).toHaveTextContent(
      "ERROR$LLM_UNAVAILABLE_TITLE",
    );
  });

  it("explains a provider billing/credits failure in plain words and keeps the cleaned raw detail behind View More", async () => {
    const user = userEvent.setup();
    const raw =
      'litellm.APIConnectionError: Vertex_ai_betaException - b\'{\\n  "error": {\\n    "code": 402,\\n    "message": "Your prepayment credits are depleted. Please go to AI Studio to manage your project and billing."\\n  }\\n}\\n\'';
    render(
      <ErrorMessageBanner message={raw} code="LLMServiceUnavailableError" />,
    );

    expect(screen.getByTestId("error-message-banner-hint")).toHaveTextContent(
      "ERROR$LLM_BILLING_EXHAUSTED",
    );
    expect(
      screen.queryByTestId("error-message-banner-raw"),
    ).not.toBeInTheDocument();

    await user.click(screen.getByTestId("error-message-banner-toggle"));

    const detail = screen.getByTestId("error-message-banner-raw");
    expect(detail).toHaveTextContent("prepayment credits are depleted");
    expect(detail.textContent).not.toContain("b'");
    expect(detail.textContent).not.toContain("\\n");
  });

  it("says the model's key was refused, with the provider's text behind View More", async () => {
    const user = userEvent.setup();
    const onReauth = vi.fn();
    render(
      <ErrorMessageBanner
        message='litellm.AuthenticationError: {"error": {"message": "API key not valid"}}'
        code="LLMAuthenticationError"
        onReauth={onReauth}
      />,
    );

    expect(screen.getByTestId("error-message-banner-header")).toHaveTextContent(
      "ERROR$LLM_KEY_REFUSED_TITLE",
    );
    expect(screen.getByTestId("error-message-banner-hint")).toHaveTextContent(
      "ERROR$LLM_KEY_REFUSED_HINT",
    );
    expect(screen.queryByText(/API key not valid/)).not.toBeInTheDocument();

    const action = screen.getByTestId("error-message-banner-reauth");
    expect(action).toHaveTextContent("ERROR$LLM_OPEN_PROFILES");
    await user.click(action);
    expect(onReauth).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId("error-message-banner-toggle"));
    expect(screen.getByTestId("error-message-banner-raw")).toHaveTextContent(
      "API key not valid",
    );
  });

  it("says the chat is gone instead of the server's inactive_service code", () => {
    render(<ErrorMessageBanner message="inactive_service" />);

    expect(
      screen.getByText("CONVERSATION$NOT_EXIST_OR_NO_PERMISSION"),
    ).toBeInTheDocument();
  });

  it("renders no header for an unknown or absent code", () => {
    render(<ErrorMessageBanner message="boom" code={null} />);
    expect(
      screen.queryByTestId("error-message-banner-header"),
    ).not.toBeInTheDocument();
  });

  it("shows a re-auth action and calls onReauth when provided", async () => {
    const user = userEvent.setup();
    const onReauth = vi.fn();

    render(
      <ErrorMessageBanner
        message="Authentication failed"
        code="ACPAuthRequired"
        onReauth={onReauth}
      />,
    );

    const reauth = screen.getByTestId("error-message-banner-reauth");
    expect(reauth).toHaveTextContent("ERROR$ACP_UPDATE_CREDENTIALS");
    await user.click(reauth);
    expect(onReauth).toHaveBeenCalledTimes(1);
  });

  it("omits the re-auth action when onReauth is not provided", () => {
    render(<ErrorMessageBanner message="boom" code="ACPPromptError" />);
    expect(
      screen.queryByTestId("error-message-banner-reauth"),
    ).not.toBeInTheDocument();
  });
});
