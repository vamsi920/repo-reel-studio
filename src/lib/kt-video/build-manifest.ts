/**
 * Deterministic, code-first KT (knowledge-transfer) video manifest builder.
 *
 * Every sentence and every on-screen highlight is derived from real file
 * content passed in — real symbols, real line numbers, real imports. Nothing
 * is invented or sent through an LLM. This mirrors the product rule from the
 * original reel-studio pipeline: the video must show the real codebase and
 * point at it accurately, or say nothing at all.
 */

const WORDS_PER_SECOND = 2.3;
const MIN_SCENE_SECONDS = 6;
const FPS = 30;

/**
 * A CodeGraph `lineRange` for a unit/symbol node routinely spans a whole
 * function or file, and ConceptPanel renders every line it is given. Past
 * this many lines the code card grows taller than the 1080px composition
 * and runs off frame under the narration bar, so a segment shows its first
 * lines and reports the range it actually renders.
 */
const MAX_CONCEPT_SEGMENT_LINES = 18;

/**
 * RepoTreePanel clips at a fixed height, so anything past this many rows
 * was previously dropped from the frame with nothing to say it happened.
 * The remainder is reported as an explicit overflow count instead.
 */
const MAX_TREE_FILES = 16;

/**
 * `CodePanel` (kt-video-composition.tsx) shows a fixed 22-line window that
 * starts 3 lines above the highlight's first line, so the highlight's own
 * last visible line is at most this many lines past its first line. A wider
 * highlight range was silently clipped by the window with nothing to say a
 * highlighted line never appeared on screen.
 */
const MAX_CODE_HIGHLIGHT_SPAN = 18;

const IGNORE_PATH =
  /(^|\/)(node_modules|dist|build|\.git|coverage|vendor|__pycache__|\.next|\.turbo|\.neodevex|\.neome|\.neotest)(\/|$)/i;
const NOISE_FILE =
  /(\.min\.|\.lock$|\.map$|package-lock\.json$|yarn\.lock$|pnpm-lock\.yaml$|\.snap$|\.d\.ts$)/i;
const TEST_FILE = /(\.|\/)(test|spec)\.|(^|\/)(tests?|__tests__)(\/|$)/i;

/**
 * Unlike every other language handled below, C/C++ has no leading keyword
 * (`fn`/`func`/`fun`/`def`/`function`) on an ordinary function definition —
 * it's just `returnType name(args) {`. Without this fallback, a plain .c/.h
 * file (real logic, no wrapping class/struct) produced zero symbols, so
 * `pickPrimary` always returned null and the walkthrough narrated it as
 * "mostly declarative content" even when it was a real function doing real
 * work. Requires a return-type-ish prefix before the name (so a bare macro
 * call like `FOO(x)` at the start of a line doesn't match) and the first
 * word is checked separately against `C_CONTROL_KEYWORDS` (so
 * `return foo(x);` / `if (x) {` / `while (x) {` aren't mistaken for a
 * definition of "foo"/"if"/"while").
 */
