import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Regression coverage for the scope-shortage misdiagnosis reported against
 * /environment/connections: a probe that comes back with a genuinely
 * rejected credential (401, no scopes header at all) must not be reported as
 * "fewer permissions than requested", since no scopes were ever actually
 * compared -- the header simply never arrived.
 *
 * supabase/functions is excluded from this project's tsconfig (it's a
 * separate Deno program that imports its own files with explicit `.ts`
 * extensions, which `tsc` here rejects without `allowImportingTsExtensions`),
 * so the module is loaded with a dynamic, non-literal specifier -- a static
 * `import` would pull it (and its own `.ts`-suffixed imports) into this
 * project's type-checked program and break `npm run typecheck`.
 */
const PROBE_RUNNER_PATH = [
  "..",
  "..",
  "..",
  "supabase",
  "functions",
  "_shared",
  "probe-runner.ts",
].join("/");
const { runConnectorProbe } = await import(
  /* @vite-ignore */ PROBE_RUNNER_PATH
);

function githubLikeManifest() {
  return {
    id: "github",
    capability: "source-control",
    nameKey: "CONNECTOR$GITHUB_NAME",
    descriptionKey: "CONNECTOR$GITHUB_DESC",
    authKind: "oauth2-pkce",
    baseUrl: "https://api.github.com",
    fields: [],
    oauth: { scopes: ["repo", "read:user"] },
    probe: {
      vantage: ["edge"],
      request: { method: "GET", pathTemplate: "/user" },
      checks: [
        {
          id: "auth",
          labelKey: "PROBE$CHECK_AUTH",
          kind: "status-in",
          statuses: [200],
        },
        {
          id: "identity",
          labelKey: "PROBE$CHECK_IDENTITY",
          kind: "json-pointer-present",
          pointer: "/login",
        },
      ],
      scopeSource: { from: "header", name: "x-oauth-scopes", separator: "," },
    },
    egress: [],
    docsUrl: "https://docs.github.com/en/apps/oauth-apps",
    logo: "github.svg",
    maturity: "ga",
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("runConnectorProbe scope handling", () => {
  it("does not report missing scopes for a rejected credential with no scopes header", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ message: "Bad credentials" }), {
          status: 401,
          headers: { "content-type": "application/json" },
        }),
      ),
    );

    const result = await runConnectorProbe(
      githubLikeManifest(),
      {},
      { accessToken: "dead" },
    );

    expect(result.grantedScopes).toBeUndefined();
    expect(result.missingScopes).toBeUndefined();
    expect(result.remediation?.codeKey).toBe("PROBE$REMEDIATION_UNAUTHORIZED");
  });

  it("still reports missing scopes when the vendor genuinely returns a granted-scopes header", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ login: "octocat" }), {
          status: 200,
          headers: {
            "content-type": "application/json",
            "x-oauth-scopes": "read:user",
          },
        }),
      ),
    );

    const result = await runConnectorProbe(
      githubLikeManifest(),
      {},
      { accessToken: "live" },
    );

    expect(result.grantedScopes).toEqual(["read:user"]);
    expect(result.missingScopes).toEqual(["repo"]);
    expect(result.remediation?.codeKey).toBe("PROBE$REMEDIATION_FORBIDDEN");
  });
});

describe("runConnectorProbe with the real connector registry", () => {
  const REGISTRY_PATH = [
    "..",
    "..",
    "..",
    "supabase",
    "functions",
    "_shared",
    "connector-registry",
    "index.ts",
  ].join("/");
  const probe = async (
    providerId: string,
    config: Record<string, string>,
    credentials: Record<string, string>,
    body: unknown,
  ) => {
    const { getConnectorManifest } = await import(
      /* @vite-ignore */ REGISTRY_PATH
    );
    const send = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json(body),
    );
    vi.stubGlobal("fetch", send);
    const result = await runConnectorProbe(
      getConnectorManifest(providerId),
      config,
      credentials,
    );
    const sent = new Headers(send.mock.calls[0][1].headers);
    return { result, authorization: sent.get("authorization") };
  };

  it("sends an Okta token the way Okta expects it", async () => {
    const { authorization } = await probe(
      "okta",
      { orgHost: "acme.okta.com" },
      { apiToken: "okta-token" },
      { id: "org" },
    );

    expect(authorization).toBe("SSWS okta-token");
  });

  it("signs in to Jenkins with the user name from the form", async () => {
    // The user name is not a secret, so it is saved with the host.
    const { authorization } = await probe(
      "jenkins",
      { instanceHost: "ci.example.com", username: "ada" },
      { apiToken: "jenkins-token" },
      {},
    );

    expect(authorization).toBe(`Basic ${btoa("ada:jenkins-token")}`);
  });

  it("does not call a fully working Jira connection short of permissions", async () => {
    // Atlassian lists what a site grants; offline_access is about the login.
    const { result } = await probe(
      "jira-cloud",
      {},
      { accessToken: "jira-token" },
      [
        {
          id: "cloud",
          name: "acme",
          scopes: ["read:jira-work", "read:jira-user"],
        },
      ],
    );

    expect(result).toMatchObject({ ok: true, missingScopes: [] });
  });
});

