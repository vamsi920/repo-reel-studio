import { describe, expect, it } from "vitest";
import {
  AGENT_SERVER_UI_SCOPE_SELECTOR,
  transformAgentServerUISelector,
} from "#/styles/agent-server-ui-style-scope";

describe("transformAgentServerUISelector", () => {
  it("prefixes ordinary selectors under the scoped root", () => {
    expect(
      transformAgentServerUISelector(
        AGENT_SERVER_UI_SCOPE_SELECTOR,
        ".button-base",
        `${AGENT_SERVER_UI_SCOPE_SELECTOR} .button-base`,
      ),
    ).toBe(`${AGENT_SERVER_UI_SCOPE_SELECTOR} .button-base`);
  });

  it("replaces :host selectors with the scoped root", () => {
    expect(
      transformAgentServerUISelector(
        AGENT_SERVER_UI_SCOPE_SELECTOR,
        ":host",
        `${AGENT_SERVER_UI_SCOPE_SELECTOR} :host`,
      ),
    ).toBe(AGENT_SERVER_UI_SCOPE_SELECTOR);
  });

  it.each([":root", "body", "html"])(
    "maps %s selectors directly to the scoped root",
    (selector) => {
      expect(
        transformAgentServerUISelector(
          AGENT_SERVER_UI_SCOPE_SELECTOR,
          selector,
          `${AGENT_SERVER_UI_SCOPE_SELECTOR} ${selector}`,
        ),
      ).toBe(AGENT_SERVER_UI_SCOPE_SELECTOR);
    },
  );

  // <body> is a scope root and hosts every portaled dialog and menu. Without
  // this their text stayed near-black in dark mode.
  it.each([".dark", '[data-theme="dark"]', "[data-theme=dark]"])(
    "applies the %s theme block to a dark scope root as well",
    (selector) => {
      // Arrange
      const body = document.createElement("div");
      body.setAttribute("data-agent-server-ui", "");
      const wrapper = document.createElement("div");
      wrapper.className = "dark";
      wrapper.setAttribute("data-theme", "dark");
      body.append(wrapper);
      document.body.append(body);

      // Act
      const scoped = transformAgentServerUISelector(
        AGENT_SERVER_UI_SCOPE_SELECTOR,
        selector,
        `${AGENT_SERVER_UI_SCOPE_SELECTOR} ${selector}`,
      );

      // Assert
      expect(wrapper.matches(scoped)).toBe(true);
      body.setAttribute("data-appearance", "light");
      expect(body.matches(scoped)).toBe(false);
      body.setAttribute("data-appearance", "dark");
      expect(body.matches(scoped)).toBe(true);
      body.remove();
    },
  );

  it("does not double-prefix selectors that are already scoped", () => {
    const selector = `${AGENT_SERVER_UI_SCOPE_SELECTOR} .xterm`;

    expect(
      transformAgentServerUISelector(
        AGENT_SERVER_UI_SCOPE_SELECTOR,
        selector,
        `${AGENT_SERVER_UI_SCOPE_SELECTOR} ${selector}`,
      ),
    ).toBe(selector);
  });
});
