// Compiles the supabase-js style request (see src/lib/db/client.ts) into parameterized SQL. Every identifier is
// checked against the catalog; every value is a bound parameter cast to its column type.
import type { Catalog, FkMeta } from "./catalog";
import { DbError, type Filter, type QueryRequest, type RpcRequest } from "./types";

export interface Compiled {
  sql: string;
  params: unknown[];
}

interface ColItem {
  kind: "col";
  name: string;
}
interface EmbedItem {
  kind: "embed";
  rel: string;
  alias: string;
  inner: boolean;
  items: SelectItem[];
}
type SelectItem = ColItem | EmbedItem;

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const bad = (msg: string, code = "PGRST100") => new DbError(code, msg);
const q = (name: string) => `"${name}"`;

function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

export function parseSelect(spec: string): SelectItem[] {
  return splitTop(spec).map((part): SelectItem => {
    const open = part.indexOf("(");
    if (open < 0) {
      if (part !== "*" && !IDENT.test(part)) throw bad(`Unsupported select item "${part}"`);
      return { kind: "col", name: part };
    }
    if (!part.endsWith(")")) throw bad(`Malformed select item "${part}"`);
    let head = part.slice(0, open).trim();
    let alias = "";
    const colon = head.indexOf(":");
    if (colon >= 0) {
      alias = head.slice(0, colon).trim();
      head = head.slice(colon + 1).trim();
      // The alias is written into the SQL as a quoted name, so it must be a plain identifier like every other name.
      if (!IDENT.test(alias)) throw bad(`Unsupported alias "${alias}"`);
    }
    const [rel = "", ...hints] = head.split("!");
    if (!IDENT.test(rel)) throw bad(`Unsupported relationship "${rel}"`);
    return {
      kind: "embed",
      rel,
      alias: alias || rel,
      inner: hints.includes("inner"),
      items: parseSelect(part.slice(open + 1, -1)),
    };
  });
}

class Builder {
  params: unknown[] = [];
  constructor(readonly cat: Catalog) {}
  add(v: unknown, cast?: string): string {
    this.params.push(v);
    return cast ? `$${this.params.length}::${cast}` : `$${this.params.length}`;
  }
  table(name: string) {
    const t = this.cat.tables.get(name);
    if (!t) throw bad(`Unknown table "${name}"`, "42P01");
    return t;
  }
  column(table: string, col: string): string {
    const type = this.table(table).columns.get(col)?.type;
    if (!type) throw bad(`Unknown column "${table}.${col}"`, "42703");
    return type;
  }
  /** Relationship from `parent` to `rel`: many-to-one (`one`) through a parent column or one-to-many through the child. */
  relation(parent: string, rel: string): { one: boolean; fk: FkMeta } {
    const toOne = this.cat.fks.find((f) => f.table === parent && f.refTable === rel);
    if (toOne) return { one: true, fk: toOne };
    const toMany = this.cat.fks.find((f) => f.table === rel && f.refTable === parent);
    if (toMany) return { one: false, fk: toMany };
    throw bad(`No relationship between "${parent}" and "${rel}"`, "PGRST200");
  }
  /** Bound value cast to the column type (json columns are always sent as JSON text). */
  value(type: string, v: unknown): string {
    if (v === null || v === undefined) return this.add(null, type);
    if (/^jsonb?$/.test(type)) return this.add(JSON.stringify(v), type);
    return this.add(v, type);
  }
}

function columnList(
  b: Builder,
  table: string,
  alias: string,
  items: SelectItem[],
  depth: number,
): string[] {
  const parts: string[] = [];
  for (const it of items) {
    if (it.kind === "col") {
      if (it.name === "*") parts.push(`${alias}.*`);
      else {
        b.column(table, it.name);
        parts.push(`${alias}.${q(it.name)}`);
      }
    } else {
      const { one, fk } = b.relation(table, it.rel);
      b.table(it.rel);
      const e = `e${depth}`;
      const inner = columnList(b, it.rel, e, it.items, depth + 1).join(", ");
      const link = one
        ? `${e}.${q(fk.refColumn)} = ${alias}.${q(fk.column)}`
        : `${e}.${q(fk.column)} = ${alias}.${q(fk.refColumn)}`;
      const sub = `select ${inner} from public.${q(it.rel)} ${e} where ${link}`;
      parts.push(
        one
          ? `(select to_jsonb(s${depth}) from (${sub}) s${depth}) as ${q(it.alias)}`
          : `coalesce((select jsonb_agg(to_jsonb(s${depth})) from (${sub}) s${depth}), '[]'::jsonb) as ${q(it.alias)}`,
      );
    }
  }
  return parts;
}