describe("runConnectorProbe for providers that need more than a header", () => {
  const REGISTRY_PATH =
    "../../../supabase/functions/_shared/connector-registry/index.ts";
  type Sent = { url: string; init: RequestInit; headers: Headers };
  const run = async (
    providerId: string,
    config: Record<string, string>,
    credentials: Record<string, string>,
    answer: (request: Sent) => Response,
  ) => {
    const { getConnectorManifest } = await import(
      /* @vite-ignore */ REGISTRY_PATH
    );
    const sent: Sent[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const request = { url, init, headers: new Headers(init.headers) };
      sent.push(request);
      return answer(request);
    });
    const result = await runConnectorProbe(
      getConnectorManifest(providerId),
      config,
      credentials,
    );
    return { result, sent };
  };
  const ok = () => Response.json({});
  const keys = { region: "eu-west-1", accessKeyId: "AKIDEXAMPLE" };

  it.each([
    [
      "aws-s3",
      { ...keys, endpoint: "s3.eu-west-1.amazonaws.com", bucket: "docs" },
      "https://s3.eu-west-1.amazonaws.com/docs?max-keys=1",
      "s3",
      "host;x-amz-content-sha256;x-amz-date",
    ],
    [
      "aws-bedrock",
      keys,
      "https://bedrock.eu-west-1.amazonaws.com/foundation-models",
      "bedrock",
      "host;x-amz-date;x-amz-security-token",
    ],
    [
      "aws-secrets-manager",
      keys,
      "https://secretsmanager.eu-west-1.amazonaws.com/",
      "secretsmanager",
      "content-type;host;x-amz-date;x-amz-target",
    ],
  ])("signs the %s request", async (id, config, url, service, signed) => {
    const { result, sent } = await run(
      id,
      config,
      {
        secretAccessKey: "secret",
        ...(id === "aws-bedrock" ? { sessionToken: "session" } : {}),
      },
      ok,
    );

    expect(result.ok).toBe(true);
    expect(sent[0].url).toBe(url);
    const authorization = sent[0].headers.get("authorization");
    expect(authorization).toMatch(
      new RegExp(
        `^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/\\d{8}/eu-west-1/${service}/aws4_request, SignedHeaders=${signed}, Signature=[0-9a-f]{64}$`,
      ),
    );
    if (id === "aws-secrets-manager") {
      expect(sent[0].headers.get("content-type")).toBe(
        "application/x-amz-json-1.1",
      );
    }
  });

  it("signs in to Entra for a Graph token before asking Graph", async () => {
    const { result, sent } = await run(
      "entra-id",
      { tenantId: "tenant-1", clientId: "app-1" },
      { clientSecret: "s3cret&more" },
      ({ url }) =>
        url.startsWith("https://login.microsoftonline.com/")
          ? Response.json({ access_token: "graph-token" })
          : Response.json({ value: [] }),
    );

    expect(result.ok).toBe(true);
    expect(sent.map((request) => request.url)).toEqual([
      "https://login.microsoftonline.com/tenant-1/oauth2/v2.0/token",
      "https://graph.microsoft.com/v1.0/organization",
    ]);
    expect(
      Object.fromEntries(new URLSearchParams(String(sent[0].init.body))),
    ).toEqual({
      grant_type: "client_credentials",
      client_id: "app-1",
      client_secret: "s3cret&more",
      scope: "https://graph.microsoft.com/.default",
    });
    expect(sent[1].headers.get("authorization")).toBe("Bearer graph-token");
  });

  it("reports a refused Entra sign-in as a rejected credential", async () => {
    const { result, sent } = await run(
      "entra-id",
      { tenantId: "tenant-1", clientId: "app-1" },
      { clientSecret: "wrong" },
      () => Response.json({ error: "invalid_client" }, { status: 401 }),
    );

    expect(sent).toHaveLength(1);
    expect(result).toMatchObject({
      ok: false,
      checks: [{ id: "auth", ok: false, observed: 401 }],
      remediation: { codeKey: "PROBE$REMEDIATION_UNAUTHORIZED" },
    });
  });

  it("sends an Azure SAS token the only way Azure reads it, and never reports it", async () => {
    const sas = "?sv=2024-11-04&sr=c&sp=rl&sig=a%2Bb%2Fc%3D";
    const config = {
      accountHost: "acme.blob.core.windows.net",
      container: "docs",
    };
    const { result, sent } = await run(
      "azure-blob",
      config,
      { sasToken: sas },
      ok,
    );

    expect(result.ok).toBe(true);
    expect(sent[0].url).toBe(
      "https://acme.blob.core.windows.net/docs?restype=container&comp=list&maxresults=1&sv=2024-11-04&sr=c&sp=rl&sig=a%2Bb%2Fc%3D",
    );
    expect(sent[0].headers.has("authorization")).toBe(false);

    // Deno's network errors quote the whole URL.
    const failed = await run("azure-blob", config, { sasToken: sas }, (r) => {
      throw new TypeError(`error sending request for url (${r.url})`);
    });
    expect(failed.result.ok).toBe(false);
    expect(JSON.stringify(failed.result)).not.toContain("a%2Bb%2Fc%3D");
  });

  it.each([
    [
      "posthog",
      { instanceHost: "us.i.posthog.com" },
      (key: string) => ({ projectApiKey: key }),
      ({ url, init }: Sent) =>
        new URL(url).pathname === "/flags" &&
        JSON.parse(String(init.body)).token !== "right"
          ? 401
          : 200,
    ],
    [
      "hashicorp-vault",
      { instanceHost: "vault.example.com", mountPath: "secret" },
      (key: string) => ({ token: key }),
      // Health is public: Vault answers it whatever the token.
      ({ url, headers }: Sent) =>
        !url.endsWith("/sys/health") &&
        headers.get("authorization") !== "Bearer right"
          ? 403
          : 200,
    ],
  ])(
    "passes the %s test with the right key only",
    async (id, config, credentials, status) => {
      const answer = (request: Sent) =>
        Response.json({ sealed: false }, { status: status(request) });

      const right = await run(id, config, credentials("right"), answer);
      const wrong = await run(id, config, credentials("wrong"), answer);

      expect(right.result.ok).toBe(true);
      expect(wrong.result.ok).toBe(false);
    },
  );
});
