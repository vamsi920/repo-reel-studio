import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * A refresh token is spent by its first use (Atlassian, GitLab), and the
 * hourly sweep holds rows it read minutes earlier. Loaded with a dynamic
 * specifier like the other supabase/functions tests (see jira.test.ts).
 */
const MODULE_PATH = [
  "..",
  "..",
  "..",
  "supabase",
  "functions",
  "_shared",
  "connection-refresh.ts",
].join("/");
const { refreshIfNeeded } = await import(/* @vite-ignore */ MODULE_PATH);

const MANIFEST = {
  id: "gitlab-com",
  oauth: {
    tokenUrlTemplate: "https://gitlab.com/oauth/token",
    refreshable: true,
    clientIdEnv: "ID",
    clientSecretEnv: "SECRET",
  },
};
const inMinutes = (minutes: number) =>
  new Date(Date.now() + minutes * 60_000).toISOString();
const row = (accessToken: string, refreshToken: string, minutes: number) => ({
  id: "conn-1",
  provider_id: "gitlab-com",
  created_by: "user-1",
  status: "ok",
  expires_at: inMinutes(minutes),
  encrypted_credentials: JSON.stringify({ accessToken, refreshToken }),
});

/** One stored row; "encryption" is the JSON itself. */
function makeAdmin(stored: Record<string, unknown>) {
  const updates: Record<string, unknown>[] = [];
  const builder: Record<string, unknown> = {
    eq: () => builder,
    neq: () => builder,
    select: () => builder,
    maybeSingle: async () => ({ data: stored, error: null }),
    then: (resolve: (value: unknown) => unknown) =>
      resolve({ data: [], error: null }),
  };
  const admin = {
    from: () => ({
      ...builder,
      update: (patch: Record<string, unknown>) => {
        updates.push(patch);
        return builder;
      },
    }),
    rpc: async (fn: string, args: Record<string, string>) => ({
      data:
        { encrypt_secret: args.plaintext, decrypt_secret: args.ciphertext }[
          fn
        ] ?? true,
      error: null,
    }),
  };
  return { admin, updates };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("refreshIfNeeded on a row that changed since it was read", () => {
  const read = row("access-1", "refresh-1", 0);
  const readCredentials = JSON.parse(read.encrypted_credentials);

  it("uses a token another request already renewed", async () => {
    // Arrange
    vi.stubGlobal("Deno", { env: { get: () => "value" } });
    const send = vi.fn(async () =>
      Response.json({ error: "invalid_grant" }, { status: 400 }),
    );
    vi.stubGlobal("fetch", send);
    const { admin, updates } = makeAdmin(row("access-2", "refresh-2", 120));

    // Act
    const result = await refreshIfNeeded(
      admin,
      read,
      MANIFEST,
      readCredentials,
    );

    // Assert: nothing was sent, so nothing was marked expired.
    expect(result.accessToken).toBe("access-2");
    expect(send).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it("renews with the newest refresh token when that one is running out too", async () => {
    // Arrange
    vi.stubGlobal("Deno", { env: { get: () => "value" } });
    const send = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({ access_token: "access-3", refresh_token: "refresh-3" }),
    );
    vi.stubGlobal("fetch", send);
    const { admin } = makeAdmin(row("access-2", "refresh-2", 0));

    // Act
    const result = await refreshIfNeeded(
      admin,
      read,
      MANIFEST,
      readCredentials,
    );

    // Assert
    expect(JSON.parse(String(send.mock.calls[0][1].body))).toMatchObject({
      refresh_token: "refresh-2",
    });
    expect(result).toEqual({
      accessToken: "access-3",
      refreshToken: "refresh-3",
    });
  });
});
