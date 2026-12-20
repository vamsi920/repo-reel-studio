import React from "react";
import type { ExtraProps } from "react-markdown";
import { code as defaultCode } from "./code";

// Mermaid is large; load it only when a reply actually contains a diagram so it
// stays out of the eager conversation chunk.
const LazyMermaidDiagram = React.lazy(() =>
  import("./mermaid-code-block").then((module) => ({
    default: module.MermaidDiagram,
  })),
);

/**
 * Markdown `code` renderer for chat messages: draws ```mermaid fences with the
 * same renderer the Knowledge pages use, showing the plain code block while
 * mermaid loads and when the source cannot be parsed. Every other language
 * goes to the default renderer.
 */
export function chatCode(
  props: React.ClassAttributes<HTMLElement> &
    React.HTMLAttributes<HTMLElement> &
    ExtraProps,
) {
  const { className, children } = props;
  const fallback = defaultCode(props);
  if (!/language-mermaid/.test(className || "")) return fallback;

  const source = String(children).replace(/\n$/, "").trim();
  if (!source) return fallback;

  return (
    <React.Suspense fallback={fallback}>
      <LazyMermaidDiagram source={source} fallback={fallback} />
    </React.Suspense>
  );
}
