// @vitest-environment node
// @spec BF-505 — one agent's npm test made the hosted server unreachable
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  FLOOR_KB,
  LOW_KB,
  WATCH_KB,
  MemoryGuard,
  agentProcesses,
  readMemory,
  readProcesses,
} from "../../scripts/agent-access/memory-guard.mjs";

const entry = (
  pid: number,
  parent: number,
  command: string,
  memoryKb = 200_000,
  uid = 20001,
) => ({ pid, parent, uid, memoryKb, command });

const PROCESSES = [
  entry(1, 0, "supervisor", 60_000, 0),
  entry(10, 1, "entrypoint.sh", 3_000),
  // The shell that starts the agent server again when it dies.
  entry(9, 10, "entrypoint.sh", 2_000),
  entry(11, 9, "agent-server", 5_000),
  // The packaged server's second process, and the largest one of all.
  entry(12, 11, "agent-server", 700_000),
  entry(13, 10, "automation"),
  entry(20, 12, "bash", 4_000),
  entry(21, 20, "npm test", 90_000),
  entry(22, 21, "node xo", 600_000),
  // A dev server left in the background no longer has its parent.
  entry(23, 1, "vite", 150_000),
  entry(30, 1, "gateway", 300_000, 19999),
];
const STACKS = [{ uid: 20001, pid: 10 }];

function guard(memory: { availableKb: number; stalledPercent: number }) {
  const kill = vi.fn();
  const log = vi.fn();
  const clock = { now: 1_000_000 };
  const instance = new MemoryGuard({
    stacks: () => STACKS,
    log,
    memory: () => memory,
    processes: () => PROCESSES,
    kill,
    now: () => clock.now,
  });
  return { instance, kill, log, clock };
}

describe("memory guard of the hosted server", () => {
  it("tells what agents started from Neo's own services", () => {
    expect(
      agentProcesses(PROCESSES, STACKS).map(({ pid }: { pid: number }) => pid),
    ).toEqual([20, 21, 22, 23]);
  });

  it("stops the largest command, never a service, when memory runs out", () => {
    const { instance, kill, log } = guard({
      availableKb: FLOOR_KB - 1,
      stalledPercent: 0,
    });
    instance.check();
    expect(kill.mock.calls).toEqual([[22]]);
    expect(log.mock.calls[0][0]).not.toContain("xo");
  });

  it("acts earlier when programs already wait for memory", () => {
    const { instance, kill } = guard({
      availableKb: LOW_KB - 1,
      stalledPercent: 40,
    });
    instance.check();
    expect(kill).toHaveBeenCalledWith(22);
  });

  it.each([
    { availableKb: LOW_KB - 1, stalledPercent: 0 },
    { availableKb: LOW_KB + 1, stalledPercent: 90 },
    { availableKb: Infinity, stalledPercent: 0 },
  ])("leaves a busy but healthy server alone: %o", (memory) => {
    const { instance, kill } = guard(memory);
    instance.check();
    expect(kill).not.toHaveBeenCalled();
  });

  it("looks more often once memory gets low", () => {
    const wait = (availableKb: number) =>
      guard({ availableKb, stalledPercent: 0 }).instance.check();
    expect(wait(WATCH_KB - 1)).toBeLessThanOrEqual(50);
    expect(wait(WATCH_KB + 1)).toBeGreaterThan(wait(WATCH_KB - 1));
  });

  it("gives the machine time to recover before it stops another", () => {
    const { instance, kill, clock } = guard({
      availableKb: FLOOR_KB - 1,
      stalledPercent: 90,
    });
    instance.check();
    clock.now += 500;
    instance.check();
    expect(kill).toHaveBeenCalledTimes(1);
    clock.now += 600;
    instance.check();
    expect(kill).toHaveBeenCalledTimes(2);
  });

  it("reads Linux's own tables", () => {
    const proc = mkdtempSync(path.join(tmpdir(), "neo-proc-"));
    mkdirSync(path.join(proc, "pressure"));
    mkdirSync(path.join(proc, "42"));
    writeFileSync(
      path.join(proc, "meminfo"),
      "MemTotal:        2015408 kB\nMemAvailable:     101000 kB\n",
    );
    writeFileSync(
      path.join(proc, "pressure/memory"),
      "some avg10=90.10 avg60=1.00 avg300=0.00 total=1\nfull avg10=41.50 avg60=1.00 avg300=0.00 total=1\n",
    );
    writeFileSync(
      path.join(proc, "42/status"),
      "Name:\tnode\nPPid:\t7\nUid:\t20001\t20001\t20001\t20001\nVmRSS:\t  51234 kB\n",
    );
    writeFileSync(path.join(proc, "42/cmdline"), "node\0app.js\0");

    expect(readMemory(proc, path.join(proc, "no-cgroup"))).toEqual({
      availableKb: 101_000,
      stalledPercent: 41.5,
    });
    expect(readProcesses(proc)).toEqual([
      entry(42, 7, "node\0app.js\0", 51_234),
    ]);
    rmSync(proc, { recursive: true });
  });

  it("respects the container's own memory limit", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "neo-memory-"));
    const write = (name: string, text: string) =>
      writeFileSync(path.join(dir, name), text);
    // A machine with plenty left, and a container that has nearly none.
    write("meminfo", "MemAvailable:   14000000 kB\n");
    write("memory.max", `${4_000_000 * 1024}\n`);
    write("memory.current", `${3_900_000 * 1024}\n`);
    write(
      "memory.stat",
      `anon 1\ninactive_file ${20_000 * 1024}\nactive_file ${40_000 * 1024}\n`,
    );
    write("memory.pressure", "some avg10=30.00\nfull avg10=22.50 avg60=1.00\n");
    expect(readMemory(dir, dir)).toEqual({
      availableKb: 140_000,
      stalledPercent: 22.5,
    });

    write("memory.max", "max\n");
    expect(readMemory(dir, dir).availableKb).toBe(14_000_000);
    rmSync(dir, { recursive: true });
  });
});