const C_STYLE_FUNCTION_RE =
  /^[A-Za-z_][\w:<>,*&\s]*[\s*&:]([A-Za-z_]\w*)\s*\(([^;{}]*)\)\s*(?:const\s*)?[{;]/;
const C_CONTROL_KEYWORDS = new Set([
  "if",
  "for",
  "while",
  "switch",
  "catch",
  "return",
  "else",
  "do",
  "sizeof",
  "typedef",
  "using",
  "namespace",
  "template",
  "static_assert",
  "new",
  "delete",
]);

const SOURCE_EXT = new Set([
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "py",
  "go",
  "rs",
  "java",
  "rb",
  "php",
  "cs",
  "kt",
  "swift",
  "scala",
  "c",
  "cc",
  "cpp",
  "h",
  "hpp",
  "vue",
  "svelte",
]);

const ENTRY_HINTS = [
  "src/main",
  "src/index",
  "src/app",
  "main.",
  "index.",
  "app.",
  "server.",
  "cli.",
  "__main__",
  "manage.py",
];

const extOf = (path: string): string =>
  path.split(".").pop()?.toLowerCase() || "";
const baseName = (path: string): string => path.split("/").pop() || path;
const nameNoExt = (path: string): string =>
  baseName(path).replace(/\.[a-z]+$/i, "");
const normalize = (p: string): string =>
  p.replace(/^\.\/+/, "").replace(/^\/+/, "");
const isSourceFile = (path: string): boolean =>
  SOURCE_EXT.has(extOf(path)) || /readme/i.test(baseName(path));

export interface FileSymbol {
  name: string;
  line: number;
  kind:
    | "function"
    | "class"
    | "component"
    | "interface"
    | "type"
    | "const"
    | "default";
  exported: boolean;
}

export interface KtSourceRef {
  file_path: string;
  start_line: number;
  end_line: number;
  symbol_name?: string;
}

export interface KtSentence {
  sentence: string;
  source_refs: KtSourceRef[];
  on_screen_focus: string[];
}

export type KtSceneType =
  | "intro"
  | "concept"
  | "architecture"
  | "code"
  | "flow"
  | "diagram"
  | "repo-tree"
  | "recap";

export interface KtScene {
  id: number;
  /** Which sub-component renders this scene. Defaults are set by the
   * builders below; existing conversation-scoped call sites that only ever
   * produced "intro"/"code"/"recap" scenes are unaffected. */
  type: KtSceneType;
  file_path: string | null;
  title: string;
  code: string;
  highlight_lines: [number, number];
  narration_text: string;
  sentences: KtSentence[];
  focus_symbols: string[];
  durationInFrames: number;
  startFrame: number;
  endFrame: number;
  /** Raw Mermaid source for "architecture"/"flow"/"diagram" scenes — the
   * real diagram DeepWiki generated, pre-rendered to SVG once at manifest
   * build time (see kt-video-composition.tsx), never regenerated by an LLM. */
  mermaid?: string;
  /** File paths for "repo-tree" scenes. */
  tree_files?: string[];
  /** How many in-scope files a "repo-tree" scene has beyond `tree_files`,
   * so the frame can say so instead of silently clipping them. */
  tree_overflow?: number;
  /** Multi-file call-chain steps for "concept" scenes — a real cross-file
   * flow walked from CodeGraph's cached dependency/usedBy edges, each step
   * a real file/line-range/symbol, never invented. */
  segments?: KtConceptSegment[];
}

export interface KtConceptSegment {
  file_path: string;
  start_line: number;
  end_line: number;
  symbol?: string;
  code: string;
}

export interface KtManifest {
  repo_name: string;
  scenes: KtScene[];
  totalFrames: number;
  fps: number;
  repo_files: string[];
}

/** Approximate import in-degree across the provided file set (no repo graph needed). */
function computeInDegree(
  fileContents: Record<string, string>,
): Map<string, number> {
  const paths = Object.keys(fileContents).map(normalize);
  const byNormalized = new Set(paths);
  const inDegree = new Map<string, number>();

  const resolveRelative = (fromPath: string, spec: string): string | null => {
    const fromDir = fromPath.split("/").slice(0, -1).join("/");
    const parts = (fromDir ? `${fromDir}/${spec}` : spec).split("/");
    const stack: string[] = [];
    for (const part of parts) {
      if (part === "." || part === "") continue;
      if (part === "..") stack.pop();
      else stack.push(part);
    }
    const guess = stack.join("/");
    const candidates = [
      guess,
      `${guess}.ts`,
      `${guess}.tsx`,
      `${guess}.js`,
      `${guess}.jsx`,
      `${guess}/index.ts`,
      `${guess}/index.tsx`,
      `${guess}/index.js`,
      `${guess}.py`,
      `${guess}.go`,
    ];
    return candidates.find((c) => byNormalized.has(c)) || null;
  };

  for (const [rawPath, content] of Object.entries(fileContents)) {
    const fromPath = normalize(rawPath);
    const importRe =
      /(?:import\s.+?from\s+|require\(|from\s+)['"]([^'"]+)['"]/g;
    let m: RegExpExecArray | null;
    while ((m = importRe.exec(content)) !== null) {
      const spec = m[1];
      if (!spec.startsWith(".")) continue;
      const target = resolveRelative(fromPath, spec);
      if (target) inDegree.set(target, (inDegree.get(target) || 0) + 1);
    }
  }
  return inDegree;
}

/** The part of {@link isFileSceneEligible} known before a file is read. */
export const isScenePath = (path: string): boolean => {
  const n = normalize(path);
  return !IGNORE_PATH.test(n) && !NOISE_FILE.test(n) && isSourceFile(n);
};

/**
 * A file passes this exact filter iff `rankFiles` can turn it into a code
 * scene. Callers that let a user hand-pick files (rather than going through
 * `rankFiles`) must run selected paths through this too, or a file that
 * looks selected can silently get no scene in the built video.
 */
export const isFileSceneEligible = (path: string, content: string): boolean =>
  isScenePath(path) && content.trim().length >= 40;

function rankFiles(
  fileContents: Record<string, string>,
  limit: number,
): string[] {
  const inDegree = computeInDegree(fileContents);

  const candidates = Object.keys(fileContents).filter((p) =>
    isFileSceneEligible(p, fileContents[p] || ""),
  );

  const score = (path: string): number => {
    const n = normalize(path);
    const lower = n.toLowerCase();
    let s = 0;
    s += (inDegree.get(n) || 0) * 2;
    if (ENTRY_HINTS.some((h) => lower.includes(h))) s += 5;
    if (lower.startsWith("src/")) s += 2;
    const lines = (fileContents[path].match(/\n/g)?.length || 0) + 1;
    s += Math.min(lines / 40, 4);
    if (TEST_FILE.test(n)) s -= 6;
    if (/readme/i.test(baseName(n))) s += 3;
    if (/\.(json|ya?ml|css|scss|md)$/i.test(n) && !/readme/i.test(baseName(n)))
      s -= 3;
    return s;
  };

  return candidates
    .map((p) => ({ p, s: score(p) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, limit)
    .map((x) => x.p);
}

/** A line that is only a comment (`#[...]` is a Rust attribute). The C-like
 * patterns match anywhere in a line, so prose would yield symbols. */
const COMMENT_LINE_RE = /^(?:\/\/|\/\*|\*|#(?!\[))/;

export function extractSymbols(path: string, content: string): FileSymbol[] {
  const lines = content.split("\n");
  const ext = extOf(path);
  const symbols: FileSymbol[] = [];
  const push = (s: FileSymbol) => {
    if (s.name && s.name.length >= 2) symbols.push(s);
  };

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    const ln = i + 1;
    let m: RegExpMatchArray | null;

    if (
      ["ts", "tsx", "js", "jsx", "mjs", "cjs", "vue", "svelte"].includes(ext)
    ) {
      if (
        (m = trimmed.match(
          /^export\s+default\s+(?:async\s+)?function\s+([A-Za-z0-9_]+)/,
        ))
      ) {
        push({ name: m[1], line: ln, kind: "default", exported: true });
      } else if (
        (m = trimmed.match(/^export\s+default\s+class\s+([A-Za-z0-9_]+)/))
      ) {
        push({ name: m[1], line: ln, kind: "default", exported: true });
      } else if (
        (m = trimmed.match(/^export\s+(?:async\s+)?function\s+([A-Za-z0-9_]+)/))
      ) {
        push({ name: m[1], line: ln, kind: "function", exported: true });
      } else if ((m = trimmed.match(/^export\s+class\s+([A-Za-z0-9_]+)/))) {
        push({ name: m[1], line: ln, kind: "class", exported: true });
      } else if ((m = trimmed.match(/^export\s+interface\s+([A-Za-z0-9_]+)/))) {
        push({ name: m[1], line: ln, kind: "interface", exported: true });
      } else if ((m = trimmed.match(/^export\s+type\s+([A-Za-z0-9_]+)/))) {
        push({ name: m[1], line: ln, kind: "type", exported: true });
      } else if (
        (m = trimmed.match(/^export\s+const\s+([A-Za-z0-9_]+)\s*[=:]/))
      ) {
        push({
          name: m[1],
          line: ln,
          kind: /^[A-Z]/.test(m[1]) ? "component" : "const",
          exported: true,
        });
      } else if (
        (m = trimmed.match(/^(?:async\s+)?function\s+([A-Za-z0-9_]+)/))
      ) {
        push({ name: m[1], line: ln, kind: "function", exported: false });
      } else if ((m = trimmed.match(/^class\s+([A-Za-z0-9_]+)/))) {
        push({ name: m[1], line: ln, kind: "class", exported: false });
      }
    } else if (ext === "py") {
      if ((m = trimmed.match(/^(?:async\s+)?def\s+([A-Za-z0-9_]+)/))) {
        push({
          name: m[1],
          line: ln,
          kind: "function",
          exported: !trimmed.startsWith("_"),
        });
      } else if ((m = trimmed.match(/^class\s+([A-Za-z0-9_]+)/))) {
        push({ name: m[1], line: ln, kind: "class", exported: true });
      }
    } else if (ext === "go") {
      if ((m = trimmed.match(/^func\s+(?:\([^)]*\)\s*)?([A-Za-z0-9_]+)/))) {
        push({
          name: m[1],
          line: ln,
          kind: "function",
          exported: /^[A-Z]/.test(m[1]),
        });
      }
    } else if (
      [
        "rs",
        "java",
        "cs",
        "kt",
        "swift",
        "scala",
        "rb",
        "php",
        "c",
        "cc",
        "cpp",
        "h",
        "hpp",
      ].includes(ext) &&
      !COMMENT_LINE_RE.test(trimmed)
    ) {
      if (
        (m = trimmed.match(
          // Kotlin's function keyword is `fun`, not `fn`/`func` — without it
          // here, every Kotlin file's functions were silently invisible to
          // `pickPrimary`, so a Kotlin file's "heart of this file" narration
          // fell back to the generic no-symbols case even when it plainly
          // had one.
          /(?:pub\s+|public\s+|private\s+)?(?:async\s+)?(?:fn|func|fun|def|function)\s+([A-Za-z0-9_]+)/,
        ))
      ) {
        push({ name: m[1], line: ln, kind: "function", exported: true });
      } else if (
        (m = trimmed.match(
          /(?:pub\s+|public\s+)?(?:class|struct|interface|trait|enum)\s+([A-Za-z0-9_]+)/,
        ))
      ) {
        push({ name: m[1], line: ln, kind: "class", exported: true });
      } else if (
        ["c", "cc", "cpp", "h", "hpp"].includes(ext) &&
        !C_CONTROL_KEYWORDS.has(trimmed.match(/^[A-Za-z_]\w*/)?.[0] ?? "") &&
        (m = trimmed.match(C_STYLE_FUNCTION_RE))
      ) {
        push({ name: m[1], line: ln, kind: "function", exported: true });
      }
    }
  }
  return symbols;
}

function extractImports(content: string, max = 5): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const re =
    /(?:import\s.+?from\s+|require\(\s*|from\s+|use\s+)['"]([^'"]+)['"]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null && out.length < max) {
    const spec = m[1];
    const label = spec.startsWith(".")
      ? baseName(spec).replace(/\.[a-z]+$/i, "")
      : spec.replace(/^@[^/]+\//, "").split("/")[0];
    if (label && !seen.has(label)) {
      seen.add(label);
      out.push(label);
    }
  }
  return out;
}

function roleForPath(path: string): string {
  const l = normalize(path).toLowerCase();
  if (/readme/i.test(baseName(l)))
    return "the project's front door — its README";
  if (/(^|\/)(pages|views|screens|routes)(\/|$)|page\.|route\./.test(l))
    return "a page that users actually land on";
  if (/context/.test(l)) return "state shared across the app via context";
  // The directory half of this check must run against the full path (`l`) —
  // `baseName` strips every directory, so `(^|\/)hooks?(\/|$)` could only
  // ever match a file literally named "hooks"/"hook" with no extension, and
  // a real `src/hooks/*.ts` file always fell through to "core module". The
  // filename half stays on `baseName` but also needs to catch this repo's
  // actual kebab-case hook convention (`use-conversation-history.ts`), not
  // just camelCase `useFoo` — `\buse[A-Z]` alone never matches a name where
  // "use" is followed by a hyphen.
  if (/(^|\/)hooks?(\/|$)/.test(l) || /^use[A-Z-]/.test(baseName(path)))
    return "a reusable hook";
  if (/component/.test(l) || extOf(l) === "tsx" || extOf(l) === "jsx")
    return "a UI component";
  if (/(store|reducer|slice|redux|zustand)/.test(l))
    return "the state-management layer";
  if (/(route|controller|endpoint|api|handler|server)/.test(l))
    return "a backend entry point handling requests";
  if (/(service|client|provider)/.test(l))
    return "a service module that talks to the outside world";
  if (/(model|schema|entity|types?)/.test(l))
    return "where the core data shapes are defined";
  if (/(util|helper|lib|common)/.test(l))
    return "a shared utility module the rest of the code leans on";
  if (/(config|setup|env)/.test(l))
    return "configuration that wires the project together";
  if (/main\.|index\.|app\.|__main__|cli\./.test(l))
    return "an entry point where execution begins";
  return "a core module in this codebase";
}

const kindWord = (k: FileSymbol["kind"]): string => {
  switch (k) {
    case "component":
      return "component";
    case "class":
      return "class";
    case "interface":
      return "interface";
    case "type":
      return "type";
    case "default":
      return "main export";
    case "const":
      return "value";
    default:
      return "function";
  }
};

const joinHuman = (items: string[]): string => {
  if (items.length === 0) return "";
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
};

/**
 * A class whose body (by indentation, everything more indented than the
 * `class` line itself) is nothing but a docstring/comment and a bare
 * `pass`/`...`/`NotImplemented` stub has no real logic in it, so it should
 * never outrank a symbol that actually does something just because it comes
 * first in the file.
 */
function isTrivialClassBody(symbol: FileSymbol, lines: string[]): boolean {
  const declIdx = symbol.line - 1;
  // `extractSymbols` collapses both `export default class Foo {}` and
  // `export default function foo() {}` into `kind: "default"`, discarding
  // which one it actually was. Without re-checking the declaration line
  // itself here, a trivial default-exported class body (a marker class, a DI
  // token, an empty stub) would never be recognized as a class at all, let
  // alone a trivial one, and would always win `pickPrimary` over a real
  // default-exported function it happened to precede.
  const isClassDecl =
    symbol.kind === "class" ||
    (symbol.kind === "default" &&
      /\bclass\s+[A-Za-z0-9_]+/.test(lines[declIdx] ?? ""));
  if (!isClassDecl) return false;
  const declIndent = lines[declIdx]?.match(/^\s*/)?.[0].length ?? 0;
  let sawMember = false;
  let inDocstring = false;
  let docQuote = "";
  for (let i = declIdx + 1; i < lines.length; i += 1) {
    const raw = lines[i];
    const line = raw.trim();
    if (!line) continue;
    const lineIndent = raw.match(/^\s*/)?.[0].length ?? 0;
    if (!inDocstring && lineIndent <= declIndent) break;
    if (inDocstring) {
      if (line.includes(docQuote)) inDocstring = false;
      continue;
    }
    if (/^('''|""")/.test(line)) {
      docQuote = line.slice(0, 3);
      if (!line.slice(3).includes(docQuote)) inDocstring = true;
      continue;
    }
    if (/^(#|\/\/|\*\/?|\/\*)/.test(line)) continue;
    if (/^(pass|\.\.\.|NotImplemented)[,;]?$/.test(line)) continue;
    if (/^[{}();]*$/.test(line)) continue;
    sawMember = true;
    break;
  }
  return !sawMember;
}

function pickPrimary(
  symbols: FileSymbol[],
  lines: string[],
): FileSymbol | null {
  if (symbols.length === 0) return null;
  const def = symbols.find((s) => s.kind === "default");
  if (def && !isTrivialClassBody(def, lines)) return def;
  const exported = symbols.filter((s) => s.exported);
  const pool = exported.length ? exported : symbols;
  const meaty = pool.filter((s) =>
    ["function", "component", "class", "default"].includes(s.kind),
  );
  const substantial = meaty.find((s) => !isTrivialClassBody(s, lines));
  return substantial || meaty[0] || pool[0];
}

/**
 * `nameNoExt` discards the directory entirely, so two ranked files that
 * share a basename (very common in real repos — index.ts, types.ts,
 * utils.ts recur across almost every directory) ended up with the exact
 * same `scene.title`. That corrupted the on-screen file badge (both scenes
 * showed the same label) and the recap narration ("...core files: index and
 * index."), with no way to tell the files apart. Give a colliding group just
 * enough parent-directory context to be unique, falling back to the real
 * filename (with extension) for the rare case where even that doesn't
 * distinguish them (same directory, same name, different extension).
 */
function disambiguateSceneTitles(scenes: KtScene[]): void {
  const groups = new Map<string, KtScene[]>();
  for (const scene of scenes) {
    if (!scene.file_path) continue;
    const group = groups.get(scene.title);
    if (group) group.push(scene);
    else groups.set(scene.title, [scene]);
  }

  for (const group of groups.values()) {
    if (group.length <= 1) continue;
    const dirsOf = (s: KtScene) =>
      normalize(s.file_path as string)
        .split("/")
        .filter(Boolean)
        .slice(0, -1);
    const maxDepth = Math.max(...group.map((s) => dirsOf(s).length));

    const labelAt = (take: number) =>
      group.map((s) => [...dirsOf(s).slice(-take), s.title].join("/"));

    let take = 1;
    let labels = labelAt(take);
    while (take <= maxDepth && new Set(labels).size < labels.length) {
      take += 1;
      labels = labelAt(take);
    }

    const labelCounts = new Map<string, number>();
    labels.forEach((label) =>
      labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1),
    );
    for (let i = 0; i < group.length; i += 1) {
      const target = group[i];
      target.title =
        (labelCounts.get(labels[i]) ?? 0) > 1
          ? baseName(target.file_path as string)
          : labels[i];
    }
  }
}

function buildCodeScene(id: number, path: string, content: string): KtScene {
  const lines = content.split("\n");
  const lineCount = lines.length;
  const file = baseName(path);
  const title = nameNoExt(path);
  const role = roleForPath(path);
  const symbols = extractSymbols(path, content);
  const imports = extractImports(content);
  const primary = pickPrimary(symbols, lines);

  const refTo = (start: number, end: number, symbol?: string): KtSourceRef => ({
    file_path: path,
    start_line: Math.max(1, start),
    end_line: Math.min(lineCount, Math.max(start, end)),
    symbol_name: symbol,
  });

  const sentences: KtSentence[] = [];
  const focus: string[] = [];

  sentences.push({
    sentence: `Let's open ${title}. This is ${role}.`,
    source_refs: [refTo(1, Math.min(lineCount, 12))],
    on_screen_focus: [file],
  });

  if (imports.length) {
    sentences.push({
      sentence: `Right at the top it pulls in ${joinHuman(imports)}, so it builds directly on ${imports.length > 1 ? "those pieces" : "that piece"} rather than reinventing them.`,
      source_refs: [refTo(1, Math.min(lineCount, 15))],
      on_screen_focus: imports.slice(0, 3),
    });
  }

  let highlight: [number, number] = [1, Math.min(lineCount, 16)];

  if (primary) {
    focus.push(primary.name);
    const next = symbols
      .filter((s) => s.line > primary.line)
      .sort((a, b) => a.line - b.line)[0];
    const blockEnd = next
      ? Math.min(next.line - 1, primary.line + MAX_CODE_HIGHLIGHT_SPAN)
      : Math.min(lineCount, primary.line + MAX_CODE_HIGHLIGHT_SPAN);
    highlight = [primary.line, blockEnd];

    sentences.push({
      sentence: `The heart of this file is ${primary.name}, the ${kindWord(primary.kind)} starting on line ${primary.line}. That's the part doing the real work here.`,
      source_refs: [refTo(primary.line, blockEnd, primary.name)],
      on_screen_focus: [primary.name],
    });

    const others = symbols.filter((s) => s.name !== primary.name && s.exported);
    if (others.length) {
      const secondary = others.slice(0, 3).map((s) => s.name);
      secondary.forEach((n) => focus.push(n));
      const second = others[0];
      sentences.push({
        sentence: `It also exposes ${joinHuman(secondary)}, which is how the rest of the codebase reaches into this module.`,
        source_refs: [
          refTo(second.line, Math.min(lineCount, second.line + 8), second.name),
        ],
        on_screen_focus: secondary,
      });
    } else {
      sentences.push({
        sentence: `Everything else in the file exists to support ${primary.name}, so once you understand it, you understand this file.`,
        source_refs: [refTo(highlight[0], highlight[1], primary.name)],
        on_screen_focus: [primary.name],
      });
    }
  } else {
    sentences.push({
      sentence: `This file is mostly ${/\.(json|ya?ml)$/i.test(path) ? "configuration data" : "declarative content"}, and these top lines are the part worth knowing.`,
      source_refs: [refTo(1, Math.min(lineCount, 20))],
      on_screen_focus: [file],
    });
  }

  const narration_text = sentences.map((s) => s.sentence).join(" ");
  const words = narration_text.trim().split(/\s+/).filter(Boolean).length;
  const duration_seconds = Math.max(
    MIN_SCENE_SECONDS,
    Math.ceil(words / WORDS_PER_SECOND) + 2,
  );

  return {
    id,
    type: "code",
    file_path: path,
    title,
    code: content,
    highlight_lines: highlight,
    narration_text,
    sentences,
    focus_symbols: Array.from(new Set(focus)).slice(0, 6),
    durationInFrames: Math.round(duration_seconds * FPS),
    startFrame: 0,
    endFrame: 0,
  };
}

function detectTech(fileContents: Record<string, string>): string[] {
  const exts = new Set(Object.keys(fileContents).map(extOf));
  const tech: string[] = [];
  if (exts.has("tsx") || exts.has("jsx")) tech.push("React");
  if (exts.has("ts") || exts.has("tsx")) tech.push("TypeScript");
  else if (exts.has("js") || exts.has("jsx") || exts.has("mjs"))
    tech.push("JavaScript");
  if (exts.has("py")) tech.push("Python");
  if (exts.has("go")) tech.push("Go");
  if (exts.has("rs")) tech.push("Rust");
  return Array.from(new Set(tech));
}

function buildIntroScene(
  id: number,
  repoName: string,
  fileContents: Record<string, string>,
  rankedFiles: string[],
): KtScene {
  const openerPath =
    rankedFiles.find((p) => /readme/i.test(baseName(p))) ||
    rankedFiles.find((p) =>
      ENTRY_HINTS.some((h) => normalize(p).toLowerCase().includes(h)),
    ) ||
    rankedFiles[0];
  const content = fileContents[openerPath] || "";
  const lineCount = content.split("\n").length || 1;
  const tech = detectTech(fileContents);
  // `fileContents` is every non-empty file handed to `buildKtManifest`, but
  // only `rankedFiles` actually gets a code scene (capped at `maxCodeScenes`,
  // default 8) — counting the former overstates what the walkthrough shows
  // on any repo with more source files than the cap, which is the common
  // case.
  const totalFiles = rankedFiles.length;

  const ref: KtSourceRef = {
    file_path: openerPath,
    start_line: 1,
    end_line: Math.min(lineCount, 20),
  };

  const sentences: KtSentence[] = [
    {
      sentence: `Welcome — let's walk through ${repoName} together.`,
      source_refs: [ref],
      on_screen_focus: [baseName(openerPath)],
    },
    {
      sentence: tech.length
        ? `It's built with ${joinHuman(tech)}, and this walkthrough covers ${totalFiles} file${totalFiles === 1 ? "" : "s"}.`
        : `This walkthrough covers ${totalFiles} file${totalFiles === 1 ? "" : "s"}, focusing on the ones that matter most.`,
      source_refs: [ref],
      on_screen_focus: [],
    },
  ];

  const narration_text = sentences.map((s) => s.sentence).join(" ");
  const words = narration_text.trim().split(/\s+/).filter(Boolean).length;
  const duration_seconds = Math.max(
    MIN_SCENE_SECONDS,
    Math.ceil(words / WORDS_PER_SECOND) + 2,
  );

  return {
    id,
    type: "intro",
    file_path: openerPath,
    title: repoName,
    code: content,
    highlight_lines: [1, Math.min(lineCount, 12)],
    narration_text,
    sentences,
    focus_symbols: [],
    durationInFrames: Math.round(duration_seconds * FPS),
    startFrame: 0,
    endFrame: 0,
  };
}

/**
 * Closing recap scene — grounded only in symbols/files the walkthrough
 * actually covered (pulled from the already-built code scenes), never
 * inventing anything new. Skipped when there's nothing real to recap.
 */
function buildSummaryScene(
  id: number,
  repoName: string,
  codeScenes: KtScene[],
): KtScene | null {
  if (!codeScenes.length) return null;

  const fileNames = codeScenes.map((s) => s.title);
  const allSymbols = Array.from(
    new Set(codeScenes.flatMap((s) => s.focus_symbols)),
  ).slice(0, 6);
  const last = codeScenes[codeScenes.length - 1];

  const sentences: KtSentence[] = [
    {
      sentence: `That covers ${repoName}'s core files: ${joinHuman(fileNames)}.`,
      source_refs: codeScenes.map((s) => ({
        file_path: s.file_path ?? s.title,
        start_line: s.highlight_lines[0],
        end_line: s.highlight_lines[1],
      })),
      on_screen_focus: fileNames,
    },
  ];

  if (allSymbols.length) {
    sentences.push({
      sentence: `The parts worth remembering are ${joinHuman(allSymbols)} — start there next time you're back in this code.`,
      source_refs: [
        {
          file_path: last.file_path ?? last.title,
          start_line: last.highlight_lines[0],
          end_line: last.highlight_lines[1],
        },
      ],
      on_screen_focus: allSymbols,
    });
  }

  const narration_text = sentences.map((s) => s.sentence).join(" ");
  const words = narration_text.trim().split(/\s+/).filter(Boolean).length;
  const duration_seconds = Math.max(
    MIN_SCENE_SECONDS,
    Math.ceil(words / WORDS_PER_SECOND) + 2,
  );

  return {
    id,
    type: "recap",
    file_path: null,
    title: "Recap",
    code: fileNames.map((f) => `✓ ${f}`).join("\n"),
    highlight_lines: [1, fileNames.length],
    narration_text,
    sentences,
    focus_symbols: allSymbols,
    durationInFrames: Math.round(duration_seconds * FPS),
    startFrame: 0,
    endFrame: 0,
  };
}

/**
 * Builds a deterministic KT-video manifest from real file contents.
 * `fileContents` maps a repo-relative path to its full text content.
 * `maxCodeScenes` caps the per-file code scenes only — the intro and recap
 * scenes are added on top, the same way `buildKtManifestFromKnowledgePage`
 * counts — so a caller that lets the user pick N files and passes N gets a
 * scene for every one of them.
 */
export function buildKtManifest(
  repoName: string,
  fileContents: Record<string, string>,
  maxCodeScenes = 8,
  includeSummary = true,
): KtManifest {
  const entries = Object.entries(fileContents).filter(
    ([, c]) => c.trim().length > 0,
  );
  const asRecord = Object.fromEntries(entries);
  const ranked = rankFiles(asRecord, Math.max(1, maxCodeScenes));

  const scenes: KtScene[] = [];
  let id = 0;

  if (ranked.length) {
    scenes.push(buildIntroScene(id, repoName, asRecord, ranked));
    id += 1;
  }

  const codeScenes: KtScene[] = [];
  for (const path of ranked) {
    const scene = buildCodeScene(id, path, asRecord[path]);
    scenes.push(scene);
    codeScenes.push(scene);
    id += 1;
  }
  disambiguateSceneTitles(codeScenes);

  if (includeSummary) {
    const summary = buildSummaryScene(id, repoName, codeScenes);
    if (summary) {
      scenes.push(summary);
      id += 1;
    }
  }

  let cursor = 0;
  for (const scene of scenes) {
    scene.startFrame = cursor;
    cursor += scene.durationInFrames;
    scene.endFrame = cursor;
  }

  return {
    repo_name: repoName,
    scenes,
    totalFrames: Math.max(1, cursor),
    fps: FPS,
    repo_files: Object.keys(fileContents),
  };
}

// ---------------------------------------------------------------------------
// KnowledgePage-driven manifest — builds on a DeepWiki-normalized page
// instead of hand-picked conversation files. Still fully deterministic: no
// LLM call in this path. See src/lib/knowledge/knowledge-engine.ts for the
// KnowledgePage/RepositorySnapshot/KnowledgeDiagram shapes.
// ---------------------------------------------------------------------------

interface KtKnowledgeDiagram {
  id: string;
  type: "architecture" | "dependency" | "flow" | "sequence" | "other";
  mermaid: string;
}

interface KtKnowledgePage {
  id: string;
  title: string;
  description: string;
  relevantFiles: { path: string }[];
  diagrams: KtKnowledgeDiagram[];
}

function buildKnowledgeIntroScene(id: number, page: KtKnowledgePage): KtScene {
  const sentence: KtSentence = {
    sentence: page.description || `Let's walk through ${page.title}.`,
    source_refs: [],
    on_screen_focus: [],
  };
  const narration_text = sentence.sentence;
  const words = narration_text.trim().split(/\s+/).filter(Boolean).length;
  const duration_seconds = Math.max(
    MIN_SCENE_SECONDS,
    Math.ceil(words / WORDS_PER_SECOND) + 2,
  );

  return {
    id,
    type: "intro",
    file_path: null,
    title: page.title,
    code: "",
    highlight_lines: [1, 1],
    narration_text,
    sentences: [sentence],
    focus_symbols: [],
    durationInFrames: Math.round(duration_seconds * FPS),
    startFrame: 0,
    endFrame: 0,
  };
}

const DIAGRAM_SCENE_TYPE: Record<KtKnowledgeDiagram["type"], KtSceneType> = {
  architecture: "architecture",
  dependency: "architecture",
  flow: "flow",
  sequence: "flow",
  other: "diagram",
};

function buildDiagramScene(
  id: number,
  pageTitle: string,
  diagram: KtKnowledgeDiagram,
): KtScene {
  const sentence: KtSentence = {
    sentence: `Here's the real ${diagram.type} diagram for ${pageTitle}, generated from the actual codebase.`,
    source_refs: [],
    on_screen_focus: [],
  };
  const narration_text = sentence.sentence;
  const words = narration_text.trim().split(/\s+/).filter(Boolean).length;
  const duration_seconds = Math.max(
    MIN_SCENE_SECONDS,
    Math.ceil(words / WORDS_PER_SECOND) + 2,
  );

  return {
    id,
    type: DIAGRAM_SCENE_TYPE[diagram.type],
    file_path: null,
    title: pageTitle,
    code: "",
    highlight_lines: [1, 1],
    narration_text,
    sentences: [sentence],
    focus_symbols: [],
    durationInFrames: Math.round(duration_seconds * FPS),
    startFrame: 0,
    endFrame: 0,
    mermaid: diagram.mermaid,
  };
}

function buildRepoTreeScene(
  id: number,
  pageTitle: string,
  repoFiles: string[],
): KtScene | null {
  if (!repoFiles.length) return null;
  const shown = repoFiles.slice(0, MAX_TREE_FILES);
  const overflow = repoFiles.length - shown.length;
  const sentence: KtSentence = {
    sentence: `Here's where ${pageTitle} lives in the repo — ${repoFiles.length} file${repoFiles.length === 1 ? "" : "s"} in scope.`,
    source_refs: [],
    on_screen_focus: shown.slice(0, 6),
  };
  const narration_text = sentence.sentence;
  const words = narration_text.trim().split(/\s+/).filter(Boolean).length;
  const duration_seconds = Math.max(
    MIN_SCENE_SECONDS,
    Math.ceil(words / WORDS_PER_SECOND) + 2,
  );

  return {
    id,
    type: "repo-tree",
    file_path: null,
    title: pageTitle,
    code: "",
    highlight_lines: [1, 1],
    narration_text,
    sentences: [sentence],
    focus_symbols: [],
    durationInFrames: Math.round(duration_seconds * FPS),
    startFrame: 0,
    endFrame: 0,
    tree_files: shown,
    tree_overflow: overflow > 0 ? overflow : undefined,
  };
}

export interface KtConceptHop {
  path: string;
  startLine: number;
  endLine: number;
  symbol?: string;
}

/**
 * A real multi-file call-chain walkthrough — each `hop` is a real file/line
 * range/symbol from a cross-file dependency/usedBy edge the CodeGraph
 * analyzer actually detected (see kt-page.tsx's cached-handle lookup).
 * Purely deterministic like every other scene builder here: it renders the
 * hops it's given, it never discovers or invents the chain itself.
 */
function buildConceptScene(
  id: number,
  pageTitle: string,
  hops: KtConceptHop[],
  fileContents: Record<string, string>,
): KtScene | null {
  const segments: KtConceptSegment[] = hops
    .map((hop): KtConceptSegment | null => {
      const content = fileContents[hop.path];
      if (!content) return null;
      const lines = content.split("\n");
      const start = Math.max(1, hop.startLine);
      const end = Math.min(lines.length, Math.max(start, hop.endLine));
      // Report the range that is actually rendered, so the on-screen line
      // numbers and the scene's citation stay the same real range.
      const shownEnd = Math.min(end, start + MAX_CONCEPT_SEGMENT_LINES - 1);
      return {
        file_path: hop.path,
        start_line: start,
        end_line: shownEnd,
        symbol: hop.symbol,
        code: lines.slice(start - 1, shownEnd).join("\n"),
      };
    })
    .filter((s): s is KtConceptSegment => s !== null);

  if (segments.length < 2) return null;

  const sentences: KtSentence[] = segments.map((seg, i) => {
    const who = seg.symbol ?? baseName(seg.file_path);
    const sentence =
      i === 0
        ? `Follow the flow starting at ${who} in ${baseName(seg.file_path)}.`
        : i === segments.length - 1
          ? `...which leads to ${who} in ${baseName(seg.file_path)} — the last real step in this chain.`
          : `...which calls into ${who}, in ${baseName(seg.file_path)}.`;
    return {
      sentence,
      source_refs: [
        {
          file_path: seg.file_path,
          start_line: seg.start_line,
          end_line: seg.end_line,
          symbol_name: seg.symbol,
        },
      ],
      on_screen_focus: seg.symbol ? [seg.symbol] : [],
    };
  });

  const narration_text = sentences.map((s) => s.sentence).join(" ");
  const words = narration_text.trim().split(/\s+/).filter(Boolean).length;
  const duration_seconds = Math.max(
    MIN_SCENE_SECONDS * segments.length,
    Math.ceil(words / WORDS_PER_SECOND) + 2 * segments.length,
  );

  return {
    id,
    type: "concept",
    file_path: segments[0].file_path,
    title: `${pageTitle}: real flow`,
    code: segments[0].code,
    // Unlike every other scene type, `code` here is already just the
    // windowed hop excerpt, not the full file — so `highlight_lines` must
    // index into that excerpt (1..line count), not the hop's absolute file
    // line numbers. Using the absolute numbers made every downstream
    // consumer that windows `code` by `highlight_lines` (narrate-manifest's
    // excerptFor) slice past the excerpt's own length and come back empty
    // for any hop that doesn't start on line 1 of its file.
    highlight_lines: [1, segments[0].code.split("\n").length],
    narration_text,
    sentences,
    focus_symbols: segments
      .map((s) => s.symbol)
      .filter((s): s is string => Boolean(s)),
    durationInFrames: Math.round(duration_seconds * FPS),
    startFrame: 0,
    endFrame: 0,
    segments,
  };
}

/**
 * Builds a deterministic KT-video manifest from a DeepWiki-normalized
 * KnowledgePage instead of hand-picked conversation files. No LLM call —
 * reuses the same real-file/real-symbol extraction as buildKtManifest, just
 * scoped to the page's relevantFiles, and renders the page's real Mermaid
 * diagrams (never re-generating them) as their own scenes.
 *
 * `fileContents` must already contain the real text of every path in
 * `page.relevantFiles` (the caller resolves these from the same repository
 * snapshot DeepWiki analyzed — see kt-page.tsx). `repoFiles` is the full
 * file list shown in an optional repo-tree scene.
 */
export function buildKtManifestFromKnowledgePage(
  page: KtKnowledgePage,
  fileContents: Record<string, string>,
  repoFiles: string[] = [],
  maxCodeScenes = 5,
  conceptHops: KtConceptHop[] = [],
): KtManifest {
  const scenes: KtScene[] = [];
  let id = 0;

  scenes.push(buildKnowledgeIntroScene(id, page));
  id += 1;

  for (const diagram of page.diagrams) {
    scenes.push(buildDiagramScene(id, page.title, diagram));
    id += 1;
  }

  if (!page.diagrams.length) {
    const treeScene = buildRepoTreeScene(id, page.title, repoFiles);
    if (treeScene) {
      scenes.push(treeScene);
      id += 1;
    }
  }

  if (conceptHops.length >= 2) {
    const conceptScene = buildConceptScene(
      id,
      page.title,
      conceptHops,
      fileContents,
    );
    if (conceptScene) {
      scenes.push(conceptScene);
      id += 1;
    }
  }

  // Rank the page's own declared relevant files instead of taking them in
  // DeepWiki's declared order — the same in-degree/entry-hint/line-count
  // scorer buildKtManifest already uses, just scoped to this narrower,
  // higher-signal population (files DeepWiki already curated for this page)
  // rather than the whole repo.
  const loadedFiles = Object.fromEntries(
    page.relevantFiles
      .map(({ path }) => [path, fileContents[path]] as const)
      .filter((entry): entry is [string, string] => Boolean(entry[1]?.trim())),
  );
  const rankedPaths = rankFiles(loadedFiles, maxCodeScenes);

  const codeScenes: KtScene[] = [];
  for (const path of rankedPaths) {
    const scene = buildCodeScene(id, path, loadedFiles[path]);
    scenes.push(scene);
    codeScenes.push(scene);
    id += 1;
  }
  disambiguateSceneTitles(codeScenes);

  const summary = buildSummaryScene(id, page.title, codeScenes);
  if (summary) {
    scenes.push(summary);
    id += 1;
  }

  let cursor = 0;
  for (const scene of scenes) {
    scene.startFrame = cursor;
    cursor += scene.durationInFrames;
    scene.endFrame = cursor;
  }

  return {
    repo_name: page.title,
    scenes,
    totalFrames: Math.max(1, cursor),
    fps: FPS,
    repo_files: repoFiles,
  };
}
