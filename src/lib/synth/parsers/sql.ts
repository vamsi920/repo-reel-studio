import { slugId, type Entity, type Field } from "../model";
import { normalizeType } from "../semantics";
import type { ParseResult } from "./types";

/**
 * SQL DDL parser for the dialects migrations are usually written in
 * (PostgreSQL, MySQL, SQLite). Reads `CREATE TABLE`, column constraints,
 * table-level `PRIMARY KEY` / `UNIQUE` / `FOREIGN KEY`, `CHECK (col IN (...))`
 * as enums, MySQL `ENUM(...)`, PostgreSQL `CREATE TYPE ... AS ENUM`, and
 * `ALTER TABLE ... ADD [CONSTRAINT] FOREIGN KEY`. Anything else is ignored
 * with a warning rather than failing the whole file.
 */

function stripComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/--.*$/gm, "")
    .replace(/^#.*$/gm, "");
}

/**
 * Building blocks for the patterns below. An identifier is quoted ("a",
 * `a`, [a]) or a plain word; a qualified name joins them with dots, so a dot
 * inside quotes does not split it. `ARGS` is one parenthesised list whose
 * string literals may hold parentheses. (`\x60` is a backtick.)
 */
const IDENT = String.raw`(?:"(?:[^"]|"")*"|\x60(?:[^\x60]|\x60\x60)*\x60|\[[^\]]+\]|[\p{L}\p{N}_$]+)`;
const QNAME = String.raw`${IDENT}(?:\s*\.\s*${IDENT})*`;
const ARGS = String.raw`\((?:[^()']|'[^']*')*\)`;

/** Type names of more than one word; the length may sit in the middle. */
const LONG_TYPE = String.raw`(?:timestamp|time)\s*(?:\(\s*\d+\s*\))?\s*with(?:out)?\s+(?:local\s+)?time\s+zone|(?:national\s+)?char(?:acter)?\s+varying|national\s+character|bit\s+varying|double\s+precision`;

const IDENT_RE = new RegExp(IDENT, "gu");
const COLUMN_RE = new RegExp(
  String.raw`^(${IDENT})\s+(${LONG_TYPE}|${QNAME})(\s*${ARGS})?((?:\s*\[\d*\])+)?(\s.*)?$`,
  "isu",
);
/** CONSTRAINT is reserved everywhere, so unquoted it is never a column. */
const CONSTRAINT_PREFIX_RE = new RegExp(
  String.raw`^CONSTRAINT\s+(?:(?!(?:PRIMARY|UNIQUE|FOREIGN|CHECK)\b)${IDENT}\s+)?`,
  "iu",
);
const FOREIGN_KEY_RE = new RegExp(
  String.raw`^FOREIGN\s+KEY\s*(?:${IDENT}\s*)?(${ARGS})\s*REFERENCES\s+(${QNAME})\s*(${ARGS})?`,
  "iu",
);
const INLINE_REFERENCE_RE = new RegExp(
  String.raw`\bREFERENCES\s+(${QNAME})\s*(${ARGS})?`,
  "iu",
);
const CHECK_IN_RE = new RegExp(
  String.raw`CHECK\s*\(\s*(${IDENT})\s+IN\s*(${ARGS})\s*\)`,
  "iu",
);
/**
 * MySQL `KEY name (cols)` / `INDEX (cols)`. KEY, INDEX, FULLTEXT and SPATIAL
 * are also legal column names: in `key varchar(40)` the list holds a length
 * and in `key enum('a')` a value, never a column.
 */
const INDEX_RE = new RegExp(
  String.raw`^(?:(?:FULLTEXT|SPATIAL)(?:\s+(?:INDEX|KEY))?|INDEX|KEY)\b\s*(?:${IDENT}\s*)?(?:USING\s+\w+\s*)?\(\s*(?![\d'\s])`,
  "iu",
);

function unquote(ident: string): string {
  const name = ident.trim();
  const inner = name.slice(1, -1);
  if (name.startsWith('"')) return inner.replace(/""/g, '"');
  if (name.startsWith("`")) return inner.replace(/``/g, "`");
  return name.startsWith("[") ? inner : name;
}

/** `"public"."users"` as `["public", "users"]`. */
function nameParts(qualified: string): string[] {
  return (qualified.match(IDENT_RE) ?? []).map(unquote);
}

