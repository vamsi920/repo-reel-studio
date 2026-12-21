// @vitest-environment node
// @spec BF-393 — one chat that would not close froze the whole agent-server
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const repoRoot = path.join(__dirname, "../..");

// The parts of openhands-sdk / openhands-tools 1.42.1 the module works on.
const MODULES: Record<string, string> = {
  "openhands/sdk/conversation/impl/local_conversation.py": `
class LocalConversation:
    def __init__(self, executor): self.executor = executor
    def close(self): self.executor.close()
`,
  "openhands/tools/browser_use/definition.py": `
import threading
class BrowserToolSet:
    _shared_executor = None
    _shared_executor_creation_lock = threading.Lock()
`,
  "openhands/tools/browser_use/impl.py": `
import threading
from openhands.tools.browser_use.definition import BrowserToolSet
class BrowserToolExecutor:
    def __init__(self, hang=False, error=None):
        self.hang, self.error, self._cleanup_initiated = hang, error, False
        BrowserToolSet._shared_executor = self
    def _detach_shared_executor_for_close(self):
        if BrowserToolSet._shared_executor is not self: return False
        BrowserToolSet._shared_executor_creation_lock.acquire()
        BrowserToolSet._shared_executor = None
        return True
    def close(self):
        held = self._detach_shared_executor_for_close()
        if self._cleanup_initiated: return
        self._cleanup_initiated = True
        try:
            if self.hang: threading.Event().wait()
            if self.error: raise RuntimeError(self.error)
        finally:
            if held: BrowserToolSet._shared_executor_creation_lock.release()
`,
};

const PROLOGUE = `
import sys, time, threading
import neodevex_bounded_close as bounded
from openhands.sdk.conversation.impl.local_conversation import LocalConversation
from openhands.tools.browser_use.definition import BrowserToolSet
from openhands.tools.browser_use.impl import BrowserToolExecutor
lock = BrowserToolSet._shared_executor_creation_lock
`;

const hasPython = spawnSync("python3", ["--version"]).status === 0;

describe.skipIf(!hasPython)(
  "closing a conversation on the agent-server",
  () => {
    let dir: string;
    beforeEach(() => {
      dir = mkdtempSync(path.join(tmpdir(), "neo-bounded-close-"));
      for (const [file, source] of Object.entries(MODULES)) {
        mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
        writeFileSync(path.join(dir, file), source);
      }
      // Short waits, same code.
      writeFileSync(
        path.join(dir, "neodevex_bounded_close.py"),
        readFileSync(
          path.join(repoRoot, "tools/neodevex_bounded_close.py"),
          "utf-8",
        )
          .replace(
            "BROWSER_CLOSE_SECONDS = 10.0",
            "BROWSER_CLOSE_SECONDS = 0.3",
          )
          .replace(
            "CONVERSATION_CLOSE_SECONDS = 20.0",
            "CONVERSATION_CLOSE_SECONDS = 5.0",
          ),
      );
    });
    afterEach(() => rmSync(dir, { recursive: true, force: true }));

    const python = (body: string) =>
      spawnSync("python3", ["-c", `${PROLOGUE}\n${body}`], {
        cwd: dir,
        env: { ...process.env, PYTHONPATH: dir },
        encoding: "utf-8",
        timeout: 8_000,
      });

    it("goes on without a browser that never shuts down, and lets new ones start", () => {
      const result = python(`
LocalConversation(BrowserToolExecutor(hang=True)).close()
print("closed", "lock free" if lock.acquire(blocking=False) else "lock held")
`);

      expect(result.stdout.trim()).toBe("closed lock free");
      expect(result.stderr).toContain("closing BrowserToolExecutor took over");
    });

    it("closes an ordinary browser once and gives the lock back once", () => {
      const result = python(`
executor = BrowserToolExecutor()
LocalConversation(executor).close()
executor.close()
print("lock held" if lock.locked() else "lock free")
`);

      expect(result.stdout.trim()).toBe("lock free");
      expect(result.stderr).toBe("");
    });

    it("still reports a shutdown that fails", () => {
      const result = python(`
try:
    LocalConversation(BrowserToolExecutor(error="no browser")).close()
except RuntimeError as error:
    print(error, "lock held" if lock.locked() else "lock free")
`);

      expect(result.stdout.trim()).toBe("no browser lock free");
    });

    it("does not stop a server whose SDK looks different from starting", () => {
      rmSync(path.join(dir, "openhands/tools"), { recursive: true });

      const result = spawnSync(
        "python3",
        ["-c", "import neodevex_bounded_close; print('started')"],
        { cwd: dir, encoding: "utf-8" },
      );

      expect(result.stdout.trim()).toBe("started");
      expect(result.stderr).toContain("bounded close skipped");
    });
  },
);
