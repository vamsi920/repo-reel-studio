/**
 * Resolves an import to the analyzed file it points at: relative specifiers
 * for every language, plus Python's absolute imports.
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
function pythonRelativeBase(fromDir: string, source: string): string {
  const [, dots, rest] = /^(\.+)(.*)$/.exec(source)!;
  return resolvePath(
    "/",
    fromDir,
    "../".repeat(dots.length - 1),
    rest.replace(/\./g, "/"),
  ).slice(1);
}

function pythonModuleFile(
  base: string,
  hasFile: (path: string) => boolean,
): string | null {
  const candidates = base
    ? [`${base}.py`, `${base}/__init__.py`]
    : ["__init__.py"];
  return candidates.find(hasFile) ?? null;
}

const dirOf = (path: string) =>
  path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";

const inDir = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

/** The folder itself and every folder above it, nearest first, root last. */
function withAncestors(dir: string): string[] {
  const dirs = [dir];
  while (dirs[dirs.length - 1]) dirs.push(dirOf(dirs[dirs.length - 1]));
  return dirs;
}

/**
 * Top-level names of Python's standard library (3.8 to 3.14). `test` is left
 * out: nobody imports CPython's own, and repositories do have one.
 */
const PYTHON_STDLIB = new Set(
  `__future__ abc aifc annotationlib antigravity argparse array ast asynchat
  asyncio asyncore atexit audioop base64 bdb binascii binhex bisect builtins bz2
  cProfile calendar cgi cgitb chunk cmath cmd code codecs codeop collections
  colorsys compileall compression concurrent configparser contextlib contextvars
  copy copyreg crypt csv ctypes curses dataclasses datetime dbm decimal difflib
  dis distutils doctest dummy_threading email encodings ensurepip enum errno
  faulthandler fcntl filecmp fileinput fnmatch formatter fractions ftplib
  functools gc genericpath getopt getpass gettext glob graphlib grp gzip hashlib
  heapq hmac html http idlelib imaplib imghdr imp importlib inspect io ipaddress
  itertools json keyword lib2to3 linecache locale logging lzma macpath mailbox
  mailcap marshal math mimetypes mmap modulefinder msilib msvcrt multiprocessing
  netrc nis nntplib nt ntpath nturl2path numbers opcode operator optparse os
  ossaudiodev parser pathlib pdb pickle pickletools pipes pkgutil platform
  plistlib poplib posix posixpath pprint profile pstats pty pwd py_compile pyclbr
  pydoc pydoc_data pyexpat queue quopri random re readline reprlib resource
  rlcompleter runpy sched secrets select selectors shelve shlex shutil signal
  site smtpd smtplib sndhdr socket socketserver spwd sqlite3 sre_compile
  sre_constants sre_parse ssl stat statistics string stringprep struct subprocess
  sunau symbol symtable sys sysconfig syslog tabnanny tarfile telnetlib tempfile
  termios textwrap this threading time timeit tkinter token tokenize tomllib
  trace traceback tracemalloc tty turtle turtledemo types typing unicodedata
  unittest urllib uu uuid venv warnings wave weakref webbrowser winreg winsound
  wsgiref xdrlib xml xmlrpc zipapp zipfile zipimport zlib zoneinfo`.split(
    /\s+/,
  ),
);

const PYTHON_PROJECT_FILES = ["pyproject.toml", "setup.py", "setup.cfg"];

/**
 * Builds the resolver for the repository's Python imports.
 *
 * An absolute import (`from app.models import X`) is looked up in the folders
 * Python would have on its path: a folder above the importing file, or its
 * `src/`, that is not itself a package, then the installable projects of the
 * repository (a `pyproject.toml` or `setup.py`). Being strict about packages
 * is what keeps `import redis` in `app/main.py` from pointing at
 * `app/redis.py`, which is `app.redis`. A wrong edge is worse than a missing
 * one: standard-library names and names two projects provide stay unresolved.
 *
 * `files` is every file of the repository, `imports` every import of its
 * Python files, and `hasFile` reports whether a path was analyzed.
 */
export function createPythonImportResolver(
  files: string[],
  imports: { path: string; source: string }[],
  hasFile: (path: string) => boolean,
): (fromPath: string, source: string, names: string[]) => string[] {
  const pythonDirs = new Set(
    files
      .filter((file) => file.endsWith(".py"))
      .flatMap((file) => withAncestors(dirOf(file))),
  );
  // A folder is a package when it says so, when its files import each other
  // relatively, or when other code imports through its name.
  const packages = new Set(
    files.filter((file) => /(^|\/)__init__\.py$/.test(file)).map(dirOf),
  );
  for (const { path, source } of imports) {
    if (source.startsWith(".")) {
      packages.add(dirOf(path));
      continue;
    }
    for (const root of withAncestors(dirOf(path))) {
      let dir = root;
      for (const segment of source.split(".")) {
        dir = inDir(dir, segment);
        if (!pythonDirs.has(dir)) break;
        packages.add(dir);
      }
    }
  }
  packages.delete("");

  const withSrc = (dir: string) =>
    [dir, inDir(dir, "src")].filter((root) => !packages.has(root));
  const projectRoots = [
    ...new Set(
      files
        .filter((file) =>
          PYTHON_PROJECT_FILES.includes(file.slice(file.lastIndexOf("/") + 1)),
        )
        .map(dirOf),
    ),
  ].flatMap(withSrc);

  /** `from app import models` names a file, `from app import VERSION` not. */
  const filesAt = (base: string, names: string[]): string[] => {
    const submodules = names.map((name) =>
      pythonModuleFile(inDir(base, name), hasFile),
    );
    const found = submodules.filter((file) => file !== null);
    if (names.length === 0 || submodules.includes(null)) {
      const own = pythonModuleFile(base, hasFile);
      if (own) found.push(own);
    }
    return found;
  };

  return (fromPath, source, names) => {
    const fromDir = dirOf(fromPath);
    if (source.startsWith("."))
      return filesAt(pythonRelativeBase(fromDir, source), names);
    if (!source || PYTHON_STDLIB.has(source.split(".")[0])) return [];

    const modulePath = source.replace(/\./g, "/");
    for (const root of withAncestors(fromDir).flatMap(withSrc)) {
      const found = filesAt(inDir(root, modulePath), names);
      if (found.length > 0) return found;
    }
    const elsewhere = projectRoots
      .map((root) => filesAt(inDir(root, modulePath), names))
      .filter((found) => found.length > 0);
    return elsewhere.length === 1 ? elsewhere[0] : [];
  };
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
  const fromDir = dirOf(fromPath);
  if (fromPath.endsWith(".py"))
    return pythonModuleFile(pythonRelativeBase(fromDir, source), hasFile);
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
