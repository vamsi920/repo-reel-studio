#!/usr/bin/env node
/**
 * Fails when a built file contains a secret.
 *
 *   node scripts/check-build-secrets.mjs build [dist ...]
 *
 * Everything in a web build is public. Every app and library build ends
 * here. Two tests:
 * the value of any secret-looking variable this machine has set (environment
 * and .env files), and strings that are secrets by their shape. Prints names
 * and files, never values.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { parseEnv } from "node:util";

const SECRET_NAME =
  /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?|DATABASE_URL|DB_URL)(_\d+)?$/;

/** Secret-looking names whose values are meant to be in the page. */
const PUBLIC_BY_DESIGN = new Set([
  // Identify the project; row-level security does the protecting.
  "SUPABASE_PUBLISHABLE_KEY",
  "SUPABASE_ANON_KEY",
  // Write-only analytics key.
  "POSTHOG_API_KEY",
  // The browser calls these Google APIs itself. Restrict them by website.
  "GEMINI_API_KEY",
  "GOOGLE_TTS_API_KEY",
]);

const ENV_FILES = [
  ".env",
  ".env.local",
  ".env.production",
  ".env.production.local",
];
const MIN_LENGTH = 12;

const SHAPES = [
  ["an Anthropic key", /sk-ant-[A-Za-z0-9_-]{20,}/],
  ["a Supabase secret key", /sb_secret_[A-Za-z0-9_-]{16,}/],
  ["a GitHub token", /\bgh[opsu]_[A-Za-z0-9]{36,}/],
  ["a private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----\s*[A-Za-z0-9+/=]{40,}/],
];
const JWT = /\beyJ[\w-]{10,}\.(eyJ[\w-]{10,})\.[\w-]{10,}/g;

export function secretValues(env) {
  const publicValues = new Set();
  const secrets = new Map();
  for (const [name, value] of Object.entries(env)) {
    if (!value || value.length < MIN_LENGTH || !SECRET_NAME.test(name))
      continue;
    if (PUBLIC_BY_DESIGN.has(name.replace(/^VITE_/, ""))) {
      publicValues.add(value);
    } else secrets.set(name, value);
  }
  // The same public value may also be set under another name.
  return [...secrets].filter(([, value]) => !publicValues.has(value));
}

/** What is wrong with one file's text, in words that reveal no value. */
export function secretsIn(text, secrets) {
  const found = [];
  for (const [name, value] of secrets) {
    const written = [
      value,
      JSON.stringify(value).slice(1, -1),
      encodeURIComponent(value),
      Buffer.from(value).toString("base64").replace(/=+$/, ""),
    ];
    if (written.some((form) => text.includes(form))) {
      found.push(`the value of ${name}`);
    }
  }
  for (const [label, shape] of SHAPES) {
    if (shape.test(text)) found.push(label);
  }
  for (const [, payload] of text.matchAll(JWT)) {
    const claims = Buffer.from(payload, "base64url").toString("utf8");
    if (claims.includes("service_role")) {
      found.push("a Supabase service-role key");
      break;
    }
  }
  return found;
}

function filesUnder(folder) {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
}

export function checkBuild(folders, env) {
  const secrets = secretValues(env);
  const problems = [];
  for (const folder of folders) {
    for (const file of filesUnder(folder)) {
      // latin1 keeps every byte, so a binary file cannot hide a string.
      const buffer = readFileSync(file);
      for (const what of secretsIn(buffer.toString("latin1"), secrets)) {
        problems.push({ file, what });
      }
    }
  }
  return problems;
}

function main() {
  const folders = process.argv.slice(2);
  const missing = folders.filter((folder) => !existsSync(folder));
  if (folders.length === 0 || missing.length > 0) {
    console.error(
      missing.length > 0
        ? `Nothing was built in ${missing.join(", ")}.`
        : "Usage: check-build-secrets.mjs <folder> [...]",
    );
    process.exit(1);
  }
  const env = {};
  for (const file of ENV_FILES) {
    if (existsSync(file))
      Object.assign(env, parseEnv(readFileSync(file, "utf8")));
  }
  Object.assign(env, process.env);
  const problems = checkBuild(folders, env);
  if (problems.length > 0) {
    console.error("Secrets found in files that everyone can download:");
    for (const { file, what } of problems) console.error(`  ${file}: ${what}`);
    console.error("Do not publish this build.");
    process.exit(1);
  }
  console.log(`No secrets in ${folders.join(", ")}.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
