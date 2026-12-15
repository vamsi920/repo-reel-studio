#!/usr/bin/env node
/**
 * Turns runs.jsonl into summary.json for the published page.
 *
 *   node case-studies/bots/bench/summarize.mjs runs.jsonl outDir
 *
 * Rows that ended in a harness error (the page never loaded) are not a result
 * of the bot: they are counted and left out. Local paths are removed.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { SCENARIOS } from "./scenarios.mjs";

const [input, outDir] = process.argv.slice(2);
const rows = readFileSync(input, "utf8").trim().split("\n").map((line) => JSON.parse(line));
const runs = rows.filter((row) => !row.error);
const order = new Map(SCENARIOS.map((s, i) => [s.id, i]));
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length / 2;
  return sorted.length % 2 ? sorted[Math.floor(mid)] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const round = (value) => Math.round(value * 1e4) / 1e4;

const models = [...new Set(runs.map((r) => r.model))].map((model) => {
  const own = runs.filter((r) => r.model === model);
  const checks = own.flatMap((r) => Object.values(r.checks));
  return {
    model, runs: own.length, passed: own.filter((r) => r.pass).length,
    checks: checks.length, checksPassed: checks.filter(Boolean).length,
    totalCost: round(own.reduce((sum, r) => sum + r.cost, 0)),
    medianCost: round(median(own.map((r) => r.cost))),
  };
});
const scenarios = SCENARIOS.map(({ id, title }) => ({
  id, title,
  byModel: Object.fromEntries(models.map(({ model }) => {
    const own = runs.filter((r) => r.model === model && r.scenario === id);
    return [model, {
      runs: own.length, passed: own.filter((r) => r.pass).length,
      cost: own.length ? round(own.reduce((sum, r) => sum + r.cost, 0) / own.length) : null,
      missed: own.flatMap((r) => Object.entries(r.checks).filter(([, ok]) => !ok).map(([name]) => name)),
    }];
  })),
}));
mkdirSync(outDir, { recursive: true });
writeFileSync(path.join(outDir, "summary.json"), `${JSON.stringify({
  runs: runs.length, passed: runs.filter((r) => r.pass).length, harnessErrors: rows.length - runs.length,
  totalCost: round(runs.reduce((sum, r) => sum + r.cost, 0)), models, scenarios,
}, null, 2)}\n`);
writeFileSync(path.join(outDir, "runs.jsonl"), runs
  .sort((a, b) => order.get(a.scenario) - order.get(b.scenario) || a.model.localeCompare(b.model) || a.rep - b.rep)
  .map(({ dir, error, wallSeconds, ...row }) => JSON.stringify(row)).join("\n") + "\n");
