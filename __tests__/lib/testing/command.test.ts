import { describe, expect, it } from "vitest";
import { isStudioCommand, runnerOf } from "#/lib/testing/command";

describe("runnerOf", () => {
  it.each([
    [
      "mkdir -p .neotest/results && node --test --test-reporter=junit",
      "node --test",
    ],
    ["cd web && rm -rf out; export CI=1 && npx vitest run", "vitest"],
    ["CI=1 NODE_ENV=test npx -y vitest@3.1.0 run", "vitest"],
    ["npx --package @stryker-mutator/core stryker run", "stryker"],
    ["npx @axe-core/cli http://localhost:3000", "@axe-core/cli"],
    ["pnpm exec playwright test", "playwright"],
    ["npx playwright install && npx playwright test", "playwright"],
    ["yarn vitest run", "vitest"],
    ["npm ci && npm run build && npm run test:e2e -- --ci", "npm run test:e2e"],
    ["npm audit --json > .neotest/results/audit.json || true", "npm audit"],
    ["env FOO=1 timeout 60 python3 -m pytest -q", "pytest"],
    ["python -m pip install -r r.txt && poetry run pytest", "pytest"],
    ["go test -json ./... 2>&1 | tee out.json", "go test"],
    ["node server.js & sleep 2; k6 run load.js", "k6"],
    ["bash -lc 'mkdir -p out && cargo test'", "cargo test"],
    ["node node_modules/.bin/jest", "jest"],
    ["node tests/api.mjs", "node"],
    ["./gradlew test", "gradlew"],
    ['node -e "a && b; mkdir"', "node"],
    [
      "mkdir -p .neotest/results && T=$(mktemp -d) && cp package.json $T/ && (cd $T && npm i --package-lock-only --ignore-scripts >/dev/null 2>&1; npm audit --json) > .neotest/results/npm-audit.json; rm -rf $T; true",
      "npm audit",
    ],
    ["OUT=`mktemp -d; echo x` && npx vitest run", "vitest"],
    [
      'cd "$(git rev-parse --show-toplevel || echo ".")" && pytest -q',
      "pytest",
    ],
    ["PORT=$((3000 + 1)) ID=$(echo $(date +%s; id)) k6 run load.js", "k6"],
    ["mkdir -p out", "mkdir"],
    ["", ""],
  ])("%s -> %s", (command, tool) => {
    expect(runnerOf(command)).toBe(tool);
  });
});

describe("isStudioCommand", () => {
  it.each([
    ["test_control prove src/a.ts unit", true],
    ["mkdir -p x && CI=1 test_control run", true],
    ["test_control(prove)", true],
    ["npx stryker run", false],
    ["prove -r t/", false],
    ["node --test tests/test_control.test.js", false],
    ["echo 'use test_control prove'", false],
  ])("%s -> %s", (command, expected) => {
    expect(isStudioCommand(command)).toBe(expected);
  });
});
