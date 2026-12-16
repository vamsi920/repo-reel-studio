/**
 * GitHub event triggers for the app. The builder lives in
 * scripts/automation-event-trigger.mjs so the GitHub event bridge scopes
 * triggers created outside the app with the same rules.
 */
import { repoSlug } from "../../scripts/automation-event-trigger.mjs";

export {
  CI_SOURCE,
  GITHUB_TRIGGER_EVENTS,
  buildGitHubEventTrigger,
  parseGitHubEventTrigger,
  repoClause,
  repoSlug,
} from "../../scripts/automation-event-trigger.mjs";

export type GitHubTriggerEvent =
  | "issue_opened"
  | "issue_comment"
  | "pr_opened"
  | "push"
  | "ci_failed";

/** The URL forms the automation service accepts, without spaces. */
const GIT_URL = /^(?:https?:\/\/[^\s/]+\/\S+|git@[^\s:]+:\S+)$/;

/**
 * Whether the text can name a repository at all: owner/repo, or a Git URL on
 * any host. It says nothing about the repository existing.
 */
export function isRepositoryReference(text: string): boolean {
  const value = text.trim();
  return repoSlug(value) !== null || GIT_URL.test(value);
}
