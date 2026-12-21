import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { builtinLanguageConfigs } from "../../../vendor/understand-anything/core/languages/configs/index";
import { TreeSitterPlugin } from "../../../vendor/understand-anything/core/plugins/tree-sitter-plugin";
import {
  createPythonImportResolver,
  resolveImportPath,
} from "#/lib/codegraph/import-resolution";

describe("resolveImportPath", () => {
  it("returns null for a non-relative specifier", () => {
    const result = resolveImportPath("src/caller.ts", "react", () => true);

    expect(result).toBeNull();
  });

  it("resolves a bare relative specifier by trying known extensions", () => {
    const analyzed = new Set(["src/utils.ts"]);

    const result = resolveImportPath("src/caller.ts", "./utils", (candidate) =>
      analyzed.has(candidate),
    );

    expect(result).toBe("src/utils.ts");
  });

  it("resolves a bare relative specifier to a directory index file", () => {
    const analyzed = new Set(["src/widgets/index.tsx"]);

    const result = resolveImportPath(
      "src/caller.ts",
      "./widgets",
      (candidate) => analyzed.has(candidate),
    );

    expect(result).toBe("src/widgets/index.tsx");
  });

  // The real defect this module fixes: TypeScript's NodeNext/Node16 module
  // resolution requires relative specifiers to carry the compiled `.js`
  // extension even when the real source file is `.ts` -- e.g.
  // `import "./foo.js"` resolving to `foo.ts`. The previous inline resolver
  // only ever appended an extension onto the specifier, so `foo.js` + `.ts`
  // produced the nonsensical `foo.js.ts` and never matched the real file.
  it("resolves a specifier carrying a compiled .js extension to its .ts source", () => {
    const analyzed = new Set(["src/utils.ts"]);

    const result = resolveImportPath(
      "src/caller.ts",
      "./utils.js",
      (candidate) => analyzed.has(candidate),
    );

    expect(result).toBe("src/utils.ts");
  });

  it("resolves a compiled .jsx-style specifier to its .tsx source", () => {
    const analyzed = new Set(["src/widget.tsx"]);

    const result = resolveImportPath(
      "src/caller.ts",
      "./widget.jsx",
      (candidate) => analyzed.has(candidate),
    );

    expect(result).toBe("src/widget.tsx");
  });

  it("prefers an exact match over stripping a compiled extension", () => {
    // The specifier's literal path was analyzed too -- the genuine .js file
    // must win over guessing it really meant a same-named .ts file.
    const analyzed = new Set(["src/utils.js", "src/utils.ts"]);

    const result = resolveImportPath(
      "src/caller.ts",
      "./utils.js",
      (candidate) => analyzed.has(candidate),
    );

    expect(result).toBe("src/utils.js");
  });

  // A file resolution must win over a same-named directory's index, even when
  // the file's own extension is checked later in `CANDIDATE_EXTENSIONS` than
  // the extension the directory index happens to use. The previous
  // implementation interleaved file and directory-index candidates per
  // extension (file.ts, dir/index.ts, file.tsx, dir/index.tsx, ...), so
  // `widgets/index.ts` would incorrectly win over the real `widgets.js` file
  // purely because `.ts` sorts before `.js` in the candidate list.
  it("prefers a direct file match over a same-named directory's index, regardless of extension order", () => {
    const analyzed = new Set(["src/widgets.js", "src/widgets/index.ts"]);

    const result = resolveImportPath(
      "src/caller.ts",
      "./widgets",
      (candidate) => analyzed.has(candidate),
    );

    expect(result).toBe("src/widgets.js");
  });

  it("walks up parent directories for '../' specifiers", () => {
    const analyzed = new Set(["shared/helpers.ts"]);

    const result = resolveImportPath(
      "src/nested/caller.ts",
      "../../shared/helpers.js",
      (candidate) => analyzed.has(candidate),
    );

    expect(result).toBe("shared/helpers.ts");
  });

  it("returns null when nothing matches any candidate", () => {
    const result = resolveImportPath(
      "src/caller.ts",
      "./missing.js",
      () => false,
    );

    expect(result).toBeNull();
  });

  it.each([
    [".models", "app/api/models.py"],
    [".models", "app/api/models/__init__.py"],
    ["..core.db", "app/core/db.py"],
    ["...shared", "shared.py"],
    [".", "app/api/__init__.py"],
  ])("resolves the Python relative import %s to %s", (source, file) => {
    const result = resolveImportPath(
      "app/api/views.py",
      source,
      (candidate) => candidate === file,
    );

    expect(result).toBe(file);
  });
});

