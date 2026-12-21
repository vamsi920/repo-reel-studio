import { describe, expect, it } from "vitest";
import type { MCPServerConfig } from "#/types/mcp-server";
import { REDACTED_MCP_SECRET_VALUE } from "#/utils/mcp-config";
import { redactMcpSecrets } from "#/utils/redact-mcp-secrets";

describe("redactMcpSecrets", () => {
  it("masks configured secret values wherever they appear in the text", () => {
    const server: MCPServerConfig = {
      id: "stdio-0",
      type: "stdio",
      command: "npx",
      env: { API_TOKEN: "env-secret-value" },
    };

    const redacted = redactMcpSecrets(
      "spawn failed: API_TOKEN=env-secret-value was rejected",
      server,
    );

    expect(redacted).toBe(
      `spawn failed: API_TOKEN=${REDACTED_MCP_SECRET_VALUE} was rejected`,
    );
  });

  it("masks secrets embedded in the server URL (userinfo and secret-named query params)", () => {
    const server: MCPServerConfig = {
      id: "shttp-0",
      type: "shttp",
      url: "https://user:urlpass123@mcp.example.com/mcp?api_key=querysecret456",
    };

    const redacted = redactMcpSecrets(
      "401 for url https://user:urlpass123@mcp.example.com/mcp?api_key=querysecret456",
      server,
    );

    expect(redacted).not.toContain("urlpass123");
    expect(redacted).not.toContain("querysecret456");
  });

  it.each([
    ["the value after a flag", ["--api-key", "argsecret99"]],
    ["a flag=value pair", ["--token=argsecret99"]],
    ["a KEY=value pair", ["-e", "DB_PASSWORD=argsecret99"]],
    ["a header", ["--header", "Authorization: Bearer argsecret99"]],
    ["URL credentials", ["postgres://admin:argsecret99@db.internal/shop"]],
    [
      "a URL parameter",
      ["mcp-remote", "https://x.dev/mcp?api_key=argsecret99"],
    ],
    ["a bare value that looks like a token", ["argsecret99argsecret99"]],
  ])("masks a secret passed as a command argument: %s", (_, args) => {
    const redacted = redactMcpSecrets(
      `npx exited with 1 (npx ${args.join(" ")})`,
      { id: "stdio-0", type: "stdio", command: "npx", args },
    );

    expect(redacted).not.toContain("argsecret99");
  });

  it("keeps ordinary arguments readable", () => {
    const text =
      "npx -y @modelcontextprotocol/server-filesystem /Users/me/projects failed";

    expect(
      redactMcpSecrets(text, {
        id: "stdio-0",
        type: "stdio",
        command: "npx",
        args: [
          "-y",
          "@modelcontextprotocol/server-filesystem",
          "/Users/me/projects",
        ],
      }),
    ).toBe(text);
  });

  it("masks a header's token without its scheme and an encoded URL value", () => {
    const redacted = redactMcpSecrets(
      "token hdrsecret77 refused at https://x.dev/mcp?password=a%2Fb%2Bsecret",
      {
        id: "shttp-0",
        type: "shttp",
        url: "https://x.dev/mcp?password=a%2Fb%2Bsecret",
        headers: { Authorization: "Bearer hdrsecret77" },
      },
    );

    expect(redacted).not.toContain("hdrsecret77");
    expect(redacted).not.toContain("a%2Fb%2Bsecret");
  });

  it("masks well-known token shapes even without a server config", () => {
    const redacted = redactMcpSecrets(
      "rejected github_pat_ABCDEFGHIJKLMNOPQRSTUV and xoxb-1234-abcd " +
        "with header Bearer sometoken12345",
    );

    expect(redacted).not.toContain("github_pat_ABCDEFGHIJKLMNOPQRSTUV");
    expect(redacted).not.toContain("xoxb-1234-abcd");
    expect(redacted).not.toContain("sometoken12345");
    expect(redacted).toContain(REDACTED_MCP_SECRET_VALUE);
  });

  it("does not treat the redaction placeholder or very short values as secrets", () => {
    const server: MCPServerConfig = {
      id: "stdio-0",
      type: "stdio",
      command: "npx",
      env: { UNCHANGED: REDACTED_MCP_SECRET_VALUE, REGION: "eu" },
    };

    // "eu" appears inside ordinary words; masking it would mangle the text.
    const text = "could not resolve eu endpoint";

    expect(redactMcpSecrets(text, server)).toBe(text);
  });
});
