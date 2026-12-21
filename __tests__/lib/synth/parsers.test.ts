import { describe, expect, it } from "vitest";
import {
  detectSchemaFormat,
  parseJsonSchema,
  parsePrisma,
  parseSchemaFile,
  parseSql,
} from "#/lib/synth/parsers";
import { toSqlSchema } from "#/lib/synth/exporters";
import { modelProblems, relationsOf } from "#/lib/synth/model";
import { OPENAPI_PETS, PRISMA_SHOP, SQL_BLOG } from "./fixtures";

function field(
  entities: ReturnType<typeof parsePrisma>["entities"],
  entity: string,
  name: string,
) {
  const e = entities.find((x) => x.id === entity);
  if (!e) throw new Error(`no entity ${entity}`);
  const f = e.fields.find((x) => x.name === name);
  if (!f) throw new Error(`no field ${entity}.${name}`);
  return f;
}

describe("prisma parser", () => {
  const { entities, warnings } = parsePrisma(PRISMA_SHOP);

  it("reads models, enums, maps, keys, relations and composite uniques", () => {
    expect(warnings).toEqual([]);
    expect(entities.map((e) => e.id)).toEqual([
      "user",
      "profile",
      "category",
      "product",
      "order",
      "order_item",
    ]);
    expect(entities.find((e) => e.id === "user")?.table).toBe("users");
    expect(field(entities, "user", "email")).toMatchObject({
      type: "string",
      unique: true,
      maxLength: 255,
    });
    expect(field(entities, "user", "id")).toMatchObject({
      primaryKey: true,
      generated: true,
      type: "integer",
    });
    expect(field(entities, "profile", "id").type).toBe("uuid");
    expect(field(entities, "order", "status")).toMatchObject({
      type: "enum",
      enumValues: ["PENDING", "PAID", "SHIPPED", "CANCELLED"],
    });
    expect(field(entities, "order", "total")).toMatchObject({
      type: "decimal",
      scale: 2,
    });
    expect(field(entities, "order", "shippedAt").nullable).toBe(true);
    // Relation fields become FKs on the scalar; back-references (Order[]) are not fields.
    expect(field(entities, "order", "userId").references).toEqual({
      entity: "user",
      field: "id",
    });
    expect(field(entities, "profile", "userId")).toMatchObject({
      unique: true,
      references: { entity: "user", field: "id" },
    });
    expect(field(entities, "category", "parentId").references).toEqual({
      entity: "category",
      field: "id",
    });
    expect(
      entities.find((e) => e.id === "user")?.fields.map((f) => f.name),
    ).not.toContain("orders");
    expect(entities.find((e) => e.id === "order_item")?.uniqueTogether).toEqual(
      [["orderId", "productId"]],
    );
    expect(modelProblems({ entities, rules: [], flows: [] })).toEqual([]);
    expect(relationsOf({ entities, rules: [], flows: [] })).toHaveLength(6);
  });
});

describe("prisma physical names", () => {
  it("records @map columns and keeps the model name as the default table", () => {
    const { entities } = parsePrisma(`
model OrderItem {
  id        Int      @id
  unitPrice Decimal  @map("unit_price")
  labels    String[] @map(name: "label_list")
  same      String   @map("same")
}
model Bill {
  id Int @id
  @@map(name: "bills")
}
`);
    expect(entities.map((e) => [e.id, e.table])).toEqual([
      ["order_item", "OrderItem"],
      ["bill", "bills"],
    ]);
    expect(entities[0].fields.map((f) => [f.name, f.column])).toEqual([
      ["id", undefined],
      ["unitPrice", "unit_price"],
      ["labels", "label_list"],
      ["same", undefined],
    ]);
  });
});

