// @vitest-environment node
// @spec BF-503 — no chat could be opened while a command ran in one of them
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const tools = path.join(__dirname, "../../tools");

// The parts of openhands-agent-server 1.42.1 the module works on.
const MODULES: Record<string, string> = {
  "openhands/agent_server/conversation_service.py": `
def _compose_conversation_info(stored, state, children=None):
    return (stored, state.read(), children)
def _compose_conversation_info_sync(stored, state, children=None):
    with state: return _compose_conversation_info(stored, state, children)
`,
  "openhands/agent_server/event_service.py": `
from openhands.sdk.event.conversation_state import ConversationStateUpdateEvent
class EventService:
    def __init__(self, conversation): self._conversation = conversation
    def _create_state_update_event_sync(self):
        if not self._conversation: raise ValueError("inactive_service")
        with self._conversation._state as state:
            return ConversationStateUpdateEvent.from_conversation_state(state)
`,
  "openhands/sdk/event/conversation_state.py": `
class ConversationStateUpdateEvent:
    @staticmethod
    def from_conversation_state(state): return state.read()
`,
};

const PROLOGUE = `
import threading, time, types
import neodevex_busy_reads
from openhands.agent_server import conversation_service, event_service

class State:
    def __init__(self): self.lock, self.value, self.failures = threading.RLock(), "running", 0
    def acquire(self, blocking=True, timeout=-1): return self.lock.acquire(blocking, timeout)
    def release(self): self.lock.release()
    def __enter__(self): self.acquire(); return self
    def __exit__(self, *_): self.release()
    def read(self):
        if self.failures:
            self.failures -= 1
            raise RuntimeError("dictionary changed size during iteration")
        return self.value

state = State()
service = event_service.EventService(types.SimpleNamespace(_state=state))
info = lambda: conversation_service._compose_conversation_info_sync("chat", state, ["child"])

def busy(seconds):
    held = threading.Event()
    def step():
        with state:
            held.set()
            time.sleep(seconds)
            state.value = "finished"
    threading.Thread(target=step, daemon=True).start()
    held.wait()
`;

const hasPython = spawnSync("python3", ["--version"]).status === 0;

describe.skipIf(!hasPython)("reading a chat while its agent works", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "neo-busy-reads-"));
    for (const [file, source] of Object.entries(MODULES)) {
      mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      writeFileSync(path.join(dir, file), source);
    }
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const python = (body: string) => {
    const result = spawnSync("python3", ["-c", `${PROLOGUE}\n${body}`], {
      cwd: dir,
      env: { ...process.env, PYTHONPATH: `${dir}:${tools}` },
      encoding: "utf-8",
      timeout: 8_000,
    });
    expect(result.stderr).toBe("");
    return result.stdout.trim();
  };

  it("answers the list and a new socket long before the step ends", () => {
    expect(
      python(`
busy(30)
start = time.monotonic()
print(info(), service._create_state_update_event_sync(), time.monotonic() - start < 3)
`),
    ).toBe("('chat', 'running', ['child']) running True");
  });

  it("waits for a step that is about to end, so the answer is current", () => {
    expect(python(`busy(0.05)\nprint(info()[1])`)).toBe("finished");
  });

  it("reads again when the step changes something at that moment", () => {
    expect(python(`busy(30)\nstate.failures = 2\nprint(info()[1])`)).toBe(
      "running",
    );
  });

  it("falls back to waiting when reading keeps failing", () => {
    expect(python(`busy(1)\nstate.failures = 5\nprint(info()[1])`)).toBe(
      "finished",
    );
  });

  it("leaves the lock free afterwards", () => {
    expect(
      python(`
info()
got = []
thread = threading.Thread(target=lambda: got.append(state.acquire(timeout=1)))
thread.start(); thread.join()
print(got)
`),
    ).toBe("[True]");
  });
});
