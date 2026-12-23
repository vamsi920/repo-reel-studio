/**
 * Remembers, for this tab, which repositories are having their first Knowledge
 * generated. The job runs in the DeepWiki service, but the page waiting for it
 * is what stores the result, so a reload has to pick it up again: submitting
 * the same commit joins the running task or returns its finished result.
 */
const PREFIX = "neodevx.kt-generation:";
/** Longer than any generation; an older mark is a tab restored days later. */
const MAX_AGE_MS = 2 * 60 * 60 * 1000;

const keyFor = (backendId: string, repositoryId: string) =>
  `${PREFIX}${backendId}:${repositoryId}`;

export function markGenerationStarted(backendId: string, repositoryId: string) {
  try {
    sessionStorage.setItem(keyFor(backendId, repositoryId), String(Date.now()));
  } catch {
    // Storage is blocked or full: only the pick-up after a reload is lost.
  }
}

export function clearGenerationMark(backendId: string, repositoryId: string) {
  try {
    sessionStorage.removeItem(keyFor(backendId, repositoryId));
  } catch {
    // See markGenerationStarted.
  }
}

export function wasGenerating(backendId: string, repositoryId: string) {
  try {
    const startedAt = Number(
      sessionStorage.getItem(keyFor(backendId, repositoryId)),
    );
    return startedAt > 0 && Date.now() - startedAt < MAX_AGE_MS;
  } catch {
    return false;
  }
}
