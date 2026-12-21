// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  automationTargets,
  findAndDispatchAutomation,
} from "../../scripts/bug-fixer-webhook-server.mjs";

describe("bug fixer webhook server matching", () => {
  // The service keeps repositories in preset_metadata.repos; matching on a
  // top-level `repository` (filled in client-side only) never found one.
  const automation = {
    trigger: {
      filter: "(issue.fields.project.key || fields.project.key) == 'PROJ'",
    },
    preset_metadata: { repos: [{ url: "https://github.com/acme/app" }] },
  };

  it.each([
    ["github", "acme/app", true],
    ["github", "https://github.com/acme/app.git", true],
    ["github", "Acme/App", true],
    ["github", "acme/other", false],
    ["jira", "PROJ", true],
    ["jira", "OTHER", false],
  ])("%s %s -> %s", (source, key, expected) => {
    expect(automationTargets(automation, source, key)).toBe(expected);
  });
});

describe("bug fixer webhook server dispatch", () => {
  // openhands-automation answers 422 to a page larger than 100.
  it("finds the automation within the page size the service allows", async () => {
    const automations = Array.from({ length: 101 }, (_, i) => ({
      id: `a${i}`,
      name: `Automation ${i}`,
      enabled: true,
      trigger: { type: "event", source: "github" },
      preset_metadata: {
        repos: [{ url: i === 100 ? "acme/app" : "acme/other" }],
      },
    }));
    vi.stubGlobal("fetch", async (url: string) => {
      const { pathname, searchParams } = new URL(url);
      const limit = Number(searchParams.get("limit") ?? 50);
      const offset = Number(searchParams.get("offset") ?? 0);
      if (limit > 100) return new Response("limit", { status: 422 });
      return Response.json(
        pathname.endsWith("/dispatch")
          ? {}
          : { automations: automations.slice(offset, offset + limit) },
      );
    });

    const result = await findAndDispatchAutomation("github", "acme/app", "#1");

    expect(result.dispatched.map((d) => d.automationId)).toEqual(["a100"]);
  });
});
