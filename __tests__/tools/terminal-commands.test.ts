// @vitest-environment node
// @spec BF-513 — a command with several lines was refused, and most chats opened with a red step
// @spec BF-514 — an escaped character in a command (find -exec, a pipe) reached the shell broken
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const tools = path.join(__dirname, "../../tools");

// The part of openhands-tools 1.42.1 the module works on. Its terminal is one
// bash per command here; the real one is a shell that stays open.
const TERMINAL_SESSION = `
import subprocess, types
def escape_bash_special_chars(command): return command.replace("\\\\;", "\\\\\\\\;")
def split_bash_commands(command): return command.split("\\n")
class TerminalSession:
    powershell = False
    def __init__(self): self.terminal = types.SimpleNamespace(is_powershell=lambda: self.powershell)
    def execute(self, action):
        if len(split_bash_commands(action.command.strip())) > 1 and not action.command.startswith("{"):
            return Observation(command=action.command, text="Cannot execute multiple commands at once.")
        ran = subprocess.run(["bash", "-c", escape_bash_special_chars(action.command)], capture_output=True, text=True)
        return Observation(command=action.command, text=ran.stdout, code=ran.returncode)
class Observation(types.SimpleNamespace):
    def model_copy(self, update): return type(self)(**{**vars(self), **update})
`;

// tmux 3 on an argument that ends in ";": without a backslash it is the end of
// tmux's own command, with one it is a plain ";".
const TMUX_TERMINAL = `
class TmuxTerminal:
    def __init__(self): self.typed = []
    def send_keys(self, text, enter=True):
        if text.endswith("\\\\;"): text = text[:-2] + ";"
        elif text.endswith(";"): text = text[:-1]
        self.typed.append((text, enter))
`;

const PROLOGUE = `
import neodevex_terminal_commands
from openhands.tools.terminal.terminal.terminal_session import Observation, TerminalSession
session = TerminalSession()
run = lambda command, is_input=False: session.execute(Observation(command=command, is_input=is_input))
`;

describe("neodevex_terminal_commands", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "multiline-commands-"));
    const file = path.join(
      dir,
      "openhands/tools/terminal/terminal/terminal_session.py",
    );
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, TERMINAL_SESSION);
    writeFileSync(
      path.join(path.dirname(file), "tmux_terminal.py"),
      TMUX_TERMINAL,
    );
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const python = (code: string) => {
    const result = spawnSync("python3", ["-c", PROLOGUE + code], {
      env: { ...process.env, PYTHONPATH: `${dir}:${tools}` },
      encoding: "utf8",
    });
    expect(result.stderr).toBe("");
    return result.stdout;
  };

  it("runs the lines in order in one shell and reports the command as written", () => {
    expect(
      python(`
command = "cat > /dev/null <<'EOF'\\nimport time\\nEOF\\nx=blue\\necho one # note\\necho $x"
seen = run(command)
print(seen.text, seen.code, seen.command == command)
`),
    ).toBe("one\nblue\n 0 True\n");
  });

  it("ends with the exit code of the last line", () => {
    expect(python('print(run("echo one\\nfalse").code)')).toBe("1\n");
  });

  it.each([
    ["an open quote", "echo one\\necho 'two"],
    ["an open heredoc", "echo one\\ncat <<'X'\\ntwo"],
    ["a line that goes on", "echo one\\necho two \\\\"],
  ])("leaves %s to the terminal", (_, command) => {
    expect(python(`print(run("${command}").text)`)).toContain("Cannot execute");
  });

  it("leaves input for a running program and PowerShell alone", () => {
    expect(
      python(`
print(run("one\\ntwo", is_input=True).text)
session.powershell = True
print(run("one\\ntwo").text)
`).match(/Cannot execute/g),
    ).toHaveLength(2);
  });

  it("keeps an escaped character as it was written", () => {
    expect(
      python(String.raw`
print(run(r"find /dev/null -exec echo found {} \; | cat").text)
print(run("echo one\nfind /dev/null -exec echo found {} \\;").text)
`),
    ).toBe("found /dev/null\n\none\nfound /dev/null\n\n");
  });

  it("gets a final semicolon through tmux", () => {
    expect(
      python(String.raw`
from openhands.tools.terminal.terminal.tmux_terminal import TmuxTerminal
tmux = TmuxTerminal()
for text in (r"find . -exec ls {} \;", "select 1;", "ls"): tmux.send_keys(text)
tmux.send_keys("C-c", enter=False)
for typed in tmux.typed: print(*typed)
`),
    ).toBe(
      String.raw`find . -exec ls {} \; True
select 1; True
ls True
C-c False
`,
    );
  });

  it("does not stop a server whose terminal looks different", () => {
    writeFileSync(
      path.join(dir, "openhands/tools/terminal/terminal/terminal_session.py"),
      "",
    );
    const result = spawnSync(
      "python3",
      ["-c", "import neodevex_terminal_commands; print('started')"],
      {
        env: { ...process.env, PYTHONPATH: `${dir}:${tools}` },
        encoding: "utf8",
      },
    );
    expect(result.stdout).toBe("started\n");
    expect(result.stderr).toContain("terminal commands skipped");
  });
});