describe("sql parser", () => {
  const { entities, warnings } = parseSql(SQL_BLOG);

  it("reads tables, column constraints, pg enums, checks, table-level and ALTER foreign keys", () => {
    expect(entities.map((e) => e.id)).toEqual(["authors", "posts", "comments"]);
    expect(field(entities, "authors", "id")).toMatchObject({
      primaryKey: true,
      generated: true,
      type: "integer",
    });
    expect(field(entities, "authors", "username")).toMatchObject({
      unique: true,
      nullable: false,
      maxLength: 40,
    });
    expect(field(entities, "authors", "country_code")).toMatchObject({
      type: "string",
      nullable: true,
      maxLength: 2,
    });
    expect(field(entities, "authors", "created_at")).toMatchObject({
      type: "datetime",
      generated: true,
    });
    expect(field(entities, "posts", "state")).toMatchObject({
      type: "enum",
      enumValues: ["draft", "published", "archived"],
    });
    expect(field(entities, "posts", "author_id").references).toEqual({
      entity: "authors",
      field: "id",
    });
    expect(entities.find((e) => e.id === "posts")?.uniqueTogether).toEqual([
      ["author_id", "slug"],
    ]);
    expect(field(entities, "comments", "rating")).toMatchObject({
      type: "enum",
      enumValues: ["1", "2", "3", "4", "5"],
    });
    expect(field(entities, "comments", "post_id").references).toEqual({
      entity: "posts",
      field: "id",
    });
    expect(field(entities, "comments", "author_id")).toMatchObject({
      nullable: true,
      references: { entity: "authors", field: "id" },
    });
    expect(warnings).toEqual([]);
    expect(modelProblems({ entities, rules: [], flows: [] })).toEqual([]);
  });

  it.each([
    [
      "names that start with a constraint word",
      `CREATE TABLE bookings (id bigint PRIMARY KEY, guest varchar(40) NOT NULL,
        check_in date NOT NULL, check_out date NOT NULL, checksum text,
        unique_code varchar(12) NOT NULL, primary_contact text,
        foreign_id bigint, constraint_type text, key_id int, index_no int)`,
      [
        ["id", "integer"],
        ["guest", "string"],
        ["check_in", "date"],
        ["check_out", "date"],
        ["checksum", "text"],
        ["unique_code", "string"],
        ["primary_contact", "text"],
        ["foreign_id", "integer"],
        ["constraint_type", "text"],
        ["key_id", "integer"],
        ["index_no", "integer"],
      ],
    ],
    [
      "unquoted key / index columns next to MySQL index definitions",
      `CREATE TABLE settings (key varchar(40) NOT NULL, index integer, fulltext text,
        spatial enum('a','b'), KEY idx_key (key), KEY (index), INDEX i2 USING BTREE (key(10)),
        FULLTEXT KEY ft (fulltext), UNIQUE KEY uq (key(10), index))`,
      [
        ["key", "string"],
        ["index", "integer"],
        ["fulltext", "text"],
        ["spatial", "enum"],
      ],
    ],
    [
      "quoted names equal to keywords",
      `CREATE TABLE t ("primary" int, "unique" text, "check" date, "foreign" int,
        "constraint" text, "key" text, \`index\` int, [order] int,
        CONSTRAINT "odd name" CHECK ("primary" > 0),
        CONSTRAINT no_overlap EXCLUDE USING gist ("check" WITH &&))`,
      [
        ["primary", "integer"],
        ["unique", "text"],
        ["check", "date"],
        ["foreign", "integer"],
        ["constraint", "text"],
        ["key", "text"],
        ["index", "integer"],
        ["order", "integer"],
      ],
    ],
  ])("keeps every column: %s", (_label, sql, columns) => {
    const result = parseSql(sql);
    expect(result.warnings).toEqual([]);
    expect(result.entities[0].fields.map((f) => [f.name, f.type])).toEqual(
      columns,
    );
  });

  it("reads a pg_dump / Supabase dump: quoted schemas, long type names, keys added by ALTER", () => {
    const { entities: tables, warnings: problems } = parseSql(`
CREATE TYPE "public"."plan" AS ENUM ('free', 'pro');
CREATE TABLE IF NOT EXISTS "public"."users" (
    "id" bigint NOT NULL,
    "country" character varying(2) NOT NULL,
    "email" character varying(255) NOT NULL,
    "score" double precision,
    "plan" "public"."plan" DEFAULT 'free'::"public"."plan" NOT NULL,
    "flags" bit varying(8),
    "opens" time(0) without time zone,
    "tags" "text"[] DEFAULT '{}'::"text"[],
    "ref" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT "now"() NOT NULL
);
ALTER TABLE "public"."users" ALTER COLUMN "id" ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME "public"."users_id_seq"
    START WITH 1
);
CREATE TABLE public.memberships (
    user_id bigint NOT NULL,
    team character varying(40) NOT NULL,
    seat integer NOT NULL,
    "dotted.name" text
);
CREATE TABLE public.logs (id integer NOT NULL, CONSTRAINT "fk" FOREIGN KEY (id) REFERENCES "public"."users"("id"));
ALTER TABLE ONLY public.logs ALTER COLUMN id SET DEFAULT nextval('public.logs_id_seq'::regclass);
ALTER TABLE ONLY "public"."users"
    ADD CONSTRAINT "users_pkey" PRIMARY KEY ("id");
ALTER TABLE ONLY "public"."users"
    ADD CONSTRAINT "users_email_key" UNIQUE ("email");
ALTER TABLE ONLY public.memberships
    ADD CONSTRAINT memberships_pkey PRIMARY KEY (user_id, team);
ALTER TABLE ONLY public.memberships
    ADD CONSTRAINT memberships_seat_key UNIQUE (team, seat);
ALTER TABLE ONLY public.memberships
    ADD CONSTRAINT memberships_user_fkey FOREIGN KEY (user_id) REFERENCES "public"."users"("id") ON DELETE CASCADE;
`);
    expect(problems).toEqual([]);
    expect(tables.map((e) => [e.id, e.table])).toEqual([
      ["users", "users"],
      ["memberships", "memberships"],
      ["logs", "logs"],
    ]);
    expect(field(tables, "users", "id")).toMatchObject({
      type: "integer",
      primaryKey: true,
      unique: true,
      generated: true,
    });
    expect(field(tables, "users", "country")).toMatchObject({
      type: "string",
      maxLength: 2,
      nullable: false,
    });
    expect(field(tables, "users", "email").unique).toBe(true);
    expect(field(tables, "users", "score").type).toBe("float");
    expect(field(tables, "users", "plan")).toMatchObject({
      type: "enum",
      enumValues: ["free", "pro"],
      nullable: false,
    });
    expect(field(tables, "users", "flags")).toMatchObject({
      type: "string",
      maxLength: 8,
      pattern: "^[01]{1,8}$",
    });
    expect(field(tables, "users", "opens").type).toBe("time");
    expect(field(tables, "users", "tags")).toMatchObject({
      type: "array",
      items: "text",
    });
    expect(field(tables, "users", "ref")).toMatchObject({
      type: "uuid",
      generated: true,
    });
    expect(field(tables, "users", "created_at")).toMatchObject({
      type: "datetime",
      generated: true,
    });
    const memberships = tables.find((e) => e.id === "memberships")!;
    expect(memberships.uniqueTogether).toEqual([
      ["user_id", "team"],
      ["team", "seat"],
    ]);
    expect(memberships.fields.map((f) => f.name)).toContain("dotted.name");
    expect(field(tables, "memberships", "user_id").references).toEqual({
      entity: "users",
      field: "id",
    });
    expect(field(tables, "logs", "id")).toMatchObject({
      generated: true,
      references: { entity: "users", field: "id" },
    });
  });

  it("reads SQL Server ALTER statements separated by GO", () => {
    const { entities: tables } = parseSql(`
CREATE TABLE [dbo].[Users] ([Id] [int] NOT NULL, [Name] [nvarchar](50) NULL)
GO
CREATE TABLE [dbo].[Orders] ([Id] [int] NOT NULL, [UserId] [int] NOT NULL)
GO
ALTER TABLE [dbo].[Orders] WITH CHECK ADD CONSTRAINT [FK_O] FOREIGN KEY([UserId]) REFERENCES [dbo].[Users] ([Id])
GO
ALTER TABLE [dbo].[Orders] ADD CONSTRAINT [PK_O] PRIMARY KEY CLUSTERED ([Id] ASC)
GO
`);
    expect(field(tables, "users", "Name").maxLength).toBe(50);
    expect(field(tables, "orders", "Id").primaryKey).toBe(true);
    expect(field(tables, "orders", "UserId").references).toEqual({
      entity: "users",
      field: "Id",
    });
  });

  it("reads several actions in one ALTER TABLE (phpMyAdmin dumps)", () => {
    const { entities: tables } = parseSql(
      "CREATE TABLE `shop`.`users` (`id` int(11) NOT NULL, `email` varchar(80) NOT NULL);\n" +
        "ALTER TABLE `shop`.`users`\n  ADD PRIMARY KEY (`id`),\n  ADD UNIQUE KEY `email` (`email`);",
    );
    expect(field(tables, "users", "id").primaryKey).toBe(true);
    expect(field(tables, "users", "email").unique).toBe(true);
  });

  it("adds the columns later migrations add with ALTER TABLE", () => {
    const { entities: tables, warnings: problems } = parseSql(`
CREATE TYPE plan AS ENUM ('free', 'pro');
CREATE TABLE teams (id bigint PRIMARY KEY);
CREATE TABLE users (id bigint PRIMARY KEY, email varchar(80));
ALTER TABLE users ADD COLUMN IF NOT EXISTS email text;
ALTER TABLE users ADD COLUMN phone varchar(20) NOT NULL,
  ADD COLUMN plan plan DEFAULT 'free', ADD INDEX idx_phone (phone);
ALTER TABLE public.users ADD team_id bigint REFERENCES teams(id);
ALTER TABLE users ADD CONSTRAINT users_phone_key UNIQUE (phone);
ALTER TABLE users ADD DEFAULT 0 FOR id;
`);
    expect(problems).toEqual([]);
    const users = tables.find((e) => e.id === "users")!;
    expect(users.fields.map((f) => [f.name, f.type])).toEqual([
      ["id", "integer"],
      ["email", "string"],
      ["phone", "string"],
      ["plan", "enum"],
      ["team_id", "integer"],
    ]);
    expect(field(tables, "users", "phone")).toMatchObject({
      nullable: false,
      unique: true,
      maxLength: 20,
    });
    expect(field(tables, "users", "team_id").references).toEqual({
      entity: "teams",
      field: "id",
    });
  });

  it("reads CREATE UNIQUE INDEX, but not a partial or expression index, as uniqueness", () => {
    const { entities: tables, warnings: problems } = parseSql(`
CREATE TABLE members (id int, email text, team int, slug text, nick text, code text, "Odd" text);
CREATE UNIQUE INDEX members_email ON public.members USING btree (email text_pattern_ops DESC);
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "m_team_slug" ON ONLY "public"."members" ("team", "slug") WITH (fillfactor = 70);
CREATE UNIQUE INDEX ON members ("Odd");
CREATE UNIQUE INDEX m_nick ON members (nick) WHERE (nick IS NOT NULL);
CREATE UNIQUE INDEX m_code ON members (lower(code));
CREATE INDEX m_id ON members (id);
`);
    const members = tables[0];
    expect(members.fields.filter((f) => f.unique).map((f) => f.name)).toEqual([
      "email",
      "Odd",
    ]);
    expect(members.uniqueTogether).toEqual([["team", "slug"]]);
    expect(problems).toHaveLength(2);
  });

  it.each([
    [
      `CONSTRAINT c CHECK (((status)::text = ANY ((ARRAY['in (a)'::character varying, 'it''s'::character varying])::text[])))`,
      ["in (a)", "it's"],
    ],
    [
      `CONSTRAINT "c" CHECK (("status" = ANY (ARRAY['a'::"text", 'b'::"text"])))`,
      ["a", "b"],
    ],
    [`CHECK ((status = ANY (ARRAY[1, 2, 3])))`, ["1", "2", "3"]],
    [
      `CHECK (((status = ANY (ARRAY['a'::text])) OR (kind = 'x'::text)))`,
      undefined,
    ],
  ])("reads pg_dump's = ANY (ARRAY[...]) check: %s", (check, values) => {
    const { entities: tables } = parseSql(
      `CREATE TABLE t (status character varying(20) NOT NULL, kind text, ${check});`,
    );
    const altered = parseSql(
      `CREATE TABLE t (status character varying(20), kind text);\nALTER TABLE ONLY t ADD ${check};`,
    );
    for (const list of [tables, altered.entities]) {
      expect(field(list, "t", "status").enumValues).toEqual(values);
      expect(field(list, "t", "status").type).toBe(values ? "enum" : "string");
    }
  });

  it("keeps same-named tables of two schemas apart, with keys and references on the right one", () => {
    const { entities: tables, warnings: problems } = parseSql(`
CREATE TABLE auth.users (id uuid NOT NULL, encrypted_password text);
CREATE TABLE public.users (id bigint NOT NULL, handle text, auth_id uuid);
CREATE TABLE public.posts (id bigint NOT NULL, author_id bigint);
ALTER TABLE ONLY auth.users ADD CONSTRAINT users_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.users ADD CONSTRAINT users_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.users ADD CONSTRAINT u_auth FOREIGN KEY (auth_id) REFERENCES auth.users(id);
ALTER TABLE ONLY public.posts ADD CONSTRAINT p_author FOREIGN KEY (author_id) REFERENCES public.users(id);
CREATE UNIQUE INDEX users_handle ON public.users (handle);
COMMENT ON COLUMN auth.users.encrypted_password IS 'bcrypt';
`);
    const model = { entities: tables, rules: [], flows: [] };
    expect(problems).toEqual([]);
    expect(modelProblems(model)).toEqual([]);
    expect(tables.map((e) => [e.id, e.schema, e.table])).toEqual([
      ["auth_users", "auth", "users"],
      ["users", undefined, "users"],
      ["posts", undefined, "posts"],
    ]);
    expect(field(tables, "auth_users", "id").primaryKey).toBe(true);
    expect(field(tables, "auth_users", "encrypted_password").description).toBe(
      "bcrypt",
    );
    expect(field(tables, "users", "handle").unique).toBe(true);
    expect(field(tables, "users", "auth_id").references?.entity).toBe(
      "auth_users",
    );
    expect(field(tables, "posts", "author_id").references?.entity).toBe(
      "users",
    );

    // The exported files must address both tables, not "users" twice.
    const order = tables.map((e) => e.id);
    const ddl = toSqlSchema(model, order, "postgres");
    expect(ddl).toContain('CREATE SCHEMA IF NOT EXISTS "auth";');
    expect(ddl).toContain('CREATE TABLE IF NOT EXISTS "auth"."users"');
    expect(ddl).toContain('CREATE TABLE IF NOT EXISTS "users"');
    expect(ddl).toContain('REFERENCES "auth"."users" ("id")');
    expect(toSqlSchema(model, order, "sqlite")).toContain('"auth_users"');
  });

  it("reports a file without tables instead of throwing", () => {
    const result = parseSql("SELECT 1;", "q.sql");
    expect(result.entities).toEqual([]);
    expect(result.warnings[0]).toMatch(/no CREATE TABLE/);
  });
});

