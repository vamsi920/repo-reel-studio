// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  buildGitHubEventTrigger,
  parseGitHubEventTrigger,
  scopeTriggerToRepo,
} from "../../scripts/automation-event-trigger.mjs";

describe("buildGitHubEventTrigger", () => {
  it.each([
    [
      "issue_comment",
      "/bench",
      "issue_comment.created",
      "repository.full_name == 'acme/app' && (icontains(comment.body, '/bench'))",
    ],
    [
      "pr_opened",
      "release/",
      "pull_request.opened",
      "repository.full_name == 'acme/app' && (starts_with(pull_request.head.ref, 'release/'))",
    ],
    [
      "push",
      "main",
      "push",
      "repository.full_name == 'acme/app' && (ref == 'refs/heads/main')",
    ],
  ] as const)(
    "builds a %s trigger scoped to its repository",
    (event, match, on, filter) => {
      expect(
        buildGitHubEventTrigger(event, "https://github.com/acme/app", match),
      ).toEqual({
        type: "event",
        source: "github",
        on,
        filter,
      });
    },
  );

  it("sends failed CI to the github-ci source and escapes quotes in conditions", () => {
    const trigger = buildGitHubEventTrigger("ci_failed", "acme/app", "it's");

    expect(trigger.source).toBe("github-ci");
    expect(trigger.on).toBe("workflow_run.failure");
    expect(trigger.filter).toBe(
      "repository.full_name == 'acme/app' && (starts_with(workflow_run.head_branch, 'it\\'s'))",
    );
  });

  // BF-238: in JMESPath only \' is an escape inside '...', so a doubled
  // backslash matched two backslashes and the condition never held. A JSON
  // literal carries any text (checked against python jmespath 1.x).
  it("writes a condition with a backslash as a JSON literal", () => {
    const trigger = buildGitHubEventTrigger(
      "issue_opened",
      "acme/app",
      String.raw`C:\temp`,
    );

    expect(trigger.filter).toBe(
      "repository.full_name == 'acme/app' && (icontains(issue.title, `\"C:\\\\temp\"`))",
    );
  });

  it("rejects a repository that is not on GitHub", () => {
    expect(() =>
      buildGitHubEventTrigger("issue_opened", "https://gitlab.com/acme/app"),
    ).toThrow(/Not a GitHub repository/);
  });
});

describe("scopeTriggerToRepo", () => {
  const repos = { repos: [{ url: "https://github.com/acme/app" }] };

  // The service matched events by type and filter only, so this automation
  // also fired for /bench comments in every other watched repository.
  it("adds the repository to an unscoped GitHub trigger, keeping its filter", () => {
    const scoped = scopeTriggerToRepo({
      trigger: {
        type: "event",
        source: "github",
        on: "issue_comment.created",
        filter: "icontains(comment.body, '/bench')",
      },
      preset_metadata: repos,
    });

    expect(scoped?.filter).toBe(
      "repository.full_name == 'acme/app' && (icontains(comment.body, '/bench'))",
    );
    expect(
      scopeTriggerToRepo({ trigger: scoped, preset_metadata: repos }),
    ).toBeNull();
  });

  it.each([
    ["a cron trigger", { trigger: { type: "cron" }, preset_metadata: repos }],
    [
      "a Jira trigger",
      { trigger: { type: "event", source: "jira" }, preset_metadata: repos },
    ],
    [
      "an automation with two repositories",
      {
        trigger: { type: "event", source: "github", on: "push" },
        preset_metadata: {
          repos: [{ url: "acme/app" }, { url: "acme/web" }],
        },
      },
    ],
  ])("leaves %s unchanged", (_label, automation) => {
    expect(scopeTriggerToRepo(automation)).toBeNull();
  });
});

describe("scopeTriggerToRepo with GitHub's own spelling", () => {
  const canonical = (slug: string) =>
    ["acme/app", "acme/old-app"].includes(slug.toLowerCase())
      ? "acme/app"
      : slug;

  // GitHub names ignore case, JMESPath's == does not.
  it("does not scope a second time a filter that differs only in case", () => {
    expect(
      scopeTriggerToRepo({
        trigger: buildGitHubEventTrigger("push", "acme/app", "main"),
        preset_metadata: { repos: [{ url: "Acme/App" }] },
      }),
    ).toBeNull();
  });

  it("writes the canonical name everywhere the filter compares it, and nowhere else", () => {
    const scoped = scopeTriggerToRepo(
      {
        trigger: {
          type: "event",
          source: "github",
          on: "issues.opened",
          filter:
            "repository.full_name=='Acme/App' || repository.full_name == 'acme/old-app' || issue.title == 'Acme/App'",
        },
        preset_metadata: {
          repos: [{ url: "Acme/App" }, { url: "acme/web" }],
        },
      },
      canonical,
    );

    expect(scoped?.filter).toBe(
      "repository.full_name=='acme/app' || repository.full_name == 'acme/app' || issue.title == 'Acme/App'",
    );
  });
});

describe("parseGitHubEventTrigger", () => {
  it.each([
    ["issue_opened", ""],
    ["issue_comment", "/neo"],
    ["pr_opened", "release/"],
    ["push", "main"],
    ["ci_failed", "it's"],
    ["issue_opened", String.raw`C:\temp`],
    ["issue_comment", "it\\'s \\"],
    ["issue_comment", 'a`b\\`c "d"'],
    ["issue_comment", "two\nlines"],
    ["push", String.raw`odd\branch`],
  ] as const)(
    "round-trips a %s trigger built by the app: %j",
    (event, match) => {
      const trigger = buildGitHubEventTrigger(event, "acme/app", match);

      expect(parseGitHubEventTrigger(trigger)).toEqual({
        event,
        repo: "acme/app",
        match,
      });
    },
  );

  it("reads the doubled backslash older versions wrote as the one typed", () => {
    expect(
      parseGitHubEventTrigger({
        type: "event",
        source: "github",
        on: "issues.opened",
        filter:
          "repository.full_name == 'acme/app' && (icontains(issue.title, 'C:\\\\temp'))",
      }),
    ).toMatchObject({ match: String.raw`C:\temp` });
  });

  it("returns null for a hand-written filter it cannot show as a simple condition", () => {
    expect(
      parseGitHubEventTrigger({
        type: "event",
        source: "github",
        on: "issue_comment.created",
        filter:
          "repository.full_name == 'acme/app' && (contains(comment.body, 'x') || sender.login == 'bot')",
      }),
    ).toBeNull();
  });
});
