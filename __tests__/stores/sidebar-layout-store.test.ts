import { beforeEach, describe, expect, it } from "vitest";
import {
  SIDEBAR_SECTIONS,
  hiddenSections,
  orderedSections,
  useSidebarLayoutStore,
} from "#/stores/sidebar-layout-store";

const layout = () => useSidebarLayoutStore.getState();

describe("sidebar layout", () => {
  beforeEach(() => layout().resetLayout());

  it("puts bots first until the user arranges it", () => {
    expect(orderedSections(layout().order)).toEqual(SIDEBAR_SECTIONS);
    expect(SIDEBAR_SECTIONS[0]).toBe("bots");
  });

  it("moves, hides, shows again and resets", () => {
    layout().move("usage", 0);
    layout().setVisible("synth", false);
    expect(orderedSections(layout().order).slice(0, 2)).toEqual([
      "usage",
      "bots",
    ]);
    expect([...hiddenSections(layout().hidden)]).toEqual(["synth"]);
    layout().setVisible("synth", true);
    expect(hiddenSections(layout().hidden).size).toBe(0);
    layout().resetLayout();
    expect(orderedSections(layout().order)).toEqual(SIDEBAR_SECTIONS);
  });

  it("shows sections added later and ignores ones that are gone", () => {
    const saved = orderedSections("usage,retired,testing");
    expect(saved).toHaveLength(SIDEBAR_SECTIONS.length);
    expect(saved).not.toContain("retired");
    expect(saved.indexOf("usage")).toBeLessThan(saved.indexOf("testing"));
  });
});