function condition(b: Builder, expr: string, type: string | null, f: Filter): string {
  const cast = (v: unknown) => (type ? b.value(type, v) : b.add(v));
  let sql: string;
  switch (f.op) {
    case "eq":
    case "neq":
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      const sym = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=" }[f.op];
      if (f.val === null) throw bad(`Use is.null instead of ${f.op} null`);
      sql = `${expr} ${sym} ${cast(f.val)}`;
      break;
    }
    case "like":
    case "ilike":
      sql = `${expr} ${f.op} ${b.add(String(f.val))}`;
      break;
    case "is":
      if (f.val === null) sql = `${expr} is null`;
      else if (f.val === true || f.val === false) sql = `${expr} is ${f.val}`;
      else throw bad("is expects null, true or false");
      break;
    case "in": {
      if (!Array.isArray(f.val)) throw bad("in expects an array");
      sql = type ? `${expr} = any(${b.add(f.val, `${type}[]`)})` : `${expr} = any(${b.add(f.val)})`;
      break;
    }
    case "contains":
      sql = `${expr} @> ${cast(f.val)}`;
      break;
    default:
      throw bad(`Unsupported filter operator "${f.op}"`);
  }
  return f.not ? `not (${sql})` : sql;
}

function whereClause(
  b: Builder,
  table: string,
  alias: string,
  items: SelectItem[],
  filters: Filter[],
): string[] {
  const out: string[] = [];
  for (const f of filters) {
    const dot = f.col.indexOf(".");
    if (dot < 0) {
      out.push(condition(b, `${alias}.${q(f.col)}`, b.column(table, f.col), f));
      continue;
    }
    // Filter on a column of an embedded many-to-one relation (PostgREST `rel.col`).
    const relName = f.col.slice(0, dot);
    const col = f.col.slice(dot + 1);
    const embed = items.find((i): i is EmbedItem => i.kind === "embed" && i.alias === relName);
    if (!embed) throw bad(`Unknown relationship "${relName}" in filter`);
    const { one, fk } = b.relation(table, embed.rel);
    if (!one) throw bad("Filters on one-to-many relationships are not supported");
    const type = b.column(embed.rel, col);
    const inner = condition(b, `x.${q(col)}`, type, f);
    out.push(
      `exists (select 1 from public.${q(embed.rel)} x where x.${q(fk.refColumn)} = ${alias}.${q(fk.column)} and ${inner})`,
    );
  }
  return out;
}

const intOrThrow = (v: unknown, what: string) => {
  if (!Number.isInteger(v) || (v as number) < 0)
    throw bad(`${what} must be a non-negative integer`);
  return v as number;
};

