import { describe, expect, it } from "vitest";
import {
  accessKey,
  botToolsFolder,
  parseAccessRequest,
  searchAccess,
  type AccessCatalog,
  type AccessOption,
} from "#/lib/bots/access";

// @spec NB-020 — Access through chat

const CATALOG: AccessCatalog = {
  hasConnector: (id) => ["github", "jira-cloud"].includes(id),
  hasTool: (id) => ["notion", "stripe"].includes(id),
  plugin: (id) =>
    id === "pdf-tools" ? { source: "github:acme/pdf", path: "pdf" } : null,
};
const parse = (args: Record<string, unknown>) =>
  parseAccessRequest({ why: "To do the job.", ...args }, CATALOG);

describe("what a bot may ask for", () => {
  it.each([
    ["a sign-in by id", { id: "github" }, { type: "connector", id: "github" }],
    ["a catalog tool", { id: "Notion" }, { type: "tool", id: "notion" }],
    [
      "a tool under the wrong heading",
      { type: "connector", id: "stripe" },
      { type: "tool", id: "stripe" },
    ],
    [
      "a plugin",
      { id: "pdf-tools" },
      {
        type: "plugin",
        id: "pdf-tools",
        source: "github:acme/pdf",
        path: "pdf",
      },
    ],
    [
      "a key in plain words",
      { name: "stripe api key" },
      { type: "secret", name: "STRIPE_API_KEY" },
    ],
    [
      "a remote tool server",
      { url: "https://mcp.acme.com/mcp", secrets: ["ACME_TOKEN"] },
      {
        type: "custom_tool",
        name: "acme",
        url: "https://mcp.acme.com/mcp",
        auth: "token",
        secrets: ["ACME_TOKEN"],
      },
    ],
    [
      "a tool command given as one string",
      { command: "npx -y @acme/mcp@1.2.0" },
      {
        type: "custom_tool",
        name: "mcp",
        command: "npx",
        args: ["-y", "@acme/mcp@1.2.0"],
        auth: "none",
        secrets: [],
      },
    ],
  ])("understands %s", (_name, args, access) => {
    const parsed = parse(args);
    expect(parsed.ok && parsed.request.access).toEqual(access);
  });

  it.each([
    ["card details", { name: "credit_card" }, "never_ask"],
    ["a bank account", { name: "bank account" }, "never_ask"],
    [
      "a name that changes how programs run",
      { name: "LD_PRELOAD" },
      "bad_secret_name",
    ],
    ["a script link as an address", { url: "javascript:alert(1)" }, "bad_url"],
    ["no reason", { id: "github", why: "" }, "missing_why"],
    ["an id it made up", { type: "tool", id: "nope" }, "unknown_id"],
    ["nothing at all", {}, "nothing_requested"],
    [
      "a key written into the command",
      { command: `npx acme --key ghp_${"a1B2".repeat(9)}` },
      "secret_in_request",
    ],
  ])("refuses %s", (_name, args, reason) => {
    expect(parse(args)).toMatchObject({ ok: false, reason });
  });

  it("does not name a tool after half an IP address", () => {
    const parsed = parse({ url: "http://127.0.0.1:9000/mcp" });
    expect(parsed.ok && parsed.request.access).toMatchObject({
      name: "127.0.0.1:9000",
    });
  });

  it("drops a help link that is not a web page", () => {
    const parsed = parse({ id: "github", help_url: "file:///etc/passwd" });
    expect(parsed.ok && parsed.request.helpUrl).toBe("");
  });

  it("knows the same ask however it is phrased", () => {
    const first = parse({ name: "Stripe API key" });
    const second = parse({ name: "STRIPE_API_KEY", why: "Other words." });
    expect(first.ok && second.ok).toBe(true);
    if (first.ok && second.ok)
      expect(accessKey(first.request.access)).toBe(
        accessKey(second.request.access),
      );
  });

  it("keeps a chat's tool folder inside its own directory", () => {
    expect(botToolsFolder('../../x"; rm')).toBe("~/.neodevex/bot-access/xrm");
  });
});

describe("finding a way to do something", () => {
  const option = (
    id: string,
    how: AccessOption["how"] = "key",
    connected = false,
  ): AccessOption => ({
    type: "tool",
    id,
    name: id,
    description: "",
    keywords: [],
    how,
    connected,
  });
  const OPTIONS = [
    option("gmail", "unavailable"),
    option("resend"),
    option("linear", "sign_in"),
    option("jira"),
    option("slack", "key", true),
    option("stripe"),
  ];

  it.each([
    ["post to Slack", "slack"],
    ["read our Linear tickets", "linear"],
    ["check last month's invoices", "stripe"],
    ["send an email to the customer", "resend"],
  ])("%s", (need, first) => {
    expect(searchAccess(need, OPTIONS)[0]?.id).toBe(first);
  });

  it("says nothing fits rather than guessing", () => {
    expect(searchAccess("control the office lights", OPTIONS)).toEqual([]);
  });
});