/** The table, type or column a possibly schema-qualified name points at. */
function lastName(qualified: string): string {
  return nameParts(qualified).pop() ?? qualified.trim();
}

/** Split on commas that are not inside parentheses or quotes. */
function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let current = "";
  for (const ch of text) {
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "(") depth += 1;
    if (ch === ")") depth -= 1;
    if (ch === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

/** Contents of the first balanced `(...)` in the text. */
function firstParens(text: string): string {
  const start = text.indexOf("(");
  if (start < 0) return "";
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    if (text[i] === "(") depth += 1;
    else if (text[i] === ")") depth -= 1;
    if (depth === 0) return text.slice(start + 1, i);
  }
  return text.slice(start + 1);
}

/** Column names of a key: `(a, "b", c(10), d DESC)`. */
function columnList(args: string): string[] {
  return splitTopLevel(firstParens(args))
    .map((part) => nameParts(part)[0])
    .filter(Boolean);
}

/** By exact name, else ignoring case as databases do for unquoted names. */
function findColumn(fields: Field[], name: string): Field | undefined {
  return (
    fields.find((f) => f.name === name) ??
    fields.find((f) => f.name.toLowerCase() === name.toLowerCase())
  );
}

function enumLiterals(text: string): string[] {
  const quoted = [...text.matchAll(/'((?:[^']|'')*)'/g)].map((m) =>
    m[1].replace(/''/g, "'"),
  );
  if (quoted.length) return quoted;
  // Numeric lists: CHECK (rating IN (1, 2, 3))
  return text
    .split(",")
    .map((v) => v.trim())
    .filter((v) => /^-?\d+(\.\d+)?$/.test(v));
}

interface PendingFk {
  table: string;
  columns: string[];
  refTable: string;
  refColumns: string[];
}

/** Reads one `name type [constraints]` definition; null when it is not one. */
function parseColumn(
  part: string,
  pgEnums: Map<string, string[]>,
): { field: Field; reference?: { table: string; columns: string[] } } | null {
  const col = part.match(COLUMN_RE);
  if (!col) return null;
  const name = unquote(col[1]);
  // `timestamp(3) with time zone`: the precision is not part of the name.
  const typeWord = new RegExp(`^(?:${LONG_TYPE})$`, "i").test(col[2])
    ? col[2].replace(/\(.*?\)/, " ").replace(/\s+/g, " ")
    : lastName(col[2]);
  const typeArgs = col[3]?.trim() ?? "";
  const rest = (col[5] ?? "").trim();
  // Keywords inside a default value or a quoted name are not constraints.
  const restUpper = rest
    .replace(/'[^']*'/g, "''")
    .replace(/"[^"]*"/g, '""')
    .toUpperCase();
  const field: Field = { name, type: normalizeType(typeWord) };
  if (/^ENUM$/i.test(typeWord)) {
    field.type = "enum";
    field.enumValues = enumLiterals(typeArgs);
  } else if (pgEnums.has(typeWord.toLowerCase())) {
    field.type = "enum";
    field.enumValues = pgEnums.get(typeWord.toLowerCase());
  }
  const lenMatch = typeArgs.match(/\(\s*(\d+)(?:\s*,\s*(\d+))?/);
  if (lenMatch) {
    if (field.type === "string") field.maxLength = Number(lenMatch[1]);
    if (field.type === "decimal" && lenMatch[2])
      field.scale = Number(lenMatch[2]);
  }
  if (/^bit varying$/i.test(typeWord)) {
    field.pattern = `^[01]{1,${field.maxLength ?? 8}}$`;
  }
  if (col[4]) {
    field.items = field.type;
    field.type = "array";
    delete field.maxLength;
    delete field.pattern;
    delete field.enumValues;
  }
  if (/\bNOT\s+NULL\b/.test(restUpper)) field.nullable = false;
  else if (!/\bPRIMARY\s+KEY\b/.test(restUpper)) field.nullable = true;
  if (/\bPRIMARY\s+KEY\b/.test(restUpper)) {
    field.primaryKey = true;
    field.unique = true;
    field.nullable = false;
  }
  if (/\bUNIQUE\b/.test(restUpper)) field.unique = true;
  if (
    /\b(AUTO_INCREMENT|AUTOINCREMENT|GENERATED\s+(ALWAYS|BY\s+DEFAULT)\s+AS\s+IDENTITY|IDENTITY)\b/.test(
      restUpper,
    ) ||
    /^(SERIAL|BIGSERIAL|SMALLSERIAL)$/i.test(typeWord)
  ) {
    field.generated = true;
  }
  // MySQL-style inline column comment: a description of the column.
  const comment = rest.match(/\bCOMMENT\s+'((?:[^']|'')*)'/i);
  if (comment) field.description = comment[1].replace(/''/g, "'");
  const def = rest.match(/\bDEFAULT\s+('(?:[^']|'')*'|[\w."()]+)/i);
  if (def) {
    const raw = def[1];
    // "now"(), ("now"()) and extensions.uuid_generate_v4() are the same calls.
    const call = raw.replace(/"/g, "").replace(/^\(+|^\w+\.(?=\w+\()/g, "");
    if (
      /^(now\(\)|current_timestamp|gen_random_uuid\(\)|uuid_generate_v4\(\)|nextval)/i.test(
        call,
      )
    ) {
      field.generated = true;
      if (/uuid/i.test(call)) field.type = "uuid";
    } else {
      field.defaultValue = raw.replace(/^'|'$/g, "");
    }
  }
  const chk = rest.match(CHECK_IN_RE);
  if (chk) {
    field.enumValues = enumLiterals(chk[2].slice(1, -1));
    field.type = "enum";
  }
  const refs = rest.match(INLINE_REFERENCE_RE);
  return {
    field,
    reference: refs
      ? { table: lastName(refs[1]), columns: columnList(refs[2] ?? "") }
      : undefined,
  };
}