describe("json schema / openapi parser", () => {
  const { entities, warnings, format } = parseJsonSchema(
    OPENAPI_PETS,
    "openapi.json",
  );

  it("turns component schemas into entities, $ref objects into foreign keys and skips has-many arrays", () => {
    expect(format).toBe("openapi");
    expect(entities.map((e) => e.id)).toEqual([
      "owner",
      "pet",
      "visit",
      "error",
    ]);
    expect(field(entities, "owner", "id")).toMatchObject({
      type: "uuid",
      primaryKey: true,
    });
    expect(field(entities, "owner", "email")).toMatchObject({
      semantic: "email",
      maxLength: 254,
      nullable: false,
    });
    expect(field(entities, "owner", "website")).toMatchObject({
      semantic: "url",
      nullable: true,
    });
    expect(field(entities, "owner", "age")).toMatchObject({
      type: "integer",
      min: 18,
      max: 120,
    });
    expect(field(entities, "pet", "species")).toMatchObject({
      type: "enum",
      enumValues: ["dog", "cat", "bird"],
    });
    expect(field(entities, "pet", "weightKg")).toMatchObject({
      type: "float",
      min: 0.1,
      max: 90,
    });
    expect(field(entities, "pet", "owner_id").references).toEqual({
      entity: "owner",
      field: "id",
    });
    expect(field(entities, "pet", "tags").type).toBe("array");
    expect(
      entities.find((e) => e.id === "pet")?.fields.map((f) => f.name),
    ).not.toContain("visits");
    expect(field(entities, "pet", "bornOn")).toMatchObject({
      type: "date",
      nullable: true,
    });
    expect(field(entities, "visit", "pet_id").references).toEqual({
      entity: "pet",
      field: "id",
    });
    expect(warnings).toEqual([]);
  });

  it("rejects non-JSON clearly", () => {
    const result = parseJsonSchema("openapi: 3.0.0\n", "openapi.yaml");
    expect(result.entities).toEqual([]);
    expect(result.warnings[0]).toMatch(/not valid JSON/);
  });
});

describe("format detection", () => {
  it.each([
    ["prisma/schema.prisma", "model X { id Int @id }", "prisma"],
    ["db/migrations/001.sql", "create table t (id int)", "sql"],
    ["openapi.json", '{"openapi":"3.0.0"}', "openapi"],
    ["user.schema.json", '{"type":"object"}', "json-schema"],
    ["notes.txt", "hello", null],
    ["unknown", "datasource db {}\nmodel A { id Int @id }", "prisma"],
  ])("%s → %s", (path, content, expected) => {
    expect(detectSchemaFormat(path, content)).toBe(expected);
  });

  it("parseSchemaFile infers semantics on every field", () => {
    const { entities } = parseSchemaFile("schema.prisma", PRISMA_SHOP);
    for (const e of entities)
      for (const f of e.fields) expect(f.semantic).toBeDefined();
    expect(field(entities, "user", "email").semantic).toBe("email");
    expect(field(entities, "user", "firstName").semantic).toBe("first_name");
    expect(field(entities, "product", "priceCents").semantic).toBe("price");
    expect(field(entities, "order", "placedAt").semantic).toBe("date_past");
  });
});
