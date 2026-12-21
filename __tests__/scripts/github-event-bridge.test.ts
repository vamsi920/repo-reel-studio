// @vitest-environment node
import { createHmac } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CI_SOURCE,
  createBridge,
  freshItems,
  repoSlug,
  sign,
  watchedRepos,
} from "../../scripts/github-event-bridge.mjs";
import { withDeliveryContract } from "../../scripts/automation-delivery-contract.mjs";

const REPO = {
  id: 1,
  name: "app",
  full_name: "acme/app",
  default_branch: "main",
  owner: { login: "acme" },
};
const USER = { login: "dev", id: 7 };

describe("github event bridge helpers", () => {
  it("only watches repos of enabled GitHub-triggered automations", () => {
    const repos = watchedRepos([
      {
        enabled: true,
        org_id: "o1",
        trigger: { type: "event", source: "github" },
        preset_metadata: { repos: [{ url: "https://github.com/acme/app" }] },
      },
      {
        enabled: false,
        org_id: "o1",
        trigger: { type: "event", source: "github" },
        preset_metadata: { repos: [{ url: "https://github.com/acme/off" }] },
      },
      {
        enabled: true,
        org_id: "o1",
        trigger: { type: "cron" },
        preset_metadata: { repos: [{ url: "https://github.com/acme/cron" }] },
      },
    ]);

    expect([...repos]).toEqual([["acme/app", "o1"]]);
    expect(repoSlug("git@github.com:acme/app.git")).toBe("acme/app");
    expect(repoSlug("https://gitlab.com/acme/app")).toBeNull();
  });

  it("returns only items newer than the cursor that were not already sent", () => {
    const items = [
      { id: 1, created_at: "2026-10-08T10:00:00Z" },
      { id: 2, created_at: "2026-10-08T12:00:00Z" },
      { id: 3, created_at: "2026-10-08T12:05:00Z" },
    ];

    const fresh = freshItems(items, "2026-10-08T11:00:00Z", new Set(["3"]));

    expect(fresh.map((i) => i.id)).toEqual([2]);
  });

  it("signs the exact body the way GitHub does", () => {
    const body = '{"payload":{}}';
    const expected = createHmac("sha256", "s3cret").update(body).digest("hex");

    expect(sign(body, "s3cret")).toBe(`sha256=${expected}`);
  });
});

