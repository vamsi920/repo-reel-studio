// @vitest-environment node
// @spec RAG-003 — structure-aware chunking; RAG-004 citations; RAG-007 evaluation
import { describe, expect, it } from "vitest";

import { chunkCode, chunkDocument, chunkMarkdown } from "#/lib/rag/chunk";
import { citationCoverage, segmentAnswer } from "#/lib/rag/citations";
import { computeMetrics, firstHitRank } from "#/lib/rag/evaluate";
import { REDACTED, redactSecrets, versionHash } from "#/lib/rag/text";

const RUNBOOK = `# Payments

Intro about payments.

## Deploy

Run \`npm run deploy:payments\` from the main branch. Deploys need two approvals.

## Database

### Migrations

Migrations live in db/migrations and run on every deploy.

\`\`\`sh
# not a heading inside a fence
npm run migrate
\`\`\`
`;

describe("chunkMarkdown", () => {
  it("keeps the heading trail and never splits on a heading inside a code fence", () => {
    const chunks = chunkMarkdown(RUNBOOK, { targetTokens: 30 });

    const deploy = chunks.find((c) => c.content.includes("deploy:payments"));
    const migrations = chunks.find((c) => c.content.includes("db/migrations"));
    expect(deploy?.headingPath).toBe("Payments > Deploy");
    expect(migrations?.headingPath).toBe("Payments > Database > Migrations");
    const fenced = chunks.find((c) =>
      c.content.includes("# not a heading inside a fence"),
    );
    expect(fenced?.headingPath).toBe("Payments > Database > Migrations");
    expect(chunks.some((c) => c.headingPath.includes("not a heading"))).toBe(
      false,
    );
  });

  it("splits a long section into overlapping pieces under the same heading", () => {
    const body = Array.from(
      { length: 40 },
      (_, i) =>
        `Paragraph ${i} explains step ${i} of the release process in detail.`,
    ).join("\n\n");
    const chunks = chunkMarkdown(`# Release\n\n${body}`, {
      targetTokens: 80,
      overlapTokens: 10,
    });

    expect(chunks.length).toBeGreaterThan(3);
    expect(
      chunks.every((c) => c.headingPath === "Release" && c.tokens <= 110),
    ).toBe(true);
    expect(chunks.map((c) => c.content).join(" ")).toContain("Paragraph 39");
  });
});

