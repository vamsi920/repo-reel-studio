import { BOT_CONTROL_TOOL_NAME } from "#/constants/bot-control";
import { MODERNIZATION_CONTROL_TOOL_NAME } from "#/constants/modernization-control";
import { SYNTH_CONTROL_TOOL_NAME } from "#/constants/synth-control";
import { TEST_CONTROL_TOOL_NAME } from "#/constants/test-control";
import type { SuitePlan } from "./model";

/**
 * Reads a suite's shell command just far enough to name the tool it runs
 * and to spot studio commands that are not shell programs at all.
 */

interface Segment {
  words: string[];
  /** Ended by a single `&`: a server started for the real command. */
  background: boolean;
}

/** Index of the last character of the $(...) or `...` starting at `start`. */
function substitutionEnd(command: string, start: number): number {
  if (command[start] === "`") {
    const end = command.indexOf("`", start + 1);
    return end < 0 ? command.length - 1 : end;
  }
  let depth = 0;
  let quote: string | null = null;
  for (let i = start + 1; i < command.length; i += 1) {
    const c = command[i];
    if (c === "\\" && quote !== "'") i += 1;
    else if (quote) {
      if (c === quote) quote = null;
    } else if (c === "'" || c === '"') quote = c;
    else if (c === "(") depth += 1;
    else if (c === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return command.length - 1;
}

/** Splits on && || ; | & and newlines, honouring quotes; words are unquoted. */
function segmentsOf(command: string): Segment[] {
  const segments: Segment[] = [];
  let words: string[] = [];
  let word = "";
  let hasWord = false;
  let quote: string | null = null;
  const endWord = () => {
    if (hasWord) words.push(word);
    word = "";
    hasWord = false;
  };
  const endSegment = (background = false) => {
    endWord();
    if (words.length) segments.push({ words, background });
    words = [];
  };
  for (let i = 0; i < command.length; i += 1) {
    const c = command[i];
    const next = command[i + 1];
    if (quote !== "'" && (c === "`" || (c === "$" && next === "("))) {
      // Part of the word, whatever separators it holds.
      const end = substitutionEnd(command, i);
      word += command.slice(i, end + 1);
      hasWord = true;
      i = end;
    } else if (quote) {
      if (c === quote) quote = null;
      else if (c === "\\" && quote === '"' && next !== undefined) {
        word += next;
        i += 1;
      } else word += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      hasWord = true;
    } else if (c === "\\" && next !== undefined) {
      if (next !== "\n") {
        word += next;
        hasWord = true;
      }
      i += 1;
    } else if (c === "&" && (command[i - 1] === ">" || next === ">")) {
      // 2>&1 and &> are redirections, not separators.
      word += c;
      hasWord = true;
    } else if (c === "&" || c === "|") {
      endSegment(c === "&" && next !== "&");
      if (next === c) i += 1;
    } else if (c === ";" || c === "\n") {
      endSegment();
    } else if (/\s/.test(c)) {
      endWord();
    } else if ((c === "(" || c === ")") && !hasWord) {
      endWord();
    } else {
      word += c;
      hasWord = true;
    }
  }
  endSegment();
  return segments;
}

const ASSIGNMENT = /^[A-Za-z_]\w*=/;
const SETUP_PROGRAMS = new Set(
  "cd mkdir rm export unset set source . echo printf touch cp mv chmod sleep true : test [ trap ulimit wait kill pkill cat ls tsc { }".split(
    " ",
  ),
);
/** Programs that run the program named after them. */
const PREFIXES = new Set(
  "env time nice nohup sudo exec command cross-env dotenv xvfb-run npx pnpx bunx uvx timeout".split(
    " ",
  ),
);
/** `<tool> <word> <program>`: the program is what runs. */
const TWO_WORD_PREFIXES: Record<string, string[]> = {
  npm: ["exec", "x"],
  pnpm: ["exec", "dlx"],
  yarn: ["exec", "dlx"],
  bun: ["x"],
  poetry: ["run"],
  uv: ["run"],
  pipenv: ["run"],
  pipx: ["run"],
  hatch: ["run"],
  bundle: ["exec"],
};
/** Flags of the prefixes above whose value is not the program. */
const VALUE_FLAGS = new Set(["-p", "--package", "-s", "-k", "-n", "--with"]);
const PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun"]);
/** Package-manager words that are its own commands or common script names. */
const MANAGER_WORDS =
  /^(?:test|t|audit|start|lint|typecheck|coverage|e2e|bench)$|:/;
const SETUP_WORDS =
  /^(?:install|i|ci|add|build|compile|prepare|sync|download|restore)(?::|$)/;
/** The second word says what these do: `go test`, `cargo audit`. */
const SUBCOMMAND_TOOLS = new Set(["go", "cargo", "dotnet", "deno", "mix"]);

const baseName = (word: string) => word.split("/").pop() || word;
/** vitest@3.1.0 -> vitest, @scope/pkg@1 -> @scope/pkg */
const withoutVersion = (word: string) => word.replace(/(?!^)@[^/]*$/, "");

/** Drops assignments and wrappers, leaving the program and its arguments. */
function unwrap(words: string[]): string[] {
  let rest = words;
  for (;;) {
    while (rest.length && ASSIGNMENT.test(rest[0])) rest = rest.slice(1);
    if (!rest.length) return rest;
    const program = baseName(rest[0]);
    let skip = 0;
    if (PREFIXES.has(program)) skip = 1;
    else if (TWO_WORD_PREFIXES[program]?.includes(rest[1])) skip = 2;
    if (!skip) return rest;
    let inner = rest.slice(skip);
    while (inner.length && inner[0].startsWith("-")) {
      inner = inner.slice(VALUE_FLAGS.has(inner[0]) ? 2 : 1);
    }
    if (program === "timeout") inner = inner.slice(1);
    if (!inner.length) return rest;
    rest = inner;
  }
}

/** The tool one segment runs, or null when it only prepares. */
function segmentTool(segment: Segment): string | null {
  const words = unwrap(segment.words);
  if (!words.length || segment.background) return null;
  const program = withoutVersion(
    words[0].startsWith("@") ? words[0] : baseName(words[0]),
  );
  const args = words.slice(1);
  const first = args.find((a) => !a.startsWith("-"));
  if (SETUP_PROGRAMS.has(program)) return null;
  if (/^(?:ba|z|da)?sh$/.test(program)) {
    const flag = args.findIndex((a) => /^-\w*c$/.test(a));
    if (flag >= 0 && args[flag + 1]) return runnerOf(args[flag + 1]);
    return first ? baseName(first) : program;
  }
  if (/^python[\d.]*$/.test(program)) {
    const flag = args.indexOf("-m");
    const module = flag >= 0 ? args[flag + 1] : undefined;
    if (module === "pip" || module === "venv") return null;
    return module ?? program;
  }
  if (program === "node") {
    if (args.includes("--test")) return "node --test";
    return first?.includes("node_modules/") ? baseName(first) : program;
  }
  if (PACKAGE_MANAGERS.has(program)) {
    const isRun = first === "run" || first === "run-script";
    const script = isRun ? args[args.indexOf(first) + 1] : first;
    if (!script || SETUP_WORDS.test(script)) return null;
    if (isRun) return `${program} run ${script}`;
    if (program === "npm" || MANAGER_WORDS.test(script))
      return `${program} ${script}`;
    // `yarn vitest run` runs the installed binary.
    return script;
  }
  if (/^pip\d*$/.test(program)) return null;
  if (first && SETUP_WORDS.test(first)) return null;
  return SUBCOMMAND_TOOLS.has(program) && first
    ? `${program} ${first}`
    : program;
}

/** The test tool a command really runs, past setup steps and wrappers. */
export function runnerOf(command: string): string {
  const segments = segmentsOf(command);
  for (const segment of segments) {
    const tool = segmentTool(segment);
    if (tool) return tool;
  }
  // Nothing but setup: name the last step rather than nothing.
  const last = segments[segments.length - 1];
  return last ? baseName(unwrap(last.words)[0] ?? last.words[0]) : "";
}

const STUDIO_TOOL_NAMES = [
  TEST_CONTROL_TOOL_NAME,
  SYNTH_CONTROL_TOOL_NAME,
  MODERNIZATION_CONTROL_TOOL_NAME,
  BOT_CONTROL_TOOL_NAME,
];
const STUDIO_COMMAND = new RegExp(`^(?:${STUDIO_TOOL_NAMES.join("|")})\\b`);

/** A client tool call written as if it were a program on the PATH. */
export function isStudioCommand(command: string | undefined): boolean {
  if (!command) return false;
  return segmentsOf(command).some((segment) =>
    STUDIO_COMMAND.test(unwrap(segment.words)[0] ?? ""),
  );
}

/** Can the harness execute this suite in a shell? */
export function isRunnableSuite(
  suite: Pick<SuitePlan, "notApplicable" | "command" | "setup" | "teardown">,
): boolean {
  return (
    !suite.notApplicable &&
    ![suite.command, suite.setup, suite.teardown].some(isStudioCommand)
  );
}