describe("github event bridge tick", () => {
  function fakeFetch(
    github: Record<string, unknown>,
    posts: { url: string; body: string; headers: Record<string, string> }[],
  ) {
    return async (
      url: string,
      init: {
        method?: string;
        body?: string;
        headers?: Record<string, string>;
      } = {},
    ) => {
      const reply = (status: number, data: unknown) => ({
        ok: status < 400,
        status,
        text: async () =>
          typeof data === "string" ? data : JSON.stringify(data),
      });
      if (url.includes("/runs?")) return reply(200, { runs: [] });
      if (init.method === "PATCH") return reply(200, {});
      if (url.includes("/api/automation/v1?")) {
        return reply(200, {
          automations: [
            {
              id: "auto-1",
              enabled: true,
              org_id: "org-1",
              trigger: {
                type: "event",
                source: "github",
                on: "issue_comment.created",
              },
              preset_metadata: {
                repos: [{ url: "https://github.com/acme/app" }],
              },
            },
          ],
        });
      }
      if (url.endsWith("/api/settings/secrets/GITHUB_TOKEN"))
        return reply(200, "gho_test");
      if (url === "https://api.github.com/user") {
        const auth = init.headers?.Authorization ?? "";
        return auth.endsWith("expired") ? reply(401, {}) : reply(200, USER);
      }
      if (url.includes("/v1/events/")) {
        posts.push({ url, body: init.body ?? "", headers: init.headers ?? {} });
        return reply(200, { matched: 1 });
      }
      const path = url
        .replace("https://api.github.com/repos/acme/app", "")
        .split("?")[0];
      if (path in github) return reply(200, github[path]);
      return reply(404, { message: `unexpected ${url}` });
    };
  }

  it("forwards a new issue comment as a signed github event, once", async () => {
    const posts: {
      url: string;
      body: string;
      headers: Record<string, string>;
    }[] = [];
    const state = join(mkdtempSync(join(tmpdir(), "bridge-")), "state.json");
    const comment = {
      id: 99,
      created_at: "2099-01-01T00:00:00Z",
      body: "/bench",
      user: USER,
      issue_url: "https://api.github.com/repos/acme/app/issues/5",
    };
    const github = {
      "": REPO,
      "/issues": [],
      "/issues/comments": [comment],
      "/issues/5": { number: 5, title: "Bug", user: USER },
      "/pulls": [],
      "/branches/main": { commit: { sha: "abc" } },
      "/actions/runs": { workflow_runs: [] },
    };
    const env = {
      AUTOMATION_URL: "http://auto",
      AGENT_SERVER_URL: "http://agent",
      SESSION_API_KEY: "k",
      AUTOMATION_WEBHOOK_SECRET: "whsec",
      GITHUB_BRIDGE_STATE: state,
      HOME: tmpdir(),
    };
    const quiet = { log: () => {}, error: () => {} };
    const bridge = createBridge(
      env,
      fakeFetch(github, posts) as typeof fetch,
      quiet,
    );
    bridge.state.repos["acme/app"] = {
      since: "2026-01-01T00:00:00Z",
      seen: [],
      head: "abc",
    };

    await bridge.tick();
    await bridge.tick();

    expect(posts).toHaveLength(1);
    expect(posts[0].url).toBe(
      "http://auto/api/automation/v1/events/org-1/github",
    );
    const body = JSON.parse(posts[0].body);
    expect(body.payload).toMatchObject({
      action: "created",
      comment: { id: 99 },
      issue: { number: 5 },
      repository: { full_name: "acme/app" },
    });
    expect(posts[0].headers["X-Hub-Signature-256"]).toBe(
      sign(posts[0].body, "whsec"),
    );
  });

  // GitHub serves lists from a cache for up to 60 s; an issue first seen by
  // a poll that ran after the cursor passed its timestamp was never sent.
  it("still forwards an item that appears after the cursor passed it", async () => {
    const posts: {
      url: string;
      body: string;
      headers: Record<string, string>;
    }[] = [];
    const now = Date.now();
    const lateComment = {
      id: 42,
      created_at: new Date(now - 2 * 60 * 1000).toISOString(),
      user: USER,
      issue_url: "https://api.github.com/repos/acme/app/issues/5",
    };
    const github = {
      "": REPO,
      "/issues": [],
      "/issues/comments": [lateComment],
      "/issues/5": { number: 5, user: USER },
      "/pulls": [],
      "/branches/main": { commit: { sha: "abc" } },
      "/actions/runs": { workflow_runs: [] },
    };
    const bridge = createBridge(
      {
        AUTOMATION_URL: "http://auto",
        AGENT_SERVER_URL: "http://agent",
        SESSION_API_KEY: "k",
        AUTOMATION_WEBHOOK_SECRET: "whsec",
        GITHUB_BRIDGE_STATE: join(
          mkdtempSync(join(tmpdir(), "bridge-")),
          "s.json",
        ),
        HOME: tmpdir(),
      },
      fakeFetch(github, posts) as typeof fetch,
      { log: () => {}, error: () => {} },
    );
    bridge.state.repos["acme/app"] = {
      since: new Date(now - 30 * 1000).toISOString(),
      seen: [],
      head: "abc",
    };

    await bridge.tick();

    expect(posts).toHaveLength(1);
  });

  it("skips a credential GitHub rejects and uses the next one", async () => {
    const posts: {
      url: string;
      body: string;
      headers: Record<string, string>;
    }[] = [];
    const logs: string[] = [];
    const errors: string[] = [];
    const comment = {
      id: 1,
      created_at: "2099-01-01T00:00:00Z",
      user: USER,
      issue_url: "https://api.github.com/repos/acme/app/issues/5",
    };
    const github = {
      "": REPO,
      "/issues": [],
      "/issues/comments": [comment],
      "/issues/5": { number: 5, user: USER },
      "/pulls": [],
      "/branches/main": { commit: { sha: "abc" } },
      "/actions/runs": { workflow_runs: [] },
    };
    const bridge = createBridge(
      {
        AUTOMATION_URL: "http://auto",
        AGENT_SERVER_URL: "http://agent",
        SESSION_API_KEY: "k",
        AUTOMATION_WEBHOOK_SECRET: "whsec",
        GITHUB_TOKEN: "gho_expired",
        GITHUB_BRIDGE_STATE: join(
          mkdtempSync(join(tmpdir(), "bridge-")),
          "s.json",
        ),
        HOME: tmpdir(),
      },
      fakeFetch(github, posts) as typeof fetch,
      {
        log: (m: string) => logs.push(m),
        error: (m: string) => errors.push(m),
      },
    );
    bridge.state.repos["acme/app"] = {
      since: "2026-01-01T00:00:00Z",
      seen: [],
      head: "abc",
    };

    await bridge.tick();

    expect(
      errors.some((m) => m.includes("rejected the credential from env")),
    ).toBe(true);
    expect(
      logs.some((m) => m.includes("credentials from app connection")),
    ).toBe(true);
    expect(posts).toHaveLength(1);
  });

  it("does nothing without the webhook secret", async () => {
    const posts: {
      url: string;
      body: string;
      headers: Record<string, string>;
    }[] = [];
    const errors: string[] = [];
    const bridge = createBridge(
      {
        HOME: tmpdir(),
        GITHUB_BRIDGE_STATE: join(
          mkdtempSync(join(tmpdir(), "bridge-")),
          "s.json",
        ),
      },
      fakeFetch({}, posts) as typeof fetch,
      { log: () => {}, error: (m: string) => errors.push(m) },
    );

    await bridge.tick();

    expect(posts).toHaveLength(0);
    expect(errors.join("\n")).toContain("AUTOMATION_WEBHOOK_SECRET");
    expect(CI_SOURCE).toBe("github-ci");
  });
});

