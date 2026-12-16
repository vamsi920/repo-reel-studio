import { act, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test-utils";
import { ChatMessagesSkeleton } from "#/components/features/chat/chat-messages-skeleton";

describe("ChatMessagesSkeleton", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("explains a long wait after five seconds", () => {
    renderWithProviders(<ChatMessagesSkeleton />);

    act(() => {
      vi.advanceTimersByTime(4_900);
    });
    expect(
      screen.queryByText("CHAT_INTERFACE$HISTORY_WAITING_FOR_STEP"),
    ).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "CHAT_INTERFACE$HISTORY_WAITING_FOR_STEP",
    );
  });
});
