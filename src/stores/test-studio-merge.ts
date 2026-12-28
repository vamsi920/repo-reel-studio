/**
 * Every tab that has a Neo Test project open keeps its own copy of the
 * studio store and saves the whole copy on each change. A tab that had not
 * yet picked up another tab's "run finished" saved its stale copy over it:
 * the run went back to "running" in every tab, the studio showed Running and
 * a Stop button for good, `complete` was refused with `run_in_progress`, and
 * the next page load answered the finished run a second time (seen live,
 * 2026-12-27, project nt_a91e4e64 with two tabs open).
 *
 * A finished run never starts again, and a call once answered stays
 * answered, so a save may not undo either. `keepFinishedWork` applies that to
 * the text about to be saved, against the text already saved.
 */

const FINISHED_RUN = new Set(["done", "failed", "timeout"]);

interface SavedRun {
  id?: unknown;
  status?: unknown;
}

interface SavedProject {
  status?: unknown;
  runs?: SavedRun[];
  proof?: unknown;
  handledActionIds?: unknown[];
}

interface SavedState {
  state?: { projects?: Record<string, SavedProject> };
}

function parse(raw: string | null): SavedState | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as SavedState;
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

/** Returns `next` with what `previous` had already finished put back. */
export function keepFinishedWork(
  previous: string | null,
  next: string,
): { value: string; changed: boolean } {
  const before = parse(previous)?.state?.projects;
  const after = parse(next);
  const projects = after?.state?.projects;
  if (!before || !projects) return { value: next, changed: false };
  let changed = false;
  for (const [id, project] of Object.entries(projects)) {
    const old = before[id];
    if (!old || !Array.isArray(project?.runs)) continue;
    const finished = new Map(
      (old.runs ?? [])
        .filter((run) => FINISHED_RUN.has(String(run?.status)))
        .map((run) => [String(run.id), run]),
    );
    let restored = false;
    project.runs = project.runs.map((run) => {
      const done = finished.get(String(run?.id));
      if (run?.status === "running" && done) {
        restored = true;
        return done;
      }
      return run;
    });
    if (
      restored &&
      project.status === "running" &&
      !project.proof &&
      !project.runs.some((run) => run?.status === "running")
    ) {
      project.status = old.status === "running" ? "ready" : old.status;
    }
    const handled = Array.isArray(project.handledActionIds)
      ? project.handledActionIds
      : [];
    const lost = (old.handledActionIds ?? []).filter(
      (actionId) => !handled.includes(actionId),
    );
    // A call released on purpose (the page left before its run started) is
    // not in the old copy's list either, so this only brings back ids a
    // stale copy never knew about.
    if (lost.length && restored) {
      project.handledActionIds = [...lost, ...handled];
    }
    changed ||= restored;
  }
  return changed
    ? { value: JSON.stringify(after), changed }
    : { value: next, changed: false };
}