export function compileQuery(req: QueryRequest, cat: Catalog): Compiled {
  const b = new Builder(cat);
  b.table(req.table);
  const tbl = `public.${q(req.table)}`;
  const filters = req.filters ?? [];

  if (req.op === "select") {
    const items = parseSelect(req.select ?? "*");
    const list = columnList(b, req.table, "t", items, 0).join(", ");
    const where = whereClause(b, req.table, "t", items, filters);
    for (const it of items)
      if (it.kind === "embed" && it.inner) {
        const { one, fk } = b.relation(req.table, it.rel);
        where.push(
          one
            ? `exists (select 1 from public.${q(it.rel)} x where x.${q(fk.refColumn)} = t.${q(fk.column)})`
            : `exists (select 1 from public.${q(it.rel)} x where x.${q(fk.column)} = t.${q(fk.refColumn)})`,
        );
      }
    const order = (req.order ?? []).map((o) => {
      b.column(req.table, o.col);
      return `t.${q(o.col)} ${o.ascending ? "asc" : "desc"}${o.nullsFirst === undefined ? "" : o.nullsFirst ? " nulls first" : " nulls last"}`;
    });
    const limit = req.limit === undefined ? "" : ` limit ${intOrThrow(req.limit, "limit")}`;
    const offset = req.offset ? ` offset ${intOrThrow(req.offset, "offset")}` : "";
    const inner = `select ${list} from ${tbl} t${where.length ? ` where ${where.join(" and ")}` : ""}${order.length ? ` order by ${order.join(", ")}` : ""}${limit}${offset}`;
    return {
      sql: `select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) as data from (${inner}) r`,
      params: b.params,
    };
  }

  // A write the caller did not ask rows back from returns nothing. Asking for every column would also need read access
  // to columns the caller may not see (a provider key's ciphertext), and would refuse the whole write.
  const returningCols = (() => {
    if (!req.returning) return ["1"];
    const items = parseSelect(req.select ?? "*");
    if (items.some((i) => i.kind === "embed"))
      throw bad("Embedded resources are not supported when writing");
    return items.map((i) => {
      const n = (i as ColItem).name;
      if (n === "*") return "*";
      b.column(req.table, n);
      return q(n);
    });
  })();
  const finish = (stmt: string): Compiled => ({
    sql: `with w as (${stmt} returning ${returningCols.join(", ")}) select ${
      req.returning ? "coalesce(jsonb_agg(to_jsonb(w)), '[]'::jsonb)" : "'[]'::jsonb"
    } as data from w`,
    params: b.params,
  });

  if (req.op === "insert" || req.op === "upsert") {
    const rows = Array.isArray(req.payload) ? req.payload : req.payload ? [req.payload] : [];
    if (rows.length === 0) throw bad("Nothing to insert");
    const colNames = [...new Set(rows.flatMap((r) => Object.keys(r)))];
    if (colNames.length === 0) throw bad("Nothing to insert");
    const types = colNames.map((c) => b.column(req.table, c));
    const values = rows.map(
      (r) =>
        `(${colNames.map((c, i) => (r[c] === undefined ? "default" : b.value(types[i]!, r[c]))).join(", ")})`,
    );
    let stmt = `insert into ${tbl} (${colNames.map(q).join(", ")}) values ${values.join(", ")}`;
    if (req.op === "upsert") {
      const target = (req.onConflict ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (target.length === 0) throw bad("upsert requires onConflict");
      target.forEach((c) => b.column(req.table, c));
      const updates = colNames.filter((c) => !target.includes(c));
      stmt += ` on conflict (${target.map(q).join(", ")}) ${
        req.ignoreDuplicates || updates.length === 0
          ? "do nothing"
          : `do update set ${updates.map((c) => `${q(c)} = excluded.${q(c)}`).join(", ")}`
      }`;
    }
    return finish(stmt);
  }

  // update / delete: a filter is mandatory so a missing .eq() can never touch every row.
  if (filters.length === 0) throw bad(`${req.op} requires at least one filter`, "21000");
  if (req.op === "update") {
    const entries = Object.entries((req.payload as Record<string, unknown>) ?? {});
    if (entries.length === 0) throw bad("Nothing to update");
    const sets = entries.map(([c, v]) => `${q(c)} = ${b.value(b.column(req.table, c), v)}`);
    const where = whereClause(b, req.table, "t", [], filters);
    return finish(`update ${tbl} t set ${sets.join(", ")} where ${where.join(" and ")}`);
  }
  const where = whereClause(b, req.table, "t", [], filters);
  return finish(`delete from ${tbl} t where ${where.join(" and ")}`);
}

export function compileRpc(req: RpcRequest, cat: Catalog): Compiled {
  const overloads = cat.functions.get(req.name);
  if (!overloads) throw bad(`Function "${req.name}" not found`, "PGRST202");
  const given = Object.keys(req.args ?? {});
  const fn = overloads.find(
    (f) =>
      given.every((k) => f.args.some((a) => a.name === k)) &&
      f.args.slice(0, f.required).every((a) => given.includes(a.name)),
  );
  if (!fn) throw bad(`No matching overload of "${req.name}" for the given arguments`, "PGRST202");
  const b = new Builder(cat);
  const argSql = given
    .map((k) => {
      const a = fn.args.find((x) => x.name === k)!;
      if (!IDENT.test(k)) throw bad(`Invalid argument name "${k}"`);
      return `${q(k)} => ${b.value(a.type, (req.args ?? {})[k])}`;
    })
    .join(", ");
  const call = `public.${q(fn.name)}(${argSql})`;
  if (fn.returnsVoid)
    return { sql: `select null::jsonb as data from (select ${call}) v`, params: b.params };
  if (fn.returnsSet || fn.composite) {
    return fn.returnsSet
      ? {
          sql: `select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) as data from ${call} r`,
          params: b.params,
        }
      : { sql: `select to_jsonb(r) as data from ${call} r`, params: b.params };
  }
  return { sql: `select to_jsonb(${call}) as data`, params: b.params };
}