// BF-228: text that chunked to nothing was reported as indexed.
describe("text that is all heading or very short", () => {
  it.each([
    ["a heading with no body", "a.md", "# Refunds. Customers may ask.", 1],
    ["a heading that contains a >", "a.md", "# Settings > Models", 1],
    ["a short markdown note", "a.md", "Wifi: quokka9", 1],
    ["a short config file", "a.yaml", "port: 80", 1],
    ["a short code file", "a.py", "PORT = 80", 1],
    ["a file with nothing readable", "a.md", "---\n\n***", 0],
  ])("%s", (_, name, text, count) => {
    const chunks = chunkDocument(name, text);

    expect(chunks).toHaveLength(count);
    if (count) expect(chunks[0].content).toBe(text.replace(/^# /, ""));
  });

  it("keeps a bare last heading, but adds no passage for one whose children have the text", () => {
    const chunks = chunkMarkdown(
      "# Guide\n\n## Setup\n\nInstall the tools first.\n\n# Rollbacks are automatic",
    );

    expect(chunks.map((c) => c.content)).toEqual([
      "Setup\n\nInstall the tools first.",
      "Rollbacks are automatic",
    ]);
  });

  it("keeps a one-line declaration in front of a long one", () => {
    const body = Array.from({ length: 30 }, (_, i) => `  step(${i});`);
    const source = ["const A = 1;", "function run() {", ...body, "}"];

    const chunks = chunkCode("a.ts", source.join("\n"), { targetTokens: 60 });

    expect(chunks[0]).toMatchObject({
      content: "const A = 1;",
      headingPath: "a.ts:1-1",
    });
  });

  it("keeps punctuation that starts a sentence of a long paragraph", () => {
    const text = `${"Edit the file. ".repeat(10)}.env holds the keys.`;

    const chunks = chunkMarkdown(text, { targetTokens: 20, overlapTokens: 0 });

    expect(chunks.map((c) => c.content).join(" ")).toContain(".env holds");
  });
});

describe("chunkCode", () => {
  it("cuts at top-level declarations and records the line range", () => {
    const source = [
      'import { db } from "./db";',
      "",
      "export function createUser(name: string) {",
      ...Array.from(
        { length: 30 },
        (_, i) => `  const step${i} = db.insert(name, ${i});`,
      ),
      "}",
      "",
      "export class Billing {",
      ...Array.from(
        { length: 30 },
        (_, i) => `  charge${i}() { return ${i}; }`,
      ),
      "}",
    ].join("\n");

    const chunks = chunkCode("src/users.ts", source, { targetTokens: 200 });

    const billing = chunks.find((c) =>
      c.content.startsWith("export class Billing"),
    );
    expect(billing?.headingPath).toMatch(/^src\/users\.ts:36-\d+$/);
    expect(
      chunks.find((c) => c.content.includes("createUser"))?.content,
    ).not.toContain("class Billing");
  });

  it("is picked by file extension", () => {
    expect(
      chunkDocument("a.py", "def run():\n    return 'a long enough body'\n")[0]
        .headingPath,
    ).toMatch(/^a\.py:/);
    expect(
      chunkDocument("a.md", "# T\n\nSome text that is long enough.")[0]
        .headingPath,
    ).toBe("T");
  });
});

describe("redactSecrets and versionHash", () => {
  it("removes tokens and keeps the key name of key=value secrets", () => {
    const { text, redacted } = redactSecrets(
      "Use ghp_abcdefghijklmnopqrstuvwxyz123456 or set password: hunter2hunter2 for staging.",
    );
    expect(redacted).toBe(2);
    expect(text).not.toContain("ghp_");
    expect(text).toContain(`password: ${REDACTED}`);
    const code =
      'api_key = os.environ.get("KEY")\nclient = Client(api_key=api_key)\ntoken: string = "placeholder"';
    expect(redactSecrets(code)).toEqual({ text: code, redacted: 0 });
  });

  // Every value below is made up; joined so secret scanners stay quiet.
  const FAKE_AWS = ["wJalrFAKE", "K7MDENG/bPxRfiCY", "NOTREAL0KEY"].join("/");
  const PEM_BEGIN = ["-----BEGIN", "RSA PRIVATE", "KEY-----"].join(" ");
  const PEM_END = ["-----END", "RSA PRIVATE", "KEY-----"].join(" ");
  const PEM_LINE =
    "MIIFAKEfakeFAKE0123456789+/fakeFAKEfake0123456789FAKEfakeFAKE01+/";
  const pemBody = (lines: number) => Array(lines).fill(PEM_LINE).join("\n");

  it.each([
    ['{ "password": "hunter2hunter2" }', '{ "password": "[REDACTED]" }'],
    [
      `"aws_secret_access_key": "${FAKE_AWS}",`,
      '"aws_secret_access_key": "[REDACTED]",',
    ],
    [`AWS_SECRET_ACCESS_KEY=${FAKE_AWS}`, "AWS_SECRET_ACCESS_KEY=[REDACTED]"],
    ["DB_PASSWORD=P@ssw0rd!2024", "DB_PASSWORD=[REDACTED]"],
    ["export DB_PASSWORD=correcthorse", "export DB_PASSWORD=[REDACTED]"],
    ["Use password: hunter2hunter2.", "Use password: [REDACTED]."],
    ["**Password:** `hunter2hunter2`", "**Password:** `[REDACTED]`"],
    [
      '{\\"clientSecret\\":\\"abc123def456\\"}',
      '{\\"clientSecret\\":\\"[REDACTED]\\"}',
    ],
    [
      'const password: string = "hunter2hunter2";',
      'const password: string = "[REDACTED]";',
    ],
    ["Uid=app;Pwd=Sup3rSecret9;Db=x", "Uid=app;Pwd=[REDACTED];Db=x"],
    [
      "postgres://app:Sup3rSecret9@host/db",
      "postgres://app:[REDACTED]@host/db",
    ],
    [
      "url = redis://:p@ss-Word1@cache:6379/0",
      "url = redis://:[REDACTED]@cache:6379/0",
    ],
  ])("redacts only the value in %s", (input, expected) => {
    expect(redactSecrets(input)).toEqual({ text: expected, redacted: 1 });
    // The saved copy of pasted text is redacted again on every re-sync.
    expect(redactSecrets(expected)).toEqual({ text: expected, redacted: 0 });
  });

  it.each([
    "password: required",
    "token: string",
    "token: Uint8Array;",
    "password: process.env.DB_PASSWORD",
    "password: process.env.DB_PASSWORD_2,",
    "const password = getPassword()",
    "const secret = await loadSecretV2(env1);",
    "password: <your-password>",
    "DB_PASSWORD=<your-password>",
    "DB_PASSWORD=${DB_PASSWORD_V2}",
    "API_TOKEN=$CI_TOKEN_2",
    '"password": "${DB_PASS_2}"',
    '"LOGIN$PASSWORD_LABEL": "Enter your password2 here"',
    '"password": "Use at least 8 characters"',
    'passwordLabel: "AUTH$PASSWORD_2",',
    'tokenEnv: "GITHUB_TOKEN_2",',
    "interface A { password: z.string().min(8), secretName: prod-db-2024 }",
    "secrets: I18nKey.ENVIRONMENT$CAPABILITY_SECRETS,",
    "max_tokens: 4096000",
    "secretary: jane2024smith",
    "PWD=/Users/someone/project2024",
    "token_url: https://auth2.example.com/oauth2/token",
    "See https://example.com:8080/a?mail=me@example.com",
    "postgres://${USER}:${PASS}@host/db and postgres://<user>:<password>@host",
  ])("leaves %s alone", (text) => {
    expect(redactSecrets(text)).toEqual({ text, redacted: 0 });
  });

  it("removes a whole private key as one secret and keeps the line count", () => {
    const text = `before\n${PEM_BEGIN}\n${pemBody(50)}\n${PEM_END}\nafter`;
    const clean = redactSecrets(text);
    expect(clean.redacted).toBe(1);
    expect(clean.text).toBe(`before\n${REDACTED}${"\n".repeat(51)}\nafter`);
  });

  it.each([
    ["plain", `${PEM_BEGIN}\nProc-Type: 4,ENCRYPTED\n\n${pemBody(20)}\nabc=`],
    ["quoted", `> ${PEM_BEGIN}\n> ${pemBody(20).replace(/\n/g, "\n> ")}`],
    ["escaped", `"key": "${PEM_BEGIN}\\n${pemBody(5).replace(/\n/g, "\\n")}`],
  ])("removes a %s private key that was cut off", (_name, key) => {
    const clean = redactSecrets(`intro\n${key}\n\nThe rest stays.`);
    expect(clean.redacted).toBe(1);
    expect(clean.text).not.toMatch(/FAKE|BEGIN/);
    expect(clean.text).toContain("The rest stays.");
    expect(clean.text.split("\n")).toHaveLength(key.split("\n").length + 3);
  });

  it("stays fast on 1 MB of hostile input", () => {
    const parts = [
      "password=",
      "password ",
      "-eyJ",
      "a://b:",
      'token:"',
      "secret_",
      PEM_BEGIN,
      `${PEM_BEGIN}\n`,
      " ",
      "a",
      "\\",
      "token=a.",
    ];
    const started = performance.now();
    for (const part of parts) {
      redactSecrets(part.repeat(Math.ceil(1_000_000 / part.length)));
      redactSecrets(
        `password="${part.repeat(Math.ceil(1_000_000 / part.length))}`,
      );
    }
    expect(performance.now() - started).toBeLessThan(15_000);
  }, 60_000);

  it("hashes identical text identically and different text differently", () => {
    expect(versionHash("same")).toBe(versionHash("same"));
    expect(versionHash("same")).not.toBe(versionHash("same."));
  });
});

describe("citations", () => {
  it("marks citations that point at no supplied source", () => {
    const segments = segmentAnswer(
      "Deploy from main [1]. Needs two approvals [2][4].",
      2,
    );
    expect(segments.filter((s) => s.kind === "cite")).toEqual([
      { kind: "cite", n: 1, valid: true },
      { kind: "cite", n: 2, valid: true },
      { kind: "cite", n: 4, valid: false },
    ]);
    expect(
      citationCoverage("Deploy from main [1]. Nobody knows why this is.", 1),
    ).toBe(0.5);
  });
});

describe("evaluation", () => {
  it("finds the first passage containing the expected text and scores recall and MRR", () => {
    const passages = [
      { content: "Unrelated text about logging." },
      { content: "Deploys need two approvals from the payments team." },
    ];
    expect(firstHitRank(passages, "two approvals")).toBe(2);
    expect(firstHitRank(passages, "three approvals")).toBeNull();

    const metrics = computeMetrics([
      { id: "a", question: "q", expected: "e", rank: 1, topTitle: null },
      { id: "b", question: "q", expected: "e", rank: 2, topTitle: null },
      { id: "c", question: "q", expected: "e", rank: null, topTitle: null },
    ]);
    expect(metrics).toEqual({
      cases: 3,
      recallAt1: 0.333,
      recallAt3: 0.667,
      recallAt5: 0.667,
      mrr: 0.5,
    });
  });
});
