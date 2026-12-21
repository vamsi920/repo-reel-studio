/**
 * GitHub event triggers for automations: how a plain-language choice ("when a
 * pull request is opened, branch starts with release/") becomes the service's
 * `{ type: "event", source, on, filter }` trigger, and how every GitHub
 * trigger is scoped to its own repository.
 *
 * Scoping matters because openhands-automation matches events by type and
 * JMESPath filter only: a push to repo X fired every push automation in the
 * org, including ones set up for repo Y. Devin ties each trigger to one
 * repository; NeoDevX now does the same by putting the repository in the
 * filter. The GitHub event bridge applies `scopeTriggerToRepo` to automations
 * created any other way (chat agent, API, older app versions).
 *
 * Plain JS in scripts/ (node: builtins only) because the app, the bridge, the
 * desktop app and the Docker image all need it; src/utils re-exports it.
 */

export const CI_SOURCE = "github-ci";

/** What GitHub puts before the branch name in a push event's `ref`. */
const BRANCH_REF = "refs/heads/";

/**
 * @typedef {"issue_opened" | "issue_comment" | "pr_opened" | "push" | "ci_failed"} GitHubTriggerEvent
 * @typedef {{ type: "event", source: string, on: string, filter?: string }} EventTrigger
 */

/** @type {Record<GitHubTriggerEvent, { source: string, on: string, match: (value: string) => string }>} */
const EVENTS = {
  issue_opened: {
    source: "github",
    on: "issues.opened",
    match: (v) => `icontains(issue.title, ${literal(v)})`,
  },
  issue_comment: {
    source: "github",
    on: "issue_comment.created",
    match: (v) => `icontains(comment.body, ${literal(v)})`,
  },
  pr_opened: {
    source: "github",
    on: "pull_request.opened",
    match: (v) => `starts_with(pull_request.head.ref, ${literal(v)})`,
  },
  push: {
    source: "github",
    on: "push",
    match: (v) => `ref == ${literal(`${BRANCH_REF}${v}`)}`,
  },
  ci_failed: {
    source: CI_SOURCE,
    on: "workflow_run.failure",
    match: (v) => `starts_with(workflow_run.head_branch, ${literal(v)})`,
  },
};

/** @type {GitHubTriggerEvent[]} */
export const GITHUB_TRIGGER_EVENTS = /** @type {GitHubTriggerEvent[]} */ (
  Object.keys(EVENTS)
);

/**
 * A JMESPath literal that stands for exactly `value`. In a raw string
 * ('...') only \' is an escape: a backslash cannot be doubled, and one
 * before a quote or at the end cannot be written at all. Text with a
 * backslash therefore goes into a JSON literal (`"..."`), its backticks
 * written as \u0060 so that they cannot end it.
 * @param {string} value
 */
function literal(value) {
  if (!value.includes("\\")) return `'${value.replace(/'/g, "\\'")}'`;
  return `\`${JSON.stringify(value).replace(/`/g, "\\u0060")}\``;
}

/**
 * owner/repo from a repo url or slug; null when it is not a GitHub repo.
 * @param {string | null | undefined} url
 */