export function parseSql(text: string, path = "schema.sql"): ParseResult {
  const sql = stripComments(text);
  const warnings: string[] = [];
  const entities: Entity[] = [];
  const pendingFks: PendingFk[] = [];
  const pgEnums = new Map<string, string[]>();

  /**
   * Applies a table constraint, from CREATE TABLE or ALTER TABLE ... ADD.
   * False when the text is not one.
   */
  const applyConstraint = (entity: Entity, source: string): boolean => {
    const body = source.replace(CONSTRAINT_PREFIX_RE, "");
    const { fields, uniqueTogether: groups = [] } = entity;
    const isPrimary = /^PRIMARY\s+KEY\b/i.test(body);
    if (isPrimary || /^UNIQUE\b/i.test(body)) {
      const names = columnList(body);
      const columns = names.map((n) => findColumn(fields, n));
      const known = columns.filter((f): f is Field => Boolean(f));
      if (known.length < names.length) {
        warnings.push(
          `${path}: ${entity.name}: key on unknown column (${names.join(", ")})`,
        );
        return true;
      }
      if (isPrimary) for (const f of known) f.nullable = false;
      if (known.length === 1) {
        known[0].unique = true;
        if (isPrimary) known[0].primaryKey = true;
      } else if (known.length > 1) {
        groups.push(known.map((f) => f.name));
        Object.assign(entity, { uniqueTogether: groups });
      }
      return true;
    }
    const fk = body.match(FOREIGN_KEY_RE);
    if (fk) {
      pendingFks.push({
        table: entity.name,
        columns: columnList(fk[1]),
        refTable: lastName(fk[2]),
        refColumns: columnList(fk[3] ?? ""),
      });
      return true;
    }
    if (/^CHECK\s*\(/i.test(body)) {
      const chk = body.match(CHECK_IN_RE);
      const field = chk && findColumn(fields, unquote(chk[1]));
      if (field) {
        field.enumValues = enumLiterals(chk[2].slice(1, -1));
        field.type = "enum";
      }
      return true;
    }
    // Named constraints with nothing to learn from (EXCLUDE, NOT NULL).
    return body !== source || /^EXCLUDE\s*(?:\(|USING\b)/i.test(body);
  };

  for (const m of sql.matchAll(
    new RegExp(
      String.raw`CREATE\s+TYPE\s+(${QNAME})\s+AS\s+ENUM\s*(${ARGS})`,
      "giu",
    ),
  )) {
    pgEnums.set(lastName(m[1]).toLowerCase(), enumLiterals(m[2].slice(1, -1)));
  }

  const createRe = new RegExp(
    String.raw`CREATE\s+(?:(?:TEMP(?:ORARY)?|UNLOGGED)\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(${QNAME})\s*\(`,
    "giu",
  );
  let match: RegExpExecArray | null;
  while ((match = createRe.exec(sql))) {
    const tableName = lastName(match[1]);
    let depth = 1;
    let i = createRe.lastIndex;
    while (i < sql.length && depth > 0) {
      if (sql[i] === "(") depth += 1;
      else if (sql[i] === ")") depth -= 1;
      i += 1;
    }
    const body = sql.slice(createRe.lastIndex, i - 1);
    createRe.lastIndex = i;
    const entity: Entity = {
      id: slugId(tableName),
      name: tableName,
      table: tableName,
      fields: [],
      evidence: [`${path}: CREATE TABLE ${tableName}`],
      source: "sql",
    };
    for (const part of splitTopLevel(body)) {
      if (applyConstraint(entity, part) || INDEX_RE.test(part)) continue;
      const column = parseColumn(part, pgEnums);
      if (!column) {
        warnings.push(
          `${path}: ${tableName}: could not read "${part.slice(0, 40)}"`,
        );
        continue;
      }
      entity.fields.push(column.field);
      if (column.reference) {
        pendingFks.push({
          table: tableName,
          columns: [column.field.name],
          refTable: column.reference.table,
          refColumns: column.reference.columns,
        });
      }
    }
    entities.push(entity);
  }

  // ALTER TABLE: where pg_dump and phpMyAdmin put the keys and identities.
  for (const m of sql.matchAll(
    new RegExp(
      String.raw`ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(${QNAME})\s`,
      "giu",
    ),
  )) {
    const entity = entities.find((e) => e.id === slugId(lastName(m[1])));
    if (!entity) continue;
    // SQL Server scripts end a statement with GO instead of a semicolon.
    const [actions] = sql
      .slice(m.index + m[0].length)
      .split(/;|\n\s*(?:GO\b|(?:ALTER|CREATE)\s+TABLE\b)/i, 1);
    for (const action of splitTopLevel(actions)) {
      const add = action.match(/^(?:WITH\s+(?:NO)?CHECK\s+)?ADD\s+(.*)$/is);
      if (add) applyConstraint(entity, add[1]);
      const identity = action.match(
        new RegExp(
          String.raw`^ALTER\s+(?:COLUMN\s+)?(${IDENT})\s+(?:ADD\s+GENERATED\b|SET\s+DEFAULT\s+"?nextval\b)`,
          "iu",
        ),
      );
      const field = identity && findColumn(entity.fields, unquote(identity[1]));
      if (field) field.generated = true;
    }
  }

  // COMMENT ON COLUMN t.c IS '...' (PostgreSQL, Oracle).
  for (const m of sql.matchAll(
    new RegExp(
      String.raw`COMMENT\s+ON\s+COLUMN\s+(${QNAME})\s+IS\s+'((?:[^']|'')*)'`,
      "giu",
    ),
  )) {
    const parts = nameParts(m[1]);
    const column = parts.pop() ?? "";
    const table = parts.pop() ?? "";
    const entity = entities.find((e) => e.id === slugId(table));
    const field = entity?.fields.find((f) => f.name === column);
    if (field) field.description = m[2].replace(/''/g, "'");
  }

  const byId = new Map(entities.map((e) => [e.id, e]));
  for (const fk of pendingFks) {
    const entity = byId.get(slugId(fk.table));
    const target = byId.get(slugId(fk.refTable));
    if (!entity) continue;
    fk.columns.forEach((column, i) => {
      const field = findColumn(entity.fields, column);
      if (!field) {
        warnings.push(
          `${path}: ${fk.table}.${column}: foreign key on unknown column`,
        );
        return;
      }
      const named = fk.refColumns[i];
      const refField =
        (named && target && findColumn(target.fields, named)?.name) ??
        named ??
        target?.fields.find((f) => f.primaryKey)?.name ??
        "id";
      field.references = { entity: slugId(fk.refTable), field: refField };
      if (!target)
        warnings.push(
          `${path}: ${fk.table}.${column} references ${fk.refTable}, not in this file`,
        );
    });
  }
  if (entities.length === 0)
    warnings.push(`${path}: no CREATE TABLE statements found`);
  return { entities, warnings, format: "sql" };
}
