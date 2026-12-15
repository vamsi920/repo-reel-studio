import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test-utils";
import { DocumentIntakeDialog } from "#/components/features/synth/document-intake-dialog";

function renderDialog() {
  const onClose = vi.fn();
  const dialog = (isOpen: boolean) => (
    <DocumentIntakeDialog
      isOpen={isOpen}
      onClose={onClose}
      onConfirm={vi.fn()}
    />
  );
  const view = renderWithProviders(dialog(true));
  return {
    onClose,
    reopen: () => {
      view.rerender(dialog(false));
      view.rerender(dialog(true));
    },
  };
}

const pasteField = () => screen.getByTestId("synth-document-paste");

describe("DocumentIntakeDialog draft", () => {
  it("keeps pasted text when Escape dismisses the dialog", async () => {
    const user = userEvent.setup();
    const { onClose, reopen } = renderDialog();
    await user.type(pasteField(), "BR-1: Each customer has many orders.");
    await user.type(screen.getByTestId("synth-document-name"), "Orders");

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
    reopen();

    expect(pasteField()).toHaveValue("BR-1: Each customer has many orders.");
    expect(screen.getByTestId("synth-document-name")).toHaveValue("Orders");
  });

  it("discards it on Cancel", async () => {
    const user = userEvent.setup();
    const { reopen } = renderDialog();
    await user.type(pasteField(), "BR-1: Each customer has many orders.");

    await user.click(screen.getByRole("button", { name: "BUTTON$CANCEL" }));
    reopen();

    expect(pasteField()).toHaveValue("");
  });
});

it("counts each kind of finding on its own, so one requirement is singular", async () => {
  const user = userEvent.setup();
  renderDialog();

  await user.type(pasteField(), "BR-1: Each customer can have many orders.");

  const totals = screen.getByTestId("synth-document-totals");
  expect(totals).toHaveTextContent("SYNTH$ENTITY_COUNT");
  expect(totals).toHaveTextContent("SYNTH$REQUIREMENT_COUNT");
});
