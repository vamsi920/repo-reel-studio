/**
 * Things in a diagram that make the browser fetch a file while it is drawn:
 * image nodes (`@{ img: ... }`, also with an escaped key), HTML that loads or
 * styles, `url()` in a style statement, and CSS or `url()` in a directive.
 * Mermaid's strict mode allows all of them. Diagrams are written by a model,
 * so an address in one is refused like an image from another site.
 */
const LOADS_A_FILE = [
  /@\{[^}]*(?:\bimg\b|\\)/i,
  /<\s*(?:img|image|picture|source|video|audio|svg|iframe|object|embed|input|link|style)\b/i,
  /<[^>]*\bstyle\s*=/i,
  /(?:^|[;\n])\s*(?:style|classDef|linkStyle)\b[^;\n]*(?:url\s*\(|image-set|\\)/i,
  /themeCSS/i,
  /%%\{(?:(?!\}%%)[\s\S])*url\s*\(/i,
];

export function loadsAFile(source: string): boolean {
  return LOADS_A_FILE.some((pattern) => pattern.test(source));
}
