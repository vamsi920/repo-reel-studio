import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRoutesStub } from "react-router";
import { describe, expect, it } from "vitest";
import { renderWithProviders, useParamsMock } from "test-utils";
import ModernizeScreen from "#/routes/modernize";
import SynthScreen from "#/routes/synth";
import TestingScreen from "#/routes/testing";

describe("studio route with an unknown project id", () => {
  it.each([
    { base: "/modernize", Screen: ModernizeScreen, testId: "neome-missing" },
    { base: "/synth", Screen: SynthScreen, testId: "synth-missing" },
    { base: "/testing", Screen: TestingScreen, testId: "testing-missing" },
  ])(
    "$base/<unknown> shows a not-found panel that leads back to the list",
    async ({ base, Screen, testId }) => {
      // Arrange
      const user = userEvent.setup();
      useParamsMock.mockReturnValue({
        projectId: "does-not-exist",
      } as unknown as { conversationId: string });
      const Stub = createRoutesStub([
        { path: `${base}/:projectId`, Component: Screen },
        { path: base, Component: () => <div data-testid="studio-list" /> },
      ]);
      renderWithProviders(<Stub initialEntries={[`${base}/does-not-exist`]} />);

      // Act
      const missing = await screen.findByTestId(testId);
      await user.click(within(missing).getByTestId("module-error-list"));

      // Assert
      expect(await screen.findByTestId("studio-list")).toBeInTheDocument();
    },
  );
});
