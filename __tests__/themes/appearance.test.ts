import fs from "fs";
import path from "path";
import { afterEach, describe, expect, it } from "vitest";
import { AGENT_SERVER_UI_DEFAULT_CSS_VARIABLES } from "#/styles/agent-server-ui-style-scope";
import { applyColorTheme } from "#/themes/color-themes";
import {
  APPEARANCE_ATTRIBUTE,
  APPEARANCE_STORAGE_KEY,
  DARK_COOL_GREY,
  applyAppearance,
  buildDarkAppearanceCss,
  persistAppearance,
  readPersistedAppearance,
  resolveAppearance,
} from "#/themes/appearance";

describe("appearance", () => {
  afterEach(() => {
    localStorage.clear();
    document.getElementById("oh-appearance-dark")?.remove();
    document.documentElement.removeAttribute(APPEARANCE_ATTRIBUTE);
  });

  it.each([
    ["system", true, "dark"],
    ["system", false, "light"],
    ["light", true, "light"],
    ["dark", false, "dark"],
  ] as const)(
    "resolves %s with prefersDark=%s to %s",
    (mode, prefersDark, expected) => {
      expect(resolveAppearance(mode, prefersDark)).toBe(expected);
    },
  );

  it("defaults to light (Neo's theme), persists a choice, and ignores garbage", () => {
    expect(readPersistedAppearance()).toBe("light");
    persistAppearance("dark");
    expect(readPersistedAppearance()).toBe("dark");
    localStorage.setItem(APPEARANCE_STORAGE_KEY, "sepia");
    expect(readPersistedAppearance()).toBe("light");
  });

  it("the dark ramp is the light ramp inverted, declared on the scope roots", () => {
    expect(DARK_COOL_GREY["950"]).toBe("#0B0E14");
    expect(DARK_COOL_GREY["50"]).toBe("#F7F9FC");
    const css = buildDarkAppearanceCss();
    expect(css).toContain(
      `[data-agent-server-ui][${APPEARANCE_ATTRIBUTE}="dark"]`,
    );
    expect(css).toContain("--cool-grey-950: #0B0E14");
    expect(css).toContain("color-scheme: dark");
  });

  it("flips the light-theme literal-white rescue back to light ink in dark mode", () => {
    // neo-tokens.css maps `--color-white` (every literal `text-white`) to dark
    // ink for the light theme; without a dark override `text-white` would be
    // near-black on the dark canvas.
    const css = buildDarkAppearanceCss();
    expect(css).toMatch(/--color-white:\s*#eef2f7;/i);
  });

  it("applyAppearance stamps the attribute on every scope root once", () => {
    document.body.setAttribute("data-agent-server-ui", "");
    const inner = document.createElement("div");
    inner.setAttribute("data-agent-server-ui", "");
    document.body.appendChild(inner);

    applyAppearance("dark");
    applyAppearance("dark");
    expect(document.querySelectorAll("#oh-appearance-dark")).toHaveLength(1);
    expect(document.body.getAttribute(APPEARANCE_ATTRIBUTE)).toBe("dark");
    expect(inner.getAttribute(APPEARANCE_ATTRIBUTE)).toBe("dark");
    expect(document.documentElement.style.colorScheme).toBe("dark");

    applyAppearance("light");
    expect(inner.getAttribute(APPEARANCE_ATTRIBUTE)).toBe("light");
    inner.remove();
    document.body.removeAttribute("data-agent-server-ui");
  });
});

describe("status and link colours", () => {
  const readCss = (file: string) =>
    fs.readFileSync(path.join(__dirname, "../../src", file), "utf-8");
  const lightCss = readCss("tailwind.css") + readCss("styles/neo-tokens.css");
  const TOKENS = [
    "--oh-success",
    "--oh-color-success",
    "--oh-status-success",
    "--oh-danger",
    "--oh-color-danger",
    "--oh-status-error",
    "--neo-link",
    "--warning-500",
    "--primary-600",
    "--success-600",
    "--warning-600",
    "--warning-700",
    "--danger-500",
    "--danger-600",
  ];

  const hexOf = (css: string, token: string) =>
    css.match(new RegExp(`${token}:\\s*(#[0-9a-f]{6})`, "i"))?.[1] ?? "";
  /** The token whose value `token` takes (`--x: var(--y)`), else itself. */
  const aliasOf = (token: string) =>
    lightCss.match(new RegExp(`${token}:\\s*var\\((--[\\w-]+)\\)`))?.[1] ??
    token;
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
    return (light + 0.05) / (dark + 0.05);
  };

  it.each(TOKENS)("%s is readable as text in light and in dark", (name) => {
    const token = aliasOf(name);
    // The page canvas and the raised surface of each theme.
    for (const surface of ["#EEF2F7", "#DCE3EE"]) {
      expect(contrast(hexOf(lightCss, token), surface)).toBeGreaterThan(4.5);
    }
    for (const surface of [DARK_COOL_GREY["950"], DARK_COOL_GREY["925"]]) {
      expect(
        contrast(hexOf(buildDarkAppearanceCss(), token), surface),
      ).toBeGreaterThan(4.5);
    }
    // An inline default on the scope root would beat the dark stylesheet.
    expect(AGENT_SERVER_UI_DEFAULT_CSS_VARIABLES).not.toHaveProperty(token);
  });

  it("a dark colour theme brings the bright values, whatever the appearance", () => {
    const themeCss = () =>
      document.getElementById("oh-color-theme-override")?.textContent ?? "";

    applyColorTheme("openhands-neutral");
    expect(hexOf(themeCss(), "--oh-success")).toBe(
      hexOf(buildDarkAppearanceCss(), "--oh-success"),
    );

    applyColorTheme("openhands-deepsea");
    expect(hexOf(themeCss(), "--oh-success")).toBe("");
    document.getElementById("oh-color-theme-override")?.remove();
  });
});
