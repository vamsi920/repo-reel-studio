import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { LandingHero } from "#/components/features/landing/landing-hero";
import { HERO, HERO_SCENE } from "#/components/features/landing/landing-copy";

describe("landing hero", () => {
  it("shows the headline, the cube scene and Neo's four steps", () => {
    // Arrange / Act (jsdom has no WebGL, so the still logo stands in)
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <LandingHero />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Assert
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      HERO.titleLead,
    );
    expect(
      screen.getByRole("img", { name: HERO_SCENE.ariaLabel }),
    ).toBeInTheDocument();
    HERO_SCENE.phases.forEach((phase) => {
      expect(screen.getByText(phase.label)).toBeInTheDocument();
    });
  });
});
