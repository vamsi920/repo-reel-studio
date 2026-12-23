"""Corrects how openhands-automation decides that a schedule is due.

Run inside the automation service before it starts (see AUTOMATION_SERVER_BOOT
in scripts/dev-with-automation.mjs and docker/entrypoint.sh). Two faults, both
of which start agent runs, and spend money, nobody asked for:

1. The night the clocks go forward. A schedule inside the skipped hour, for
   example 02:30 in New York, has no such local time that day. The service
   placed its "previous" run up to half an hour in the future, which counts as
   due at every poll: a new run every 5 seconds until that time had passed.
2. Switching an automation on, or changing its schedule. The service compared
   with the last run, however old, so a 09:00 automation that was off for a
   week ran the moment it was switched on at 15:00. A schedule now counts from
   that moment, as it already did for a new automation. Runs missed while the
   computer was off are still caught up once.
"""

import json
import os
import sys
from datetime import datetime, timedelta, timezone as tz


def _starts_path():
    url = os.environ.get("AUTOMATION_DB_URL", "")
    if not url.startswith("sqlite") or ":///" not in url:
        return None
    return url.split(":///", 1)[1] + ".schedule-starts.json"


class ScheduleStarts:
    """When each schedule last began to count; survives a restart."""

    def __init__(self, path):
        self.path = path
        self.starts = {}
        try:
            with open(path, encoding="utf-8") as file:
                self.starts = json.load(file)
        except (OSError, TypeError, ValueError):
            pass

    def mark(self, automation_id, moment):
        self.starts[str(automation_id)] = moment.isoformat()
        if not self.path:
            return
        try:
            with open(self.path + ".tmp", "w", encoding="utf-8") as file:
                json.dump(self.starts, file)
            os.replace(self.path + ".tmp", self.path)
        except OSError as error:
            print("neodevex: schedule start not saved:", error, file=sys.stderr)

    def get(self, automation_id):
        saved = self.starts.get(str(automation_id))
        return datetime.fromisoformat(saved) if saved else None


def never_in_the_future(previous_fire_time, utcnow):
    """Wraps get_prev_fire_time so that its answer really lies in the past."""

    def fixed(cron_schedule, timezone="UTC", base_time=None):
        base = base_time or utcnow()
        if base.tzinfo is None:
            base = base.replace(tzinfo=tz.utc)
        fire = previous_fire_time(cron_schedule, timezone, base)
        # A skipped hour is behind us once the clock is read an hour earlier.
        for hours in (1, 2, 3):
            if fire <= base:
                break
            fire = previous_fire_time(
                cron_schedule, timezone, base - timedelta(hours=hours)
            )
        return fire

    return fixed


def count_from_start(is_due, previous_fire_time, starts):
    """Wraps is_automation_due: nothing is due from before the start."""

    def fixed(automation, now=None):
        if not is_due(automation, now):
            return False
        start = starts.get(getattr(automation, "id", None))
        if start is None:
            return True
        trigger = automation.trigger
        fire = previous_fire_time(
            trigger.get("schedule"), trigger.get("timezone", "UTC"), now
        )
        return fire > start

    return fixed


def apply():
    from openhands.automation import scheduler
    from openhands.automation.models import Automation
    from openhands.automation.utils import cron
    from sqlalchemy import event

    starts = ScheduleStarts(_starts_path())
    cron.get_prev_fire_time = never_in_the_future(cron.get_prev_fire_time, cron.utcnow)
    scheduler.is_automation_due = count_from_start(
        cron.is_automation_due, cron.get_prev_fire_time, starts
    )

    def on_change(automation, value, old, _initiator):
        # A new automation has no id yet, and counts from its creation.
        if automation.id is None or value == old:
            return
        if value is not False:
            starts.mark(automation.id, datetime.now(tz.utc))

    # active_history: `old` is then the stored value, not "unknown".
    event.listen(Automation.enabled, "set", on_change, active_history=True)
    event.listen(Automation.trigger, "set", on_change, active_history=True)


if __name__ == "__main__":
    apply()
