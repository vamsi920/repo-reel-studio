/**
 * Keeps one agent's command from taking the shared server down for everybody.
 *
 * A large test run or build can ask for more memory than the machine has.
 * There is no swap, so Linux then drops and rereads program code from disk
 * without end: nothing answers for minutes, sign-ins and other people's chats
 * included, long before the kernel would stop anything (seen 2026-12-23 with
 * `npm test` of a small library). This stops the largest command an agent
 * started while there is still room to do so. The agent sees "Killed" and can
 * run something smaller.
 *
 * Neo's own services are never chosen. Used by supervisor.mjs, as root.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import process from "node:process";

/** Below this, stop something at once. */
export const FLOOR_KB = 120_000;
/** Below this, stop something if programs already wait for memory. */
export const LOW_KB = 260_000;
/** Percent of the last 10 s in which every program waited for memory. */
const STALLED_PERCENT = 15;
/** Stopping anything smaller would not help. */
const WORTH_STOPPING_KB = 80_000;
const CHECK_MS = 250;
/**
 * A command can take hundreds of megabytes in CHECK_MS, more than FLOOR_KB
 * leaves. So with less than this left, look much more often.
 */
export const WATCH_KB = 1_000_000;
const WATCH_MS = 40;
const SWEEP_MS = 2_000;
const FLOOR_PAUSE_MS = 1_000;
/** The stall figure needs this long to forget what was just stopped. */
const STALL_PAUSE_MS = 10_000;

const read = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
};

const stalledPercentOf = (pressure) =>
  Number(/^full avg10=([\d.]+)/m.exec(pressure)?.[1] ?? 0);

/**
 * What is left under the container's own limit (`docker run --memory`), which
 * /proc/meminfo knows nothing about. File pages can be dropped, those in use
 * at a price: half of them count as free, as in the kernel's MemAvailable.
 */
function limitLeftKb(cgroup) {
  const limit = Number.parseInt(read(`${cgroup}/memory.max`), 10);
  if (!Number.isFinite(limit)) return Infinity; // "max", or no limit file
  const stat = read(`${cgroup}/memory.stat`);
  const bytes = (name) =>
    Number(new RegExp(`^${name} (\\d+)`, "m").exec(stat)?.[1] ?? 0);
  const used = Number(read(`${cgroup}/memory.current`));
  const free = limit - used + bytes("inactive_file") + bytes("active_file") / 2;
  return Math.max(0, Math.round(free / 1024));
}

export function readMemory(proc = "/proc", cgroup = "/sys/fs/cgroup") {
  const available = /^MemAvailable:\s+(\d+)/m.exec(read(`${proc}/meminfo`));
  return {
    availableKb: Math.min(
      available ? Number(available[1]) : Infinity,
      limitLeftKb(cgroup),
    ),
    stalledPercent: Math.max(
      stalledPercentOf(read(`${proc}/pressure/memory`)),
      stalledPercentOf(read(`${cgroup}/memory.pressure`)),
    ),
  };
}

export function readProcesses(proc = "/proc") {
  const processes = [];
  for (const entry of readdirSync(proc)) {
    if (!/^\d+$/.test(entry)) continue;
    const status = read(`${proc}/${entry}/status`);
    const field = (name) =>
      Number(new RegExp(`^${name}:\\s+(\\d+)`, "m").exec(status)?.[1] ?? 0);
    if (!status) continue;
    processes.push({
      pid: Number(entry),
      parent: field("PPid"),
      uid: field("Uid"),
      memoryKb: field("VmRSS"),
      command: read(`${proc}/${entry}/cmdline`),
    });
  }
  return processes;
}

/**
 * What agents started: every process of a stack's user except the stack's
 * first process, the shells that start its services again when they die
 * (keep_running in docker/entrypoint.sh: copies of that first process), the
 * services themselves, and copies of those (the packaged agent server runs as
 * two processes with one command line).
 */
export function agentProcesses(processes, stacks) {
  const byPid = new Map(processes.map((entry) => [entry.pid, entry]));
  const roots = new Map(stacks.map(({ uid, pid }) => [uid, pid]));
  const isStarter = (entry) => {
    const root = roots.get(entry.uid);
    return (
      entry.pid === root ||
      (entry.parent === root && entry.command === byPid.get(root)?.command)
    );
  };
  const isStarted = (entry) => {
    const parent = byPid.get(entry.parent);
    return parent?.uid === entry.uid && isStarter(parent);
  };
  const isService = (entry) => {
    if (isStarter(entry) || isStarted(entry)) return true;
    const parent = byPid.get(entry.parent);
    return (
      parent?.uid === entry.uid &&
      parent.command === entry.command &&
      isStarted(parent)
    );
  };
  return processes.filter((entry) => roots.has(entry.uid) && !isService(entry));
}

export class MemoryGuard {
  constructor({
    stacks,
    log,
    memory = readMemory,
    processes = readProcesses,
    kill = (pid) => process.kill(pid, "SIGKILL"),
    now = Date.now,
  }) {
    Object.assign(this, { stacks, log, memory, processes, kill, now });
    this.stoppedAt = -Infinity;
  }

  /** Returns how long to wait before the next look, in milliseconds. */
  check() {
    const memory = this.memory();
    this.stopLargestIfShort(memory);
    return memory.availableKb < WATCH_KB ? WATCH_MS : CHECK_MS;
  }

  stopLargestIfShort({ availableKb, stalledPercent }) {
    const since = this.now() - this.stoppedAt;
    const empty = availableKb < FLOOR_KB && since >= FLOOR_PAUSE_MS;
    const stalled =
      availableKb < LOW_KB &&
      stalledPercent >= STALLED_PERCENT &&
      since >= STALL_PAUSE_MS;
    if (!empty && !stalled) return;
    const [largest] = agentProcesses(this.processes(), this.stacks())
      .filter((entry) => entry.memoryKb >= WORTH_STOPPING_KB)
      .sort((a, b) => b.memoryKb - a.memoryKb);
    this.stoppedAt = this.now();
    if (!largest) return;
    try {
      this.kill(largest.pid);
      // Not its command line: that can hold somebody's data.
      this.log(
        `memory is short (${availableKb} kB left): stopped a process of uid ${largest.uid} that held ${largest.memoryKb} kB`,
      );
    } catch {
      /* already gone */
    }
  }

  /**
   * Agents' commands give way to Neo's services when processors are busy, and
   * are the kernel's first choice if memory runs out faster than check() sees.
   */
  sweep() {
    for (const { pid } of agentProcesses(this.processes(), this.stacks())) {
      try {
        if (os.getPriority(pid) < 10) os.setPriority(pid, 10);
        writeFileSync(`/proc/${pid}/oom_score_adj`, "500");
      } catch {
        /* already gone */
      }
    }
  }

  start() {
    try {
      // The gateway inherits this; stacks set theirs back (supervisor.mjs).
      writeFileSync("/proc/self/oom_score_adj", "-900");
    } catch {
      /* not allowed in every container; the guard works without it */
    }
    const look = () => setTimeout(look, this.check()).unref();
    look();
    setInterval(() => this.sweep(), SWEEP_MS).unref();
  }
}
