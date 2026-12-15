import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { INTEGRATION_CATALOG } from "@openhands/extensions/integrations";
import { McpLogoBadge } from "#/components/features/mcp-logo-badge";

describe("McpLogoBadge", () => {
  // Theme surfaces are near-white in the light theme, which hid these marks.
  it("never puts a white mark on a tile that follows the theme", () => {
    const white = INTEGRATION_CATALOG.filter(
      (entry) =>
        !entry.iconColor &&
        (!entry.logoUrl || entry.logoUrl.endsWith("/FFFFFF")),
    );
    expect(white.map((entry) => entry.id)).toContain("github");

    for (const entry of [...white, null]) {
      const { unmount } = render(<McpLogoBadge entry={entry} testId="badge" />);
      expect(screen.getByTestId("badge").style.backgroundColor).not.toMatch(
        /var\(/,
      );
      unmount();
    }
  });

  it("keeps a brand's own tile colour", () => {
    const linear = INTEGRATION_CATALOG.find((entry) => entry.id === "linear");
    render(<McpLogoBadge entry={linear} testId="badge" />);
    expect(screen.getByTestId("badge")).toHaveStyle({
      backgroundColor: linear?.iconBg,
    });
  });
});
