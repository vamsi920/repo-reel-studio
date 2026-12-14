import { afterEach, describe, expect, it, vi } from "vitest";
import { generateDataset } from "#/lib/synth/generate";
import { toSql } from "#/lib/synth/exporters";
import { scrubFreeText } from "#/lib/synth/pii-detect";
import {
  modelHash,
  modelProblems,
  type DataModel,
  type Entity,
} from "#/lib/synth/model";

const NOW = new Date("2026-06-01T00:00:00Z");
const scenario = (counts: Record<string, number>) => ({
  id: "s",
  name: "s",
  counts,
});
const one = (entity: Entity): DataModel => ({
  entities: [entity],
  rules: [],
  flows: [],
});

describe("break-fix: synth determinism", () => {
  afterEach(() => vi.useRealTimers());

  it("an implies rule gives the same bytes for the same model, scenario, seed and now", () => {
    // Arrange
    const model: DataModel = {
      entities: [
        {
          id: "orders",
          name: "Order",
          evidence: [],
          fields: [
            { name: "id", type: "integer", primaryKey: true },
            { name: "status", type: "enum", enumValues: ["new", "shipped"] },
            { name: "shipped_at", type: "datetime", nullable: true },
          ],
        },
      ],
      rules: [
        {
          id: "r1",
          entity: "orders",
          description: "shipped orders have a ship date",
          spec: {
            kind: "implies",
            if: { field: "status", in: ["shipped"] },
            then: { field: "shipped_at", isNull: false },
          },
        },
      ],
      flows: [],
    };
    const run = () =>
      generateDataset(
        model,
        { ...scenario({ orders: 40 }), nullRate: 0.9 },
        { seed: 7, now: NOW },
      ).tables;

    // Act
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const first = run();
    vi.setSystemTime(new Date("2026-03-01T00:00:00Z"));
    const second = run();

    // Assert
    expect(second).toEqual(first);
  });
});

describe("break-fix: synth model checks", () => {
  it("reports two entities sharing one id", () => {
    // Arrange
    const users: Entity = {
      id: "users",
      name: "User",
      evidence: [],
      fields: [{ name: "id", type: "integer", primaryKey: true }],
    };
    const model: DataModel = {
      entities: [
        users,
        {
          ...users,
          name: "Account",
          fields: [{ name: "uid", type: "uuid", primaryKey: true }],
        },
      ],
      rules: [],
      flows: [],
    };

    // Act / Assert -- otherwise one table silently overwrites the other
    expect(modelProblems(model)).not.toEqual([]);
  });

  it("modelHash changes when a field's pattern changes", () => {
    // Arrange
    const plain = one({
      id: "t",
      name: "T",
      evidence: [],
      fields: [{ name: "code", type: "string" }],
    });
    const patterned = one({
      id: "t",
      name: "T",
      evidence: [],
      fields: [{ name: "code", type: "string", pattern: "^[A-Z]{3}$" }],
    });

    // Act / Assert
    expect(modelHash(patterned)).not.toBe(modelHash(plain));
  });
});

describe("break-fix: synth SQL exporters", () => {
  it("postgres sequence reset quotes a mixed-case table name", () => {
    // Arrange -- Prisma model names are PascalCase tables
    const model = one({
      id: "user_account",
      name: "UserAccount",
      table: "UserAccount",
      evidence: [],
      fields: [
        { name: "id", type: "integer", primaryKey: true, generated: true },
      ],
    });
    const dataset = generateDataset(model, scenario({ user_account: 2 }), {
      seed: 1,
      now: NOW,
    });

    // Act
    const sql = toSql(model, dataset, "postgres");

    // Assert -- unquoted, Postgres folds it to "useraccount" and the
    // whole BEGIN..COMMIT seed aborts
    expect(sql).toContain(`pg_get_serial_sequence('"UserAccount"', 'id')`);
  });

  it("postgres writes an array column as an array, not jsonb", () => {
    // Arrange -- toSqlSchema declares array columns TEXT[] on postgres
    const model = one({
      id: "posts",
      name: "Post",
      evidence: [],
      fields: [
        { name: "id", type: "integer", primaryKey: true },
        { name: "tags", type: "array", items: "string" },
      ],
    });
    const dataset = generateDataset(model, scenario({ posts: 1 }), {
      seed: 1,
      now: NOW,
    });

    // Act
    const sql = toSql(model, dataset, "postgres");

    // Assert
    expect(sql).not.toContain("::jsonb");
    expect(sql).toMatch(/ARRAY\[/);
  });

  it("generates integer elements for an integer array", () => {
    // Arrange -- Prisma `scores Int[]`
    const model = one({
      id: "t",
      name: "T",
      evidence: [],
      fields: [
        { name: "id", type: "integer", primaryKey: true },
        { name: "scores", type: "array", items: "integer" },
      ],
    });

    // Act
    const rows = generateDataset(model, scenario({ t: 3 }), {
      seed: 1,
      now: NOW,
    }).tables.t;

    // Assert
    for (const row of rows) {
      for (const v of row.scores as unknown[]) expect(typeof v).toBe("number");
    }
  });

  it("oracle quotes reserved words used as table and column names", () => {
    // Arrange
    const model = one({
      id: "order",
      name: "Order",
      evidence: [],
      fields: [
        { name: "id", type: "integer", primaryKey: true },
        { name: "comment", type: "string" },
        { name: "date", type: "date" },
      ],
    });
    const dataset = generateDataset(model, scenario({ order: 1 }), {
      seed: 1,
      now: NOW,
    });

    // Act
    const sql = toSql(model, dataset, "oracle");

    // Assert -- `INSERT INTO order (id, comment, date)` is ORA-00903/00928
    expect(sql).not.toMatch(/INSERT INTO order \(/);
    expect(sql).not.toMatch(/, comment, date\)/);
  });
});

describe("break-fix: free-text PII scrubbing", () => {
  it.each([
    ["US phone in parentheses", "Call me at (415) 555-2671 today", "555-2671"],
    ["phone with country code", "ring +1 (415) 555-2671", "555-2671"],
    ["IPv6 address", "from 2001:db8::8a2e:370:7334 login", "2001:db8"],
    ["MAC address", "device 00:1A:2B:3C:4D:5E paired", "00:1A:2B"],
  ])("removes a %s", (_label, text, leaked) => {
    // Act
    const { text: scrubbed } = scrubFreeText(text);

    // Assert
    expect(scrubbed).not.toContain(leaked);
  });
});
