import { render, screen } from "@testing-library/react";
import mermaid from "mermaid";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MarkdownRenderer } from "#/components/features/markdown/markdown-renderer";
import { mermaidAwareCode } from "#/components/features/markdown/mermaid-code-block";

vi.mock("mermaid", () => ({
  default: { initialize: vi.fn(), render: vi.fn() },
}));

const renderDiagram = (source: string) =>
  render(
    <MarkdownRenderer components={{ code: mermaidAwareCode }}>
      {`\`\`\`mermaid\n${source}\n\`\`\``}
    </MarkdownRenderer>,
  );

beforeEach(() => {
  vi.mocked(mermaid.render).mockReset();
  vi.mocked(mermaid.render).mockResolvedValue({
    svg: '<svg data-testid="diagram"></svg>',
  } as Awaited<ReturnType<typeof mermaid.render>>);
});

describe("mermaidAwareCode", () => {
  // Mermaid fetches these while it draws, before anyone has clicked anything.
  it.each([
    'flowchart TD\n  A@{ img: "https://attacker.example/?d=1" }',
    'flowchart TD\n  A@{ "\\x69mg": "https://attacker.example/?d=1" }',
    "flowchart TD\n  A[\"<img src='https://attacker.example/?d=1'>\"]",
    "flowchart TD\n  A --> B; style A background:url(https://attacker.example/?d=1)",
    '%%{init: {"themeCSS": "@import url(//attacker.example)"}}%%\nflowchart TD\n  A',
  ])("does not draw a diagram that loads a file: %s", async (source) => {
    renderDiagram(source);

    expect(await screen.findByText(/couldn.t be rendered/)).toBeInTheDocument();
    expect(mermaid.render).not.toHaveBeenCalled();
  });

  it("draws diagrams whose labels only mention addresses and functions", async () => {
    renderDiagram(
      'flowchart TD\n  A["GET https://api.example/v1<br/>build_url(x)"] --> B\n  style A fill:#fff',
    );

    expect(await screen.findByTestId("diagram")).toBeInTheDocument();
  });
});
