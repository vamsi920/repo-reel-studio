import { describe, expect, it } from "vitest";
import { extractFromDocument } from "#/lib/synth/documents/extract";
import { generateDataset } from "#/lib/synth/generate";
import { validateDataset } from "#/lib/synth/validate";
import type { DataModel, Field, Rule } from "#/lib/synth/model";

const NOW = new Date("2026-12-17T00:00:00Z");
const ROWS = 200;

function generate(
  fields: Field[],
  rules: Rule[] = [],
  options: { edgeCases?: boolean } = {},
) {
  const model: DataModel = {
    entities: [
      {
        id: "room",
        name: "Room",
        evidence: [],
        fields: [{ name: "id", type: "integer", primaryKey: true }, ...fields],
      },
    ],
    rules,
    flows: [],
  };
  const dataset = generateDataset(
    model,
    { id: "s", name: "s", counts: { room: ROWS }, ...options },
    { seed: 7, now: NOW },
  );
  return {
    rows: dataset.tables.room,
    failures: validateDataset(model, dataset).checks.filter(
      (c) => c.failures > 0,
    ),
  };
}

const range = (field: string, min?: number, max?: number): Rule => ({
  id: `r-${field}`,
  entity: "room",
  description: `${field} range`,
  spec: { kind: "range", field, min, max },
});

/** Share of rows that hold the single most common value. */
function topShare(values: unknown[]): number {
  const counts = new Map<unknown, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return Math.max(...counts.values()) / values.length;
}

describe("break-fix: synth ranges", () => {
  it.each([
    ["nightly_rate", "decimal", 49.5, 1250],
    ["discount_pct", "decimal", undefined, 35],
    ["floor", "integer", 1, 12],
    ["temperature_offset", "integer", -5, 5],
    ["weight", "integer", 2000, undefined],
  ] as const)(
    "spreads %s over the range a rule gives instead of piling up on its limit",
    (name, type, min, max) => {
      const { rows, failures } = generate(
        [{ name, type, scale: type === "decimal" ? 2 : undefined }],
        [range(name, min, max)],
      );

      expect(failures).toEqual([]);
      expect(topShare(rows.map((row) => row[name]))).toBeLessThan(0.3);
    },
  );

  it("reaches both ends of a wide range", () => {
    const { rows } = generate([
      { name: "elevation", type: "decimal", scale: 2, min: -500, max: 4000 },
    ]);
    const values = rows.map((row) => row.elevation as number);

    expect(Math.min(...values)).toBeLessThan(0);
    expect(Math.max(...values)).toBeGreaterThan(3000);
  });

  it("spreads values over limits declared on the field itself", () => {
    const { rows } = generate([
      { name: "price", type: "decimal", scale: 2, min: 300, max: 900 },
    ]);

    expect(topShare(rows.map((row) => row.price))).toBeLessThan(0.1);
  });
});

describe("break-fix: synth required dates", () => {
  it("writes a cancellation time when a rule requires one", () => {
    const { rows, failures } = generate(
      [
        { name: "status", type: "enum", enumValues: ["booked", "cancelled"] },
        { name: "cancelled_at", type: "datetime", nullable: true },
      ],
      [
        {
          id: "REQ-5",
          entity: "room",
          description: "cancelled rows have a time",
          spec: {
            kind: "implies",
            if: { field: "status", in: ["cancelled"] },
            then: { field: "cancelled_at", isNull: false },
          },
        },
      ],
    );

    expect(rows.some((row) => row.status === "cancelled")).toBe(true);
    expect(failures).toEqual([]);
  });

  it("fills a mandatory deletion date", () => {
    const { failures } = generate([
      { name: "deleted_at", type: "datetime", nullable: false },
    ]);

    expect(failures).toEqual([]);
  });
});

describe("break-fix: conditions in requirement documents", () => {
  const DOC = `## Entity: Order
| Field | Type | Mandatory | Values |
|---|---|---|---|
| order_id | integer | Y | |
| status | varchar | Y | booked, cancelled |
| cancelled_at | timestamp | N | |
`;

  it.each([
    "REQ-5 If status is cancelled then cancelled_at is required.",
    "REQ-5 If status is cancelled, cancelled_at is required.",
  ])("reads %s as a rule, not as a field", (sentence) => {
    const model = extractFromDocument(`${DOC}\n${sentence}`);

    expect(model.entities[0].fields.map((field) => field.name)).toEqual([
      "id",
      "status",
      "cancelled_at",
    ]);
    expect(model.rules.map((rule) => rule.spec)).toEqual([
      {
        kind: "implies",
        if: { field: "status", in: ["cancelled"] },
        then: { field: "cancelled_at", isNull: false },
      },
    ]);
  });

  it("does not invent a field from a condition it cannot read", () => {
    const model = extractFromDocument(
      `${DOC}\nREQ-6 If the season is high is required.`,
    );

    expect(
      model.entities[0].fields.some((field) => field.name.startsWith("if_")),
    ).toBe(false);
  });
});
