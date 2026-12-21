/**
 * Resolves a relative import specifier to the analyzed file it points at.
 *
 * Pulled out of `analyzer-entry.ts` (which only runs inside the sandbox, so
 * nothing in that file can be exercised from a test without running the whole
 * analyzer) the same way `repo-walk.ts`'s `walk()` was.
 */
import { resolve as resolvePath } from "node:path";

/** Extensions a resolved path may carry, checked in this order. */
const CANDIDATE_EXTENSIONS = [
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".py",
  ".go",
  ".rs",
  ".java",
];

/**
 * Extensions a relative import specifier can carry while pointing at a
 * source file with a *different* real extension. TypeScript's NodeNext/
 * Node16 module resolution requires this for ESM: `import "./foo.js"` is
 * valid there and expected to resolve to `foo.ts`, since Node itself only
 * ever sees the compiled `.js` output, not the TypeScript source.
 *
 * Without stripping the specifier's own extension first, none of
 * `CANDIDATE_EXTENSIONS` above can ever match it: they only append an
 * extension, so `foo.js` + `.ts` produces the nonsensical `foo.js.ts`, never
 * the real `foo.ts`. Left unhandled, every relative import in a repository
 * written this way -- an increasingly common modern TypeScript/ESM pattern --
 * would silently produce no edge at all.
 */
const EXTENSIONS_A_SPECIFIER_MAY_ALREADY_CARRY = [
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
];

function withoutCompiledExtension(path: string): string | null {
  for (const ext of EXTENSIONS_A_SPECIFIER_MAY_ALREADY_CARRY) {
    if (path.endsWith(ext)) return path.slice(0, -ext.length);
  }
  return null;
}

/**
 * Python's relative imports use dots for both jobs: one leading dot is the
 * importing file's package, each further dot one package up, and the dots in
 * the rest separate folders (`..core.db` is `../core/db.py`).
 */
function resolvePythonImport(
  fromDir: string,
  source: string,
  hasFile: (path: string) => boolean,
): string | null {
  const [, dots, rest] = /^(\.+)(.*)$/.exec(source)!;
  const joined = resolvePath(
    "/",
    fromDir,
    "../".repeat(dots.length - 1),
    rest.replace(/\./g, "/"),
  ).slice(1);
  const candidates = [
    ...(rest ? [`${joined}.py`] : []),
    joined ? `${joined}/__init__.py` : "__init__.py",
  ];
  return candidates.find(hasFile) ?? null;
}

/**
 * `hasFile` reports whether a repository-relative path was actually
 * analyzed -- callers pass `byPath.has`, so this stays a pure function
 * testable without a real filesystem or analyzer run.
 */
export function resolveImportPath(
  fromPath: string,
  source: string,
  hasFile: (path: string) => boolean,
): string | null {
  if (!source.startsWith(".")) return null;
  const fromDir = fromPath.includes("/")
    ? fromPath.slice(0, fromPath.lastIndexOf("/"))
    : "";
  if (fromPath.endsWith(".py"))
    return resolvePythonImport(fromDir, source, hasFile);
  const joined = resolvePath("/", fromDir, source).slice(1);

  // Every direct-file candidate is tried, in extension-priority order, before
  // any directory-index candidate -- mirroring Node/TS module resolution,
  // where a file match always wins over a same-named directory's index. The
  // previous order interleaved the two (file.ts, dir/index.ts, file.tsx,
  // dir/index.tsx, ...), so a lower-priority extension's directory index
  // could incorrectly win over a higher-priority extension's direct file --
  // e.g. a real `widgets.js` file losing to `widgets/index.ts` purely because
  // `.ts` is checked before `.js` in `CANDIDATE_EXTENSIONS`.
  const candidates = [
    joined,
    ...CANDIDATE_EXTENSIONS.map((ext) => `${joined}${ext}`),
    ...CANDIDATE_EXTENSIONS.map((ext) => `${joined}/index${ext}`),
  ];

  const stripped = withoutCompiledExtension(joined);
  if (stripped !== null) {
    candidates.push(...CANDIDATE_EXTENSIONS.map((ext) => `${stripped}${ext}`));
  }

  return candidates.find(hasFile) ?? null;
}