describe("createPythonImportResolver", () => {
  /** `files` maps each repository file to the modules it imports. */
  const resolve = (
    files: Record<string, string[]>,
    from: string,
    source: string,
    names: string[] = [],
  ) => {
    const paths = Object.keys(files);
    const resolver = createPythonImportResolver(
      paths,
      paths.flatMap((path) => files[path].map((s) => ({ path, source: s }))),
      (path) => path.endsWith(".py") && paths.includes(path),
    );
    return resolver(from, source, names);
  };

  const app = {
    "app/__init__.py": [],
    "app/main.py": ["app.models", "redis"],
    "app/models.py": [],
    "app/redis.py": ["redis"],
    "app/db/__init__.py": [],
    "app/db/session.py": [],
    "tests/test_main.py": ["app.main"],
  };

  it.each([
    ["app.models", ["User"], ["app/models.py"]],
    ["app.models", [], ["app/models.py"]],
    ["app.db", ["engine"], ["app/db/__init__.py"]],
    ["app", ["models", "db"], ["app/models.py", "app/db/__init__.py"]],
    ["app", ["models", "VERSION"], ["app/models.py", "app/__init__.py"]],
    ["app.missing", ["x"], []],
  ])("resolves %s (%j) from the repository root", (source, names, expected) => {
    expect(resolve(app, "app/main.py", source, names)).toEqual(expected);
    expect(resolve(app, "tests/test_main.py", source, names)).toEqual(expected);
  });

  it("finds src/ layouts, nested projects and sibling projects of a monorepo", () => {
    const repo = {
      "src/shop/__init__.py": [],
      "src/shop/cart.py": [],
      "tests/test_cart.py": [],
      "services/api/orders/views.py": ["orders.models"],
      "services/api/orders/models.py": [],
      "packages/core/pyproject.toml": [],
      "packages/core/src/core/log.py": [],
    };

    expect(resolve(repo, "tests/test_cart.py", "shop.cart")).toEqual([
      "src/shop/cart.py",
    ]);
    expect(
      resolve(repo, "services/api/orders/views.py", "orders.models"),
    ).toEqual(["services/api/orders/models.py"]);
    expect(resolve(repo, "services/api/orders/views.py", "core.log")).toEqual([
      "packages/core/src/core/log.py",
    ]);
  });

  it("lets a plain script import the file next to it", () => {
    const repo = { "scripts/run.py": ["helpers"], "scripts/helpers.py": [] };

    expect(resolve(repo, "scripts/run.py", "helpers")).toEqual([
      "scripts/helpers.py",
    ]);
  });

  it("draws nothing for the standard library or an installed package", () => {
    // `app/redis.py` is `app.redis`; `import redis` is the installed client,
    // with or without an `__init__.py` to say so.
    expect(resolve(app, "app/main.py", "redis")).toEqual([]);
    const { "app/__init__.py": _init, ...namespaced } = app;
    expect(resolve(namespaced, "app/main.py", "redis")).toEqual([]);

    const shadowing = { "run.py": ["logging"], "logging.py": [] };
    expect(resolve(shadowing, "run.py", "logging")).toEqual([]);

    // Two projects could provide it, so neither is guessed.
    const twins = {
      "main.py": [],
      "a/setup.py": [],
      "a/util.py": [],
      "b/setup.py": [],
      "b/util.py": [],
    };
    expect(resolve(twins, "main.py", "util")).toEqual([]);
  });

  it("resolves the submodule named by a relative import", () => {
    expect(resolve(app, "app/main.py", ".", ["models"])).toEqual([
      "app/models.py",
    ]);
  });

  it("resolves a submodule imported under another name", async () => {
    const plugin = new TreeSitterPlugin(
      builtinLanguageConfigs,
      undefined,
      (_package, file) =>
        join(process.cwd(), "public/codegraph-analyzer/grammars", file),
    );
    await plugin.init();

    const [parsed] = plugin.analyzeFileFull(
      "app/main.py",
      "from app import models as m, db\n",
    ).structure.imports;

    expect(
      resolve(app, "app/main.py", parsed.source, parsed.specifiers).sort(),
    ).toEqual(["app/db/__init__.py", "app/models.py"]);
  });
});