describe("github event bridge delivery contract backfill", () => {
  it("adds the contract to an automation created outside the app, once", async () => {
    const patches: { url: string; body: string }[] = [];
    let prompt = "Every weekday, triage new issues.";
    const reply = (data: unknown) => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(data),
    });
    const fetchImpl = async (
      url: string,
      init: { method?: string; body?: string } = {},
    ) => {
      if (init.method === "PATCH") {
        patches.push({ url, body: init.body ?? "" });
        prompt = JSON.parse(init.body ?? "{}").prompt;
        return reply({});
      }
      if (url.includes("/runs?")) return reply({ runs: [] });
      return reply({
        automations: [
          { id: "a1", name: "Triage", enabled: true, prompt, trigger: {} },
        ],
      });
    };
    const bridge = createBridge(
      {
        HOME: tmpdir(),
        GITHUB_BRIDGE_STATE: join(
          mkdtempSync(join(tmpdir(), "bridge-")),
          "s.json",
        ),
      },
      fetchImpl as unknown as typeof fetch,
      { log: () => {}, error: () => {} },
    );

    await bridge.tick();
    await bridge.tick();

    expect(patches).toHaveLength(1);
    expect(patches[0].url).toBe("http://127.0.0.1:18001/api/automation/v1/a1");
    expect(JSON.parse(patches[0].body).prompt).toBe(
      withDeliveryContract("Every weekday, triage new issues."),
    );
  });
});

describe("github event bridge conditional polling", () => {
  it("revalidates GitHub reads with ETags so unchanged polls cost no rate limit", async () => {
    const conditional: string[] = [];
    const json = (status: number, data: unknown, etag?: string) => ({
      ok: status < 400,
      status,
      headers: new Headers(etag ? { etag } : {}),
      text: async () => (status === 304 ? "" : JSON.stringify(data)),
    });
    const fetchImpl = async (
      url: string,
      init: { method?: string; headers?: Record<string, string> } = {},
    ) => {
      if (url.includes("/api/automation/v1/") && url.includes("/runs?"))
        return json(200, { runs: [] });
      if (url.includes("/api/automation/v1?"))
        return json(200, {
          automations: [
            {
              id: "a1",
              enabled: true,
              org_id: "o1",
              trigger: {
                type: "event",
                source: "github",
                filter: "repository.full_name == 'acme/app'",
              },
              preset_metadata: {
                repos: [{ url: "https://github.com/acme/app" }],
              },
            },
          ],
        });
      if (url === "https://api.github.com/user") return json(200, USER);
      if (url.startsWith("https://api.github.com/")) {
        const tag = init.headers?.["If-None-Match"];
        if (tag) {
          conditional.push(url);
          return json(304, null);
        }
        const path = url
          .replace("https://api.github.com/repos/acme/app", "")
          .split("?")[0];
        const bodies: Record<string, unknown> = {
          "": REPO,
          "/issues": [],
          "/issues/comments": [],
          "/pulls": [],
          "/branches/main": { commit: { sha: "abc" } },
          "/actions/runs": { workflow_runs: [] },
        };
        return json(200, bodies[path], `"${path}-v1"`);
      }
      return json(200, {});
    };
    const bridge = createBridge(
      {
        AUTOMATION_WEBHOOK_SECRET: "s",
        GITHUB_TOKEN: "gho_ok",
        HOME: tmpdir(),
        GITHUB_BRIDGE_STATE: join(
          mkdtempSync(join(tmpdir(), "bridge-")),
          "s.json",
        ),
      },
      fetchImpl as unknown as typeof fetch,
      { log: () => {}, error: () => {} },
    );

    await bridge.tick();
    await bridge.tick();

    // Every GitHub read on the second tick is conditional and answered 304.
    expect(conditional).toHaveLength(6);
    expect(conditional.every((u) => !u.includes("since="))).toBe(true);
  });
});

