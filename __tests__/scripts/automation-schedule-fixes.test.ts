// @vitest-environment node
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const FIXES = path.join(
  __dirname,
  "../../scripts/automation-schedule-fixes.py",
);

/**
 * The part of openhands-automation 1.7.1 the fixes wrap, for a daily "MM HH"
 * schedule: utils/cron.py computes the previous run in local time and only
 * then attaches the time zone.
 */
const SERVICE = `
import json, os, runpy, sys, tempfile
from datetime import datetime, timedelta, timezone as tz
from types import SimpleNamespace
from zoneinfo import ZoneInfo

def service_previous(schedule, timezone="UTC", base_time=None):
    zone = ZoneInfo(timezone)
    local = base_time.astimezone(zone).replace(tzinfo=None)
    minute, hour = (int(part) for part in schedule.split()[:2])
    fire = local.replace(hour=hour, minute=minute, second=0, microsecond=0)
    if fire >= local:
        fire -= timedelta(days=1)
    return fire.replace(tzinfo=zone).astimezone(tz.utc)

fixes = runpy.run_path(sys.argv[1])
previous = service_previous
if "unfixed" not in sys.argv:
    previous = fixes["never_in_the_future"](service_previous, lambda: datetime.now(tz.utc))

def service_is_due(automation, now=None):
    fire = previous(automation.trigger["schedule"], automation.trigger["timezone"], now)
    return automation.enabled and fire > automation.last_triggered_at

def at(text):
    return datetime.fromisoformat(text).replace(tzinfo=tz.utc)

def runs(is_due, automation, start, hours):
    now, found = at(start), []
    for _ in range(hours * 60):
        if is_due(automation, now):
            found.append(now.strftime("%d %H:%M"))
            automation.last_triggered_at = now
        now += timedelta(minutes=1)
    return found

def daily(schedule, zone, last):
    return SimpleNamespace(id="a1", enabled=True, last_triggered_at=at(last),
                           trigger={"schedule": schedule, "timezone": zone})
`;

function python(code: string, ...args: string[]) {
  const result = spawnSync(
    "python3",
    ["-c", `${SERVICE}\n${code}`, FIXES, ...args],
    { encoding: "utf-8" },
  );
  expect(result.stderr).toBe("");
  return JSON.parse(result.stdout);
}

const repoFile = (file: string) =>
  readFileSync(path.join(__dirname, "../..", file), "utf-8");

describe("where the fixes run", () => {
  it("the Docker image and the desktop app carry the file", () => {
    expect(repoFile("docker/Dockerfile")).toMatch(
      /^COPY .*scripts\/automation-schedule-fixes\.py .*\/opt\/agent-canvas\/scripts\/$/m,
    );
    expect(repoFile("docker/entrypoint.sh")).toContain(
      "/opt/agent-canvas/scripts/automation-schedule-fixes.py",
    );
    expect(repoFile("electron-builder.config.mjs")).toMatch(
      /from: "\.\.\/scripts",[^}]*"\*\*\/\*\.py"/,
    );
  });
});

const hasPython =
  spawnSync("python3", [
    "-c",
    "import zoneinfo; zoneinfo.ZoneInfo('Europe/Berlin')",
  ]).status === 0;

describe.skipIf(process.platform === "win32" || !hasPython)(
  "automation schedule fixes",
  () => {
    const SPRING = `print(json.dumps(runs(service_is_due, daily("30 2 * * *", "America/New_York", "2027-03-13T00:00"), "2027-03-13T00:00", 72)))`;

    it("a schedule inside the skipped hour runs once that night, not at every poll", () => {
      expect(python(SPRING, "unfixed").length).toBeGreaterThan(20);
      expect(python(SPRING)).toEqual(["13 07:31", "14 07:30", "15 06:31"]);
    });

    it("other schedules keep their local time across both clock changes", () => {
      expect(
        python(
          `print(json.dumps([runs(service_is_due, daily("0 9 * * *", "Europe/Berlin", start), start, 72) for start in ("2027-03-27T00:00", "2027-10-30T00:00")]))`,
        ),
      ).toEqual([
        ["27 08:01", "28 07:01", "29 07:01"],
        ["30 07:01", "31 08:01", "01 08:01"],
      ]);
    });

    const SWITCHED_ON = `
starts = fixes["ScheduleStarts"](None)
is_due = fixes["count_from_start"](service_is_due, previous, starts) if "unfixed" not in sys.argv else service_is_due
starts.mark("a1", at("2027-06-08T15:00"))
print(json.dumps(runs(is_due, daily("0 9 * * *", "UTC", "2027-06-01T09:00"), "2027-06-08T15:00", 24)))`;

    it("an automation switched on in the afternoon waits for tomorrow's 09:00", () => {
      expect(python(SWITCHED_ON, "unfixed")[0]).toBe("08 15:00");
      expect(python(SWITCHED_ON)).toEqual(["09 09:01"]);
    });

    it("a run missed while the computer was off is still caught up once", () => {
      expect(
        python(`
is_due = fixes["count_from_start"](service_is_due, previous, fixes["ScheduleStarts"](None))
print(json.dumps(runs(is_due, daily("0 9 * * *", "UTC", "2027-06-01T09:00"), "2027-06-04T15:00", 3)))`),
      ).toEqual(["04 15:00"]);
    });

    it("remembers the start across a restart of the service", () => {
      expect(
        python(`
file = os.path.join(tempfile.mkdtemp(), "starts.json")
fixes["ScheduleStarts"](file).mark("a1", at("2027-06-08T15:00"))
print(json.dumps(fixes["ScheduleStarts"](file).get("a1").isoformat()))`),
      ).toBe("2027-06-08T15:00:00+00:00");
    });
  },
);
