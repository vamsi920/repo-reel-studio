import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Regression coverage for the "zero-configuration" Supabase connectors
 * (Postgres, Storage, pgvector) that always failed instantly with
 * "Endpoint reachable: no_base_url": their manifests declare `authKind:
 * "none"` and `fields: []` because they reuse this deployment's own
 * Supabase project, but had no `baseUrl` for `resolveBaseUrl` to fall back
 * to, so the probe never even attempted a network call.
 *
 * supabase/functions is excluded from this project's tsconfig (see
 * probe-runner.test.ts for why), so the module is loaded the same way: a
 * dynamic, non-literal specifier.
 */
const TEMPLATE_PATH = [
  "..",
  "..",
  "..",
  "supabase",
  "functions",
  "_shared",
  "template.ts",
].join("/");
const {
  resolveBaseUrl,
  assertHostAllowed,
  fetchAllowed,
  interpolatePath,
  TemplateError,
} = await import(/* @vite-ignore */ TEMPLATE_PATH);

function manifest(overrides: Record<string, unknown> = {}) {
  return {
    id: "supabase-storage",
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("resolveBaseUrl baseUrlEnv", () => {
  it("still resolves a literal baseUrl when present (no regression)", () => {
    const base = resolveBaseUrl(
      manifest({ baseUrl: "https://api.github.com" }),
      {
        config: {},
        credentials: {},
        params: {},
      },
    );
    expect(base).toBe("https://api.github.com");
  });

  it("throws no_base_url when neither baseUrl nor baseUrlEnv is set", () => {
    expect(() =>
      resolveBaseUrl(manifest(), { config: {}, credentials: {}, params: {} }),
    ).toThrow(TemplateError);
  });

  it("reads the base URL from the named environment variable via the Deno.env shim", () => {
    vi.stubGlobal("Deno", {
      env: {
        get: (name: string) =>
          name === "SUPABASE_URL" ? "https://proj.supabase.co" : undefined,
      },
    });

    const base = resolveBaseUrl(manifest({ baseUrlEnv: "SUPABASE_URL" }), {
      config: {},
      credentials: {},
      params: {},
    });

    expect(base).toBe("https://proj.supabase.co");
  });

  it("falls back to process.env when no Deno global is present (this Vitest runtime)", () => {
    process.env.SUPABASE_URL_TEST_FIXTURE = "https://fixture.supabase.co";
    try {
      const base = resolveBaseUrl(
        manifest({ baseUrlEnv: "SUPABASE_URL_TEST_FIXTURE" }),
        { config: {}, credentials: {}, params: {} },
      );
      expect(base).toBe("https://fixture.supabase.co");
    } finally {
      delete process.env.SUPABASE_URL_TEST_FIXTURE;
    }
  });

  it("throws no_base_url when baseUrlEnv names an unset variable", () => {
    expect(() =>
      resolveBaseUrl(
        manifest({ baseUrlEnv: "SUPABASE_URL_DEFINITELY_UNSET" }),
        { config: {}, credentials: {}, params: {} },
      ),
    ).toThrow(TemplateError);
  });

  it("still lets a real hostOverride take priority over baseUrlEnv", () => {
    const base = resolveBaseUrl(
      manifest({
        id: "postgres",
        baseUrlEnv: "SUPABASE_URL",
        hostOverride: { field: "host", baseUrlTemplate: "postgres://{{host}}" },
      }),
      { config: { host: "db.example.com" }, credentials: {}, params: {} },
    );
    expect(base).toBe("postgres://db.example.com");
  });

  it("allows a loopback SUPABASE_URL for the three self-hosted Supabase connectors", () => {
    vi.stubGlobal("Deno", {
      env: { get: () => "http://127.0.0.1:54321" },
    });

    for (const id of [
      "supabase-storage",
      "supabase-postgres",
      "supabase-pgvector",
    ]) {
      const base = resolveBaseUrl(
        manifest({ id, baseUrlEnv: "SUPABASE_URL" }),
        { config: {}, credentials: {}, params: {} },
      );
      expect(base).toBe("http://127.0.0.1:54321");
    }
  });
});

describe("assertHostAllowed IPv6 bypasses", () => {
  it("still blocks plain dotted-decimal loopback and link-local (no regression)", () => {
    expect(() => assertHostAllowed("http://127.0.0.1/", "github")).toThrow(
      TemplateError,
    );
    expect(() =>
      assertHostAllowed("http://169.254.169.254/", "github"),
    ).toThrow(TemplateError);
  });

  it("blocks an IPv4-mapped IPv6 loopback/metadata address", () => {
    expect(() =>
      assertHostAllowed("http://[::ffff:127.0.0.1]/", "github"),
    ).toThrow(TemplateError);
    expect(() =>
      assertHostAllowed("http://[::ffff:169.254.169.254]/", "github"),
    ).toThrow(TemplateError);
  });

  it("blocks IPv6 loopback, unspecified, link-local and unique-local addresses", () => {
    for (const host of [
      "http://[::1]/",
      "http://[::]/",
      "http://[fe80::1]/",
      "http://[fc00::1]/",
    ]) {
      expect(() => assertHostAllowed(host, "github")).toThrow(TemplateError);
    }
  });

  it("still allows a normal public IPv6 host", () => {
    expect(() =>
      assertHostAllowed("http://[2606:4700:4700::1111]/", "github"),
    ).not.toThrow();
  });

  it("still allows an ordinary public hostname", () => {
    expect(() =>
      assertHostAllowed("https://github.example.com/", "github"),
    ).not.toThrow();
  });
});

describe("assertHostAllowed name and provider bypasses", () => {
  it.each([
    ["a fully qualified loopback name", "https://localhost./x", "github"],
    [
      "a fully qualified internal name",
      "https://db.corp.internal./x",
      "github",
    ],
    ["a name under localhost", "https://api.localhost/x", "github"],
    ["carrier-grade NAT, used inside clouds", "https://100.64.0.1/x", "github"],
    [
      "cloud metadata, for a loopback provider",
      "http://169.254.169.254/x",
      "ollama",
    ],
    [
      "mapped metadata, for a loopback provider",
      "http://[::ffff:169.254.169.254]/x",
      "qdrant",
    ],
  ])("blocks %s", (_name, url, provider) => {
    expect(() => assertHostAllowed(url, provider)).toThrow(TemplateError);
  });

  it("still allows a loopback provider on this machine and a dotted public name", () => {
    expect(() =>
      assertHostAllowed("http://127.0.0.1:11434/x", "ollama"),
    ).not.toThrow();
    expect(() =>
      assertHostAllowed("https://gitlab.example.com./x", "gitlab"),
    ).not.toThrow();
  });
});

describe("fetchAllowed", () => {
  const redirectTo = (location: string) =>
    new Response(null, { status: 302, headers: { location } });
  const headers = { Accept: "application/json", "x-api-key": "secret" };

  it("refuses a redirect into the private network", async () => {
    const send = vi.fn(async () =>
      redirectTo("http://169.254.169.254/latest/"),
    );
    vi.stubGlobal("fetch", send);

    await expect(
      fetchAllowed("https://git.example.com/user", { headers }, "gitlab"),
    ).rejects.toThrow(TemplateError);

    expect(send).toHaveBeenCalledTimes(1);
  });

  it("keeps the credential on the same host and drops it for another one", async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(redirectTo("/moved"))
      .mockResolvedValueOnce(redirectTo("https://elsewhere.example.net/"))
      .mockResolvedValueOnce(new Response("ok"));
    vi.stubGlobal("fetch", send);

    await fetchAllowed("https://git.example.com/user", { headers }, "gitlab");

    expect(send.mock.calls.map(([url, init]) => [url, init.headers])).toEqual([
      ["https://git.example.com/user", headers],
      ["https://git.example.com/moved", headers],
      ["https://elsewhere.example.net/", { Accept: "application/json" }],
    ]);
  });

  it("does not repeat a write at another host", async () => {
    const send = vi.fn(async () =>
      redirectTo("https://elsewhere.example.net/"),
    );
    vi.stubGlobal("fetch", send);

    const response = await fetchAllowed(
      "https://git.example.com/issue",
      { method: "POST", headers, body: "{}" },
      "jira-dc",
    );

    expect(response.status).toBe(302);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("interpolatePath path-traversal / query-injection guard", () => {
  /**
   * connections-proxy passes caller-supplied `payload.params` straight
   * through as `context.params`, and `operations[].params` only allowlists
   * the placeholder NAME, never its value -- these tests exercise
   * `interpolatePath` the same way that caller does.
   */
  function params(value: Record<string, string>) {
    return { config: {}, credentials: {}, params: value };
  }

  it("still substitutes an ordinary single-segment value (no regression)", () => {
    expect(
      interpolatePath(
        "/repos/{{owner}}/{{repo}}/branches",
        params({ owner: "octocat", repo: "hello-world" }),
      ),
    ).toBe("/repos/octocat/hello-world/branches");
  });

  it("still allows a legitimate multi-segment value (hashicorp-vault's {{path}})", () => {
    expect(
      interpolatePath(
        "/{{mountPath}}/data/{{path}}",
        params({ mountPath: "secret", path: "myapp/db/creds" }),
      ),
    ).toBe("/secret/data/myapp/db/creds");
  });

  it("rejects a path-traversal segment instead of walking out of the operation's own path", () => {
    expect(() =>
      interpolatePath(
        "/{{mountPath}}/data/{{path}}",
        params({ mountPath: "secret", path: "../../sys/policies" }),
      ),
    ).toThrow(TemplateError);
  });

  it("rejects a bare '..' value", () => {
    expect(() =>
      interpolatePath(
        "/repos/{{owner}}/{{repo}}/branches",
        params({ owner: "..", repo: "hello-world" }),
      ),
    ).toThrow(TemplateError);
  });

  it("rejects a value carrying a query-string delimiter", () => {
    expect(() =>
      interpolatePath(
        "/repos/{{owner}}/{{repo}}/branches",
        params({ owner: "octocat", repo: "x?admin=1" }),
      ),
    ).toThrow(TemplateError);
  });

  it("rejects a value carrying a fragment delimiter", () => {
    expect(() =>
      interpolatePath(
        "/repos/{{owner}}/{{repo}}/branches",
        params({ owner: "octocat", repo: "x#y" }),
      ),
    ).toThrow(TemplateError);
  });
});
