import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { buildGraph } from "#/components/features/landing/landing-constellation";
import { LandingStage } from "#/components/features/landing/landing-stage";
import { CONSTELLATION } from "#/components/features/landing/landing-copy";

describe("landing 3D map", () => {
  it("builds the same codebase map every time, with the task's files and tests in it", () => {
    // Arrange / Act
    const first = buildGraph();
    const second = buildGraph();

    // Assert
    expect(second).toEqual(first);
    expect(first.targets.edit.map((i) => first.nodes[i].label)).toEqual(
      CONSTELLATION.editFiles,
    );
    expect(first.targets.tests.length).toBeGreaterThan(0);
    expect(
      first.edges.every(
        ([a, b]) =>
          first.nodes[a] !== undefined && first.nodes[b] !== undefined,
      ),
    ).toBe(true);
  });

  it("shows a flat drawing and Neo's four steps when the browser has no WebGL", () => {
    // Arrange / Act (jsdom has no WebGL)
    render(<LandingStage scrollRef={{ current: 0 }} />);

    // Assert
    expect(
      screen.getByRole("img", { name: CONSTELLATION.ariaLabel }).tagName,
    ).toBe("svg");
    CONSTELLATION.phases.forEach((phase) => {
      expect(screen.getByText(phase.label)).toBeInTheDocument();
    });
  });
});