export function repoSlug(url) {
  if (!url) return null;
  const m = String(url)
    .trim()
    .match(
      /^(?:https?:\/\/(?:www\.)?github\.com\/|git@github\.com:)?([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i,
    );
  return m ? `${m[1]}/${m[2]}` : null;
}

/**
 * Filter clause that limits a trigger to one repository.
 * @param {string} slug owner/repo
 */
export function repoClause(slug) {
  return `repository.full_name == ${literal(slug)}`;
}

/**
 * @param {string | undefined} filter
 * @param {string} slug
 */
function withRepoClause(filter, slug) {
  const clause = repoClause(slug);
  return filter?.trim() ? `${clause} && (${filter.trim()})` : clause;
}

/**
 * The trigger for a GitHub event, scoped to `repo`, with an optional
 * condition (`match`) whose meaning depends on the event: title contains,
 * comment contains, head branch starts with, pushed branch, CI branch starts
 * with.
 * @param {GitHubTriggerEvent} event
 * @param {string} repo owner/repo or a GitHub URL
 * @param {string} [match]
 * @returns {EventTrigger}
 */
export function buildGitHubEventTrigger(event, repo, match) {
  const spec = EVENTS[event];
  const slug = repoSlug(repo);
  if (!spec) throw new Error(`Unknown GitHub trigger event: ${event}`);
  if (!slug) throw new Error(`Not a GitHub repository: ${repo}`);
  const condition = match?.trim() ? spec.match(match.trim()) : undefined;
  return {
    type: "event",
    source: spec.source,
    on: spec.on,
    filter: withRepoClause(condition, slug),
  };
}

/**
 * The filter with every repository it compares against written the way GitHub
 * writes it: `==` is case-sensitive, GitHub's names are not.
 * @param {string | undefined} filter
 * @param {(slug: string) => string} canonicalName
 */
function withCanonicalNames(filter, canonicalName) {
  if (typeof filter !== "string") return filter;
  return filter.replace(REPO_COMPARISON, (whole, start, text) => {
    const slug = unliteral(text);
    const name = slug === null ? null : canonicalName(slug);
    return name === slug || name === null ? whole : start + literal(name);
  });
}

/**
 * The automation's trigger scoped to its one GitHub repository, or null when
 * it needs no change: not a GitHub/CI event trigger, already scoped, or not
 * exactly one GitHub repository to scope to.
 * @param {{ trigger?: any, preset_metadata?: { repos?: { url?: string }[] } }} automation
 * @param {(slug: string) => string} [canonicalName] GitHub's own spelling of
 *   a repository, where it is known; applied to the whole filter
 * @returns {EventTrigger | null}
 */
export function scopeTriggerToRepo(automation, canonicalName = (slug) => slug) {
  const trigger = automation.trigger;
  if (trigger?.type !== "event") return null;
  if (trigger.source !== "github" && trigger.source !== CI_SOURCE) return null;
  const slugs = (automation.preset_metadata?.repos ?? [])
    .map((r) => repoSlug(r.url))
    .filter(Boolean);
  let filter = withCanonicalNames(trigger.filter, canonicalName);
  if (slugs.length === 1) {
    const slug = canonicalName(slugs[0]);
    if (!isScopedTo(filter, slug)) filter = withRepoClause(filter, slug);
  }
  return filter === trigger.filter ? null : { ...trigger, filter };
}

/**
 * Index just past the parenthesised group that opens at `start`, skipping
 * JMESPath string literals; -1 when the group never closes.
 * @param {string} text
 * @param {number} start index of "("
 */
function closingParenEnd(text, start) {
  let depth = 0;
  let quote = "";
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = "";
    } else if (ch === "'" || ch === "`" || ch === '"') {
      quote = ch;
    } else if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

/**
 * True only when the filter is exactly the repository clause, or the clause
 * AND one parenthesised condition (the shape `withRepoClause` writes). A
 * filter that merely mentions `repository.full_name` (an exclusion, an OR)
 * still matches other repositories, so it is not scoped. Letter case is
 * ignored, as GitHub does: the same repository must not be added twice.
 * @param {unknown} filter
 * @param {string} slug
 */
function isScopedTo(filter, slug) {
  if (typeof filter !== "string") return false;
  const text = filter.trim();
  const clause = repoClause(slug);
  if (text.toLowerCase() === clause.toLowerCase()) return true;
  const prefix = `${clause} && (`;
  if (text.slice(0, prefix.length).toLowerCase() !== prefix.toLowerCase())
    return false;
  return closingParenEnd(text, prefix.length - 1) === text.length;
}

/**
 * The text a literal written by `literal` stands for; null when it is not
 * one. Versions before JSON literals doubled a backslash inside '...', which
 * never matched: those read as the single backslash the user typed, so that
 * saving the trigger again repairs it.
 * @param {string} text
 * @returns {string | null}
 */
function unliteral(text) {
  if (text.startsWith("'"))
    return text.slice(1, -1).replace(/\\(['\\])/g, "$1");
  try {
    const value = JSON.parse(text.slice(1, -1));
    return typeof value === "string" ? value : null;
  } catch {
    return null;
  }
}

const LITERAL = "('(?:[^'\\\\]|\\\\.)*'|`(?:[^`\\\\]|\\\\.)*`)";

const REPO_COMPARISON = new RegExp(
  `(repository\\.full_name\\s*==\\s*)${LITERAL}`,
  "gs",
);

/** @type {Record<GitHubTriggerEvent, RegExp>} */
const MATCH_PATTERNS = {
  issue_opened: new RegExp(`^icontains\\(issue\\.title, ${LITERAL}\\)$`, "s"),
  issue_comment: new RegExp(`^icontains\\(comment\\.body, ${LITERAL}\\)$`, "s"),
  pr_opened: new RegExp(
    `^starts_with\\(pull_request\\.head\\.ref, ${LITERAL}\\)$`,
    "s",
  ),
  push: new RegExp(`^ref == ${LITERAL}$`, "s"),
  ci_failed: new RegExp(
    `^starts_with\\(workflow_run\\.head_branch, ${LITERAL}\\)$`,
    "s",
  ),
};

/**
 * The plain-language form of a trigger built by `buildGitHubEventTrigger`,
 * or null when the trigger was written some other way (a hand-written
 * filter, Jira, a custom webhook) and can only be shown as-is.
 * @param {any} trigger
 * @returns {{ event: GitHubTriggerEvent, repo: string, match: string } | null}
 */
export function parseGitHubEventTrigger(trigger) {
  if (trigger?.type !== "event") return null;
  const event = GITHUB_TRIGGER_EVENTS.find(
    (e) => EVENTS[e].source === trigger.source && EVENTS[e].on === trigger.on,
  );
  if (!event || typeof trigger.filter !== "string") return null;
  const scoped = new RegExp(
    `^repository\\.full_name == ${LITERAL}(?: && \\((.*)\\))?$`,
    "s",
  ).exec(trigger.filter.trim());
  if (!scoped) return null;
  const repo = unliteral(scoped[1]);
  if (repo === null) return null;
  if (scoped[2] === undefined) return { event, repo, match: "" };
  const condition = MATCH_PATTERNS[event].exec(scoped[2]);
  const value = condition && unliteral(condition[1]);
  if (value === null) return null;
  if (event !== "push") return { event, repo, match: value };
  return value.startsWith(BRANCH_REF)
    ? { event, repo, match: value.slice(BRANCH_REF.length) }
    : null;
}