describe("github event bridge delivery when something fails", () => {
  const AUTO = {
    id: "a1",
    name: "Triage",
    enabled: true,
    org_id: "o1",
    trigger: {
      type: "event",
      source: "github",
      on: "issues.opened",
      filter: "repository.full_name == 'acme/app'",
    },
    preset_metadata: { repos: [{ url: "https://github.com/acme/app" }] },
  };
  const ISSUE = {
    id: 11,
    number: 5,
    title: "Bug",
    created_at: "2099-01-01T00:00:00Z",
    user: USER,
  };

  /** `fail(path, posts)` returns an HTTP status to fail that call with. */
  function setup(
    fail: (path: string, attempt: number) => number | undefined,
    { head = "abc", automations = [AUTO] as unknown[] } = {},
  ) {
    const delivered: { ref?: string; issue?: { id: number } }[] = [];
    const patched: string[] = [];
    const attempts: Record<string, number> = {};
    const github: Record<string, unknown> = {
      "": REPO,
      "/issues": [ISSUE],
      "/issues/comments": [],
      "/pulls": [],
      "/branches/main": { commit: { sha: head } },
      "/actions/runs": { workflow_runs: [] },
      [`/compare/abc...${head}`]: { commits: [] },
    };
    const reply = (status: number, data: unknown) => ({
      ok: status < 400,
      status,
      text: async () => JSON.stringify(data),
    });
    const fetchImpl = async (
      url: string,
      init: { method?: string; body?: string } = {},
    ) => {
      const path = url
        .replace("https://api.github.com/repos/acme/app", "")
        .replace("http://auto", "")
        .split("?")[0];
      attempts[path] = (attempts[path] ?? 0) + 1;
      const status = fail(path, attempts[path]);
      if (status) return reply(status, { message: "failed" });
      if (init.method === "PATCH" && path.startsWith("/api/automation/v1/")) {
        patched.push(path);
        return reply(200, {});
      }
      if (url.includes("/runs?") && url.startsWith("http://auto"))
        return reply(200, { runs: [] });
      if (url.includes("/api/automation/v1?"))
        return reply(200, { automations });
      if (url.includes("/v1/events/")) {
        delivered.push(JSON.parse(init.body ?? "{}").payload);
        return reply(200, { matched: 1 });
      }
      if (url.startsWith("https://api.github.com/repos/"))
        return path in github ? reply(200, github[path]) : reply(404, {});
      return reply(200, {});
    };
    const bridge = createBridge(
      {
        AUTOMATION_URL: "http://auto",
        AGENT_SERVER_URL: "http://agent",
        AUTOMATION_WEBHOOK_SECRET: "s",
        GITHUB_TOKEN: "gho_ok",
        HOME: tmpdir(),
        GITHUB_BRIDGE_STATE: join(
          mkdtempSync(join(tmpdir(), "bridge-")),
          "s.json",
        ),
      },
      fetchImpl as unknown as typeof fetch,
      { log: () => {}, error: () => {} },
    );
    bridge.state.repos["acme/app"] = {
      since: "2026-01-01T00:00:00Z",
      seen: [],
      head: "abc",
    };
    return { bridge, delivered, patched };
  }

  it("sends an issue and a push again when the backend refused them once", async () => {
    const { bridge, delivered } = setup(
      (path, attempt) =>
        path.includes("/v1/events/") && attempt <= 2 ? 503 : undefined,
      { head: "def" },
    );

    await bridge.tick();
    expect(delivered).toEqual([]);
    await bridge.tick();
    await bridge.tick();

    expect(delivered.map((d) => d.issue?.id ?? d.ref)).toEqual([
      11,
      "refs/heads/main",
    ]);
  });

  it("delivers a new issue once although another GitHub read keeps failing", async () => {
    const { bridge, delivered } = setup((path) =>
      path === "/issues/comments" ? 502 : undefined,
    );

    await bridge.tick();
    await bridge.tick();

    expect(delivered.map((d) => d.issue?.id)).toEqual([11]);
  });

  it("still reports a push whose previous commit a force-push removed", async () => {
    const { bridge, delivered } = setup(
      (path) => (path.startsWith("/compare/") ? 404 : undefined),
      { head: "def" },
    );

    await bridge.tick();
    await bridge.tick();

    expect(delivered.filter((d) => d.ref)).toEqual([
      expect.objectContaining({ before: "abc", after: "def", commits: [] }),
    ]);
  });

  it("scopes the other automations when one update is rejected", async () => {
    const unscoped = {
      ...AUTO,
      trigger: { type: "event", source: "github", on: "push" },
    };
    const { bridge, patched } = setup(
      (path) => (path === "/api/automation/v1/bad" ? 422 : undefined),
      {
        automations: [
          { ...unscoped, id: "bad" },
          { ...unscoped, id: "good" },
        ],
      },
    );

    await bridge.tick();

    expect(patched).toContain("/api/automation/v1/good");
  });
});

