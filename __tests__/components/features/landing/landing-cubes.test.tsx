import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LandingCubes } from "#/components/features/landing/landing-cubes";

vi.mock("three", () => ({
  WebGLRenderer: class {
    constructor() {
      throw new Error("Error creating WebGL context.");
    }
  },
}));

describe("landing cubes", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows the still logo when the 3D scene cannot start", async () => {
    // Arrange: the browser reports WebGL, then the scene fails to start
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      {} as never,
    );
    const onPhase = vi.fn();

    // Act
    const { container } = render(<LandingCubes onPhase={onPhase} />);

    // Assert
    await waitFor(() => {
      expect(container.querySelector("svg")).toBeInTheDocument();
    });
    expect(onPhase).toHaveBeenCalledWith("ship");
  });
});
