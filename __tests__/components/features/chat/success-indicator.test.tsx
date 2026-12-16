import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SuccessIndicator } from "#/components/features/chat/success-indicator";

describe("SuccessIndicator", () => {
  it("draws a labelled icon for a failed step", () => {
    render(<SuccessIndicator status="error" />);

    expect(
      screen.getByRole("img", { name: "COMMON$ERROR" }),
    ).toBeInTheDocument();
  });

  it("draws nothing for a successful step", () => {
    render(<SuccessIndicator status="success" />);

    expect(screen.queryByTestId("status-icon")).not.toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });
});
