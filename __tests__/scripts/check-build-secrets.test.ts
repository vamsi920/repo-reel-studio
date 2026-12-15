// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = path.join(__dirname, "../../scripts/check-build-secrets.mjs");
const KEY = "0123456789abcdef0123456789abcdef";

describe("check-build-secrets", () => {
  let folder: string;
  beforeEach(() => {
    folder = mkdtempSync(path.join(tmpdir(), "build-secrets-"));
    mkdirSync(path.join(folder, "build/assets"), { recursive: true });
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  const check = (text: string, env: Record<string, string> = {}) => {
    writeFileSync(path.join(folder, "build/assets/proxy-x.js"), text);
    const result = spawnSync(process.execPath, [script, "build"], {
      cwd: folder,
      env: { NODE_ENV: "test", PATH: process.env.PATH ?? "", ...env },
      encoding: "utf8",
    });
    return {
      failed: result.status !== 0,
      output: result.stdout + result.stderr,
    };
  };

  it("fails when a file holds the session key, without printing it", () => {
    const { failed, output } = check(`const a="${KEY}";`, {
      VITE_SESSION_API_KEY: KEY,
    });
    expect(failed).toBe(true);
    expect(output).toContain("VITE_SESSION_API_KEY");
    expect(output).toContain("proxy-x.js");
    expect(output).not.toContain(KEY);
  });

  it("also knows values that are only in a .env file", () => {
    writeFileSync(path.join(folder, ".env"), `OH_SECRET_KEY=${KEY}\n`);
    expect(check(`x("${KEY}")`).failed).toBe(true);
  });

  it("recognises a service-role key it was never told about", () => {
    const part = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    const jwt = (role: string) =>
      `${part({ alg: "HS256", typ: "JWT" })}.${part({ iss: "supabase", role })}.c2lnbmF0dXJlLXg`;
    expect(check(`k="${jwt("service_role")}"`).failed).toBe(true);
    expect(check(`k="${jwt("anon")}"`).failed).toBe(false);
  });

  it("passes a clean build with keys that are public by design", () => {
    const { failed } = check(`const k="${KEY}"`, {
      VITE_SUPABASE_PUBLISHABLE_KEY: KEY,
      OTHER_SECRET: "something-not-in-there",
    });
    expect(failed).toBe(false);
  });
});
