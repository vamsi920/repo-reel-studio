import { afterEach, describe, expect, it, vi } from "vitest";
import { generateDataset } from "#/lib/synth/generate";
import { toSql, toSqlSchema } from "#/lib/synth/exporters";
import {
  inferSemantic,
  piiClassOf,
  withInferredSemantics,
} from "#/lib/synth/semantics";
import { validateDataset } from "#/lib/synth/validate";
import { scrubFreeText } from "#/lib/synth/pii-detect";
import {
  modelHash,
  modelProblems,
  type DataModel,
  type Entity,
  type Field,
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
  it("removes a name written next to contact details, not a column label", () => {
    expect(
      scrubFreeText(
        "Example contact: Jane Roe, jane.roe@acme-health.com. Ana María O'Neil <ana@acme.io>. Support Desk, help@acme.io. Work Email x@acme.io",
      ).text,
    ).toBe(
      "Example contact: [name], [email]. [name] <[email]>. Support Desk, [email]. Work Email [email]",
    );
  });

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

describe("break-fix: a range with an exception", () => {
  // "A fee is 10-500. A cancelled visit costs 0." failed its own checks.
  const visit = (feeRange: { min?: number; max?: number }): Entity => ({
    id: "visit",
    name: "Visit",
    evidence: [],
    fields: [
      { name: "id", type: "integer", primaryKey: true },
      { name: "status", type: "enum", enumValues: ["done", "cancelled"] },
      { name: "fee", type: "decimal", semantic: "price", ...feeRange },
    ],
  });
  const exception: DataModel["rules"][number] = {
    id: "r1",
    entity: "visit",
    description: "cancelled visits are free",
    spec: {
      kind: "implies",
      if: { field: "status", in: ["cancelled"] },
      then: { field: "fee", equals: 0 },
    },
  };

  it.each([
    [
      "a range rule",
      {
        ...one(visit({})),
        rules: [
          exception,
          {
            id: "r2",
            entity: "visit",
            description: "fee is 10-500",
            spec: { kind: "range", field: "fee", min: 10, max: 500 },
          },
        ],
      } as DataModel,
    ],
    [
      "the field's own range",
      { ...one(visit({ min: 10, max: 500 })), rules: [exception] },
    ],
  ])("generates valid rows with %s", (_label, model) => {
    const dataset = generateDataset(model, scenario({ visit: 60 }), {
      seed: 42,
      now: NOW,
    });

    const failed = validateDataset(model, dataset).checks.filter(
      (check) => !check.passed,
    );
    expect(failed).toEqual([]);
    const fees = (status: string) =>
      dataset.tables.visit
        .filter((row) => row.status === status)
        .map((row) => Number(row.fee));
    expect(new Set(fees("cancelled"))).toEqual(new Set([0]));
    expect(Math.min(...fees("done"))).toBeGreaterThanOrEqual(10);
  });

  it("still fails a value out of range that no rule wrote", () => {
    const model = { ...one(visit({ min: 10 })), rules: [exception] };
    const dataset = generateDataset(model, scenario({ visit: 2 }), {
      seed: 1,
      now: NOW,
    });
    dataset.tables.visit = [{ id: 1, status: "done", fee: 0 }];

    expect(validateDataset(model, dataset).ok).toBe(false);
  });

  it("lets the exception into the table's CHECK", () => {
    const model = { ...one(visit({ min: 10, max: 500 })), rules: [exception] };

    expect(toSqlSchema(model, ["visit"], "sqlite")).toContain(
      'OR "fee" IN (0)',
    );
  });
});

describe("break-fix: names of organizations", () => {
  it.each([
    ["clinic", "company"],
    ["partner_banks", "company"],
    ["bank_account", "full_name"],
    ["product", "title"],
  ])("a %s's name is a %s", (entity, semantic) => {
    expect(inferSemantic("name", "string", { entity })).toBe(semantic);
  });
});

it.each(["member_id", "employee_id"])(
  "does not take a reference called %s for a personal identifier",
  (name) => {
    const reference: Field = {
      name,
      type: "integer",
      references: { entity: "member", field: "id" },
    };

    const [field] = withInferredSemantics({
      name: "Booking",
      fields: [reference],
    }).fields;

    expect(field.semantic).toBe("id");
    expect(piiClassOf(field)).toBe("none");
    // The same name without a reference stays an identifier of a person.
    expect(piiClassOf({ name, type: "string" })).not.toBe("none");
  },
);

// BF-242: a short varchar like room_number held fragments of words.
describe("break-fix: room, unit and seat codes", () => {
  const codes: Field[] = [
    { name: "room_number", type: "string", maxLength: 10, unique: true },
    { name: "unitNumber", type: "string", maxLength: 4 },
    { name: "flat_no", type: "string", maxLength: 2 },
    { name: "seat_code", type: "string", maxLength: 3, unique: true },
    { name: "gate", type: "string", maxLength: 1 },
    { name: "locker_no", type: "string", maxLength: 1 },
    { name: "table_number", type: "text" },
  ];
  const model = one(
    withInferredSemantics({
      id: "booking",
      name: "Booking",
      evidence: [],
      fields: [{ name: "id", type: "integer", primaryKey: true }, ...codes],
      uniqueTogether: [["unitNumber", "flat_no"]],
    }),
  );
  const generate = () =>
    generateDataset(model, scenario({ booking: 150 }), { seed: 7, now: NOW })
      .tables.booking;

  it("look like codes, fit the column and stay unique, the same every time", () => {
    const rows = generate();

    for (const field of codes.filter((f) => f.name !== "gate")) {
      const values = rows.map((row) => String(row[field.name]));
      expect(values.filter((v) => !/^[A-F]?\d{1,4}[A-F]?$/.test(v))).toEqual(
        [],
      );
      expect(
        values.filter((v) => v.length > (field.maxLength ?? Infinity)),
      ).toEqual([]);
      if (field.unique) expect(new Set(values).size).toBe(rows.length);
    }
    expect(new Set(rows.map((r) => `${r.unitNumber}|${r.flat_no}`)).size).toBe(
      rows.length,
    );
    expect(generate()).toEqual(rows);
  });

  it("leave personal numbers, counts and described personal data alone", () => {
    expect(inferSemantic("house_number", "string")).toBe("street");
    expect(inferSemantic("account_number", "string")).toBe("bank_account");
    expect(inferSemantic("phone_number", "string")).toBe("phone");
    expect(inferSemantic("room_count", "integer")).toBe("count");
    expect(inferSemantic("community_number", "string")).toBe("generic");
    expect(
      inferSemantic("unit_number", "string", {
        description: "Passport number of the guest",
      }),
    ).toBe("passport_number");
  });
});

// BF-389 / BF-390: a clinic FRD on the live site. Record numbers broke their
// own format, once through a rule and once through the fix for a duplicate.
describe("break-fix: values with a declared format", () => {
  const record: Field = {
    name: "record_no",
    type: "string",
    maxLength: 12,
    unique: true,
    pattern: "^MR-\\d{4}-\\d{4}$",
  };
  const patients = (
    field: Field,
    rules: DataModel["rules"] = [],
  ): DataModel => ({
    ...one({
      id: "patient",
      name: "Patient",
      evidence: [],
      fields: [{ name: "id", type: "integer", primaryKey: true }, field],
    }),
    rules,
  });
  const failures = (model: DataModel, count: number) =>
    validateDataset(
      model,
      generateDataset(model, scenario({ patient: count }), {
        seed: 42,
        now: NOW,
      }),
    )
      .checks.filter((check) => check.failures > 0)
      .map((check) => [check.kind, check.failures]);

  it("follow a format given as a rule, not only one on the column", () => {
    const rule = {
      id: "mr",
      entity: "patient",
      description: "record_no format MR-YYYY-####",
      spec: {
        kind: "pattern" as const,
        field: "record_no",
        pattern: "^MR-(19|20)\\d{2}-\\d{4}$",
      },
    };

    expect(failures(patients(record, [rule]), 200)).toEqual([]);
    expect(
      failures(patients({ ...record, pattern: undefined }, [rule]), 200),
    ).toEqual([]);
  });

  it("keep the format when a duplicate is replaced", () => {
    const narrow = { ...record, pattern: "^MR-2016-0\\d{2}$" };

    expect(failures(patients(narrow), 60)).toEqual([]);
  });
});

// @spec BF-515 — a text key ignored its format and length, so every run failed its checks
describe("break-fix: synth natural keys", () => {
  const generate = (key: Partial<Field>, count = 200) => {
    const model: DataModel = {
      entities: [
        {
          id: "book",
          name: "Book",
          evidence: [],
          fields: [{ name: "isbn", type: "string", primaryKey: true, ...key }],
        },
        {
          id: "loan",
          name: "Loan",
          evidence: [],
          fields: [
            { name: "id", type: "uuid", primaryKey: true },
            {
              name: "book_key",
              type: key.type ?? "string",
              references: { entity: "book", field: key.name ?? "isbn" },
            },
          ],
        },
      ],
      rules: [],
      flows: [],
    };
    const dataset = generateDataset(
      model,
      scenario({ book: count, loan: count }),
      { seed: 42, now: NOW },
    );
    const keys = dataset.tables.book.map((row) => row[key.name ?? "isbn"]);
    return { keys, failed: failedChecks(model, dataset) };
  };
  const failedChecks = (
    model: DataModel,
    dataset: ReturnType<typeof generateDataset>,
  ) =>
    validateDataset(model, dataset)
      .checks.filter((check) => !check.passed)
      .map((check) => check.id);

  it.each<[string, Partial<Field>, RegExp]>([
    ["a pattern", { pattern: "^[0-9]{13}$", maxLength: 13 }, /^\d{13}$/],
    ["a short column", { name: "code", maxLength: 3 }, /^[0-9a-z]{3}$/],
    ["an e-mail", { name: "email" }, /^[^@\s]+@[^@\s]+\.[a-z]+$/],
    ["a text column", { name: "key", type: "text" }, /^c[0-9a-z]+$/],
  ])("keys with %s are valid, unique and referenced", (_, key, format) => {
    const { keys, failed } = generate(key);

    expect(failed).toEqual([]);
    expect(new Set(keys).size).toBe(200);
    for (const value of keys) expect(value).toMatch(format);
  });

  it("a numeric key starts at its declared minimum", () => {
    const { keys, failed } = generate(
      { name: "no", type: "integer", min: 1000 },
      3,
    );

    expect(failed).toEqual([]);
    expect(keys).toEqual([1000, 1001, 1002]);
  });
});