describe("github event bridge: which events a repository starts with", () => {
  const minutesAgo = (m: number) =>
    new Date(Date.now() - m * 60_000).toISOString();
  const watching = (url: string, filterRepo: string) => ({
    id: "a1",
    name: "Triage",
    enabled: true,
    org_id: "o1",
    trigger: {
      type: "event",
      source: "github",
      on: "issues.opened",
      filter: `repository.full_name == '${filterRepo}'`,
    },
    preset_metadata: { repos: [{ url }] },
  });
  const issue = (id: number, createdAt: string) => ({
    id,
    number: id,
    title: "Bug",
    created_at: createdAt,
    user: USER,
  });

  /**
   * A service that keeps the triggers it is sent and a GitHub that, like the
   * real one, finds `acme/app` under any spelling and under its former name.
   */
  function setup(
    automation = watching("https://github.com/acme/app", "acme/app"),
  ) {
    const automations = [automation];
    const issues: ReturnType<typeof issue>[] = [];
    const runs: Record<string, unknown>[] = [];
    /** What was delivered, with the trigger filter in force at that moment. */
    const delivered: { id?: number; run?: number; filter: string }[] = [];
    const statePath = join(
      mkdtempSync(join(tmpdir(), "bridge-")),
      "state.json",
    );
    const reply = (status: number, data: unknown) => ({
      ok: status < 400,
      status,
      text: async () => JSON.stringify(data),
    });
    const fetchImpl = async (
      url: string,
      init: { method?: string; body?: string } = {},
    ) => {
      if (init.method === "PATCH" && url.startsWith("http://auto")) {
        const target = automations.find((a) => url.endsWith(`/${a.id}`));
        Object.assign(target ?? {}, JSON.parse(init.body ?? "{}"));
        return reply(200, {});
      }
      if (url.includes("/v1/webhooks"))
        return reply(200, { webhook_secret: "ci" });
      if (url.includes("/v1/events/")) {
        const body = JSON.parse(init.body ?? "{}");
        delivered.push({
          id: body.payload?.issue?.id,
          run: body.workflow_run?.id,
          filter: automations[0].trigger.filter,
        });
        return reply(200, { matched: 1 });
      }
      if (url.includes("/api/automation/v1?"))
        return reply(200, { automations });
      if (url.startsWith("http://auto")) return reply(200, { runs: [] });
      const repoPath =
        /^https:\/\/api\.github\.com\/repos\/(?:acme\/app|acme\/old-app)([^?]*)/i.exec(
          url,
        );
      if (!repoPath) return reply(200, {});
      const bodies: Record<string, unknown> = {
        "": REPO,
        "/issues": issues,
        "/issues/comments": [],
        "/pulls": [],
        "/branches/main": { commit: { sha: "abc" } },
        "/actions/runs": { workflow_runs: runs },
      };
      return reply(200, bodies[repoPath[1]]);
    };
    const start = () =>
      createBridge(
        {
          AUTOMATION_URL: "http://auto",
          AGENT_SERVER_URL: "http://agent",
          AUTOMATION_WEBHOOK_SECRET: "s",
          GITHUB_TOKEN: "gho_ok",
          HOME: tmpdir(),
          GITHUB_BRIDGE_STATE: statePath,
        },
        fetchImpl as unknown as typeof fetch,
        { log: () => {}, error: () => {} },
      );
    return { automations, issues, runs, delivered, start };
  }

  it("never sends what happened before the repository was added, also after a restart", async () => {
    const { issues, delivered, start } = setup();
    issues.push(issue(1, minutesAgo(5)));

    const bridge = start();
    await bridge.tick();
    await bridge.tick();
    await start().tick();

    expect(delivered).toEqual([]);
  });

  it("sends an issue opened between adding the repository and the first poll of it", async () => {
    const { automations, issues, delivered, start } = setup();
    const added = automations.pop()!;
    const bridge = start();
    await bridge.tick();

    automations.push(added);
    issues.push(issue(2, new Date().toISOString()));
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
    await bridge.tick();

    expect(delivered.map((d) => d.id)).toEqual([2]);
  });

  it("sends what a known repository did while the bridge was not running", async () => {
    const { issues, delivered, start } = setup();
    const bridge = start();
    bridge.state.repos["acme/app"] = {
      since: minutesAgo(60),
      watchedFrom: minutesAgo(600),
      seen: [],
      head: "abc",
    };
    issues.push(issue(3, minutesAgo(30)));

    await bridge.tick();

    expect(delivered.map((d) => d.id)).toEqual([3]);
  });

  it("does not send what piled up while the automation was switched off", async () => {
    const { automations, issues, delivered, start } = setup();
    const bridge = start();
    bridge.state.repos["acme/app"] = {
      since: minutesAgo(600),
      seen: [],
      head: "abc",
    };
    automations[0].enabled = false;
    await bridge.tick();

    issues.push(issue(4, minutesAgo(300)));
    automations[0].enabled = true;
    await bridge.tick();
    await bridge.tick();

    expect(delivered).toEqual([]);
  });

  it.each([
    ["another letter case", "https://GitHub.com/Acme/App", "Acme/App"],
    ["a former name", "acme/old-app", "acme/old-app"],
    ["a filter already right", "Acme/App", "acme/app"],
  ])(
    "matches a repository entered with %s before its events are sent",
    async (_label, url, filterRepo) => {
      const { automations, issues, delivered, start } = setup(
        watching(url, filterRepo),
      );
      const bridge = start();
      bridge.state.repos[filterRepo] = {
        since: minutesAgo(1),
        seen: [],
        head: "abc",
      };
      issues.push(issue(5, minutesAgo(2)));

      await bridge.tick();
      await bridge.tick();
      await start().tick();

      const filter = "repository.full_name == 'acme/app'";
      expect(delivered).toEqual([{ id: 5, run: undefined, filter }]);
      expect(automations[0].trigger.filter).toBe(filter);
    },
  );

  it("sends an event once when two automations spell the repository differently", async () => {
    const { automations, issues, delivered, start } = setup();
    automations.push({ ...watching("Acme/App", "Acme/App"), id: "a2" });
    const bridge = start();
    await bridge.tick();
    issues.push(issue(6, new Date().toISOString()));

    await bridge.tick();
    await bridge.tick();

    expect(delivered.map((d) => d.id)).toEqual([6]);
  });

  it("reports a CI run again when its re-run fails too", async () => {
    const { runs, delivered, start } = setup();
    const bridge = start();
    bridge.state.repos["acme/app"] = {
      since: minutesAgo(1),
      seen: [],
      head: "abc",
    };
    const run = { id: 77, conclusion: "failure", updated_at: minutesAgo(3) };
    runs.push({ ...run, run_attempt: 1 });
    await bridge.tick();

    runs[0] = { ...run, run_attempt: 2, updated_at: minutesAgo(1) };
    await bridge.tick();
    await bridge.tick();

    expect(delivered.map((d) => d.run)).toEqual([77, 77]);
  });
});
