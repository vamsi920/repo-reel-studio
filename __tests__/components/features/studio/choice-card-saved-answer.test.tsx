import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ChoiceCard as MigrationChoiceCard } from "#/components/features/modernization/studio/cards";
import { ChoiceCard as SynthChoiceCard } from "#/components/features/synth/studio/cards";
import { ChoiceCard as TestChoiceCard } from "#/components/features/testing/studio/cards";

// @spec BF-519
const open = {
  id: "q1",
  title: "Two tests failed",
  kind: "single" as const,
  options: [
    { id: "fix", label: "Fix the library" },
    { id: "record", label: "Record findings" },
  ],
  allowOther: true,
  status: "open" as const,
  selected: [] as string[],
  at: "2026-12-23T22:00:00.000Z",
};

describe.each([
  ["Synth", SynthChoiceCard],
  ["Test", TestChoiceCard],
  ["Neo ME", MigrationChoiceCard],
])("%s question card", (_name, Card) => {
  it("shows which option was picked when it is answered in another tab", () => {
    const props = { projectId: "p1", postResult: vi.fn() };
    const { rerender } = render(<Card {...props} question={open} />);
    expect(
      screen.getByRole("radio", { name: /Fix the library/ }),
    ).not.toBeChecked();

    rerender(
      <Card
        {...props}
        question={{ ...open, status: "answered", selected: ["fix"] }}
      />,
    );

    expect(
      screen.getByRole("radio", { name: /Fix the library/ }),
    ).toBeChecked();
    expect(
      screen.getByRole("radio", { name: /Record findings/ }),
    ).not.toBeChecked();
  });

  it("shows an answer in the person's own words after a reload", () => {
    render(
      <Card
        projectId="p1"
        postResult={vi.fn()}
        question={{ ...open, status: "answered", other: "Ask Sam first" }}
      />,
    );

    expect(screen.getByDisplayValue("Ask Sam first")).toBeInTheDocument();
  });
});
