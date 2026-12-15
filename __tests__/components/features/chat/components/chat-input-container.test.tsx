import { createRef } from "react";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test-utils";

import { ChatInputContainer } from "#/components/features/chat/components/chat-input-container";

function renderBox() {
  renderWithProviders(
    <ChatInputContainer
      chatContainerRef={createRef<HTMLDivElement>()}
      chatInputRef={createRef<HTMLDivElement>()}
      isDragOver={false}
      disabled={false}
      canSubmit
      showButton
      buttonClassName=""
      handleFileIconClick={vi.fn()}
      handleSubmit={vi.fn()}
      onDragOver={vi.fn()}
      onDragLeave={vi.fn()}
      onDrop={vi.fn()}
      onInput={vi.fn()}
      onPaste={vi.fn()}
      onKeyDown={vi.fn()}
    />,
  );
  // It takes the focus when it mounts; start from a page where it lost it.
  screen.getByTestId("chat-input").blur();
  return screen.getByTestId("chat-input-box");
}

describe("ChatInputContainer", () => {
  it("puts the cursor in the message when the empty part of the box is clicked", () => {
    const box = renderBox();

    fireEvent.click(box);

    expect(screen.getByTestId("chat-input")).toHaveFocus();
  });

  it("leaves the focus alone when a control in the box is clicked", () => {
    const box = renderBox();

    fireEvent.click(box.querySelector("button")!);

    expect(screen.getByTestId("chat-input")).not.toHaveFocus();
  });
});
