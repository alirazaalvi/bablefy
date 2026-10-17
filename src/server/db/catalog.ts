import type { Rows, Statement } from "./types";

export interface ColumnMeta {
  type: string;
}
export interface TableMeta {
  columns: Map<string, ColumnMeta>;
}
export interface FkMeta {
  table: string;
  column: string;
  refTable: string;
  refColumn: string;
}
export interface FnArg {
  name: string;
  type: string;
}
export interface FnMeta {
  name: string;
  args: FnArg[];
  required: number;
  returnsSet: boolean;
  composite: boolean;
  returnsVoid: boolean;
}
export interface Catalog {
  tables: Map<string, TableMeta>;
  fks: FkMeta[];
  functions: Map<string, FnMeta[]>;
}

/** Reads table, foreign-key and function metadata for the public schema (identifiers are validated against it). */
export const CATALOG_STATEMENTS: Statement[] = [
  {
    sql: `select c.relname as tbl, a.attname as col, format_type(a.atttypid, a.atttypmod) as type
       from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'v', 'p') and a.attnum > 0 and not a.attisdropped`,
  },
  {
    sql: `select cl.relname as tbl, att.attname as col, rcl.relname as ref_tbl, ratt.attname as ref_col
       from pg_constraint con
       join pg_class cl on cl.oid = con.conrelid join pg_namespace n on n.oid = cl.relnamespace
       join pg_class rcl on rcl.oid = con.confrelid join pg_namespace rn on rn.oid = rcl.relnamespace
       join pg_attribute att on att.attrelid = con.conrelid and att.attnum = con.conkey[1]
       join pg_attribute ratt on ratt.attrelid = con.confrelid and ratt.attnum = con.confkey[1]
      where con.contype = 'f' and n.nspname = 'public' and rn.nspname = 'public' and array_length(con.conkey, 1) = 1`,
  },
  {
    sql: `select p.proname as name, p.pronargs, p.pronargdefaults as ndefaults, p.proretset as retset,
            (select typtype = 'c' from pg_type where oid = p.prorettype) as composite,
            p.prorettype = 'void'::regtype as is_void,
            p.proargnames::text[] as names, p.proargmodes::text[] as modes,
            p.proallargtypes::regtype[]::text[] as all_types, p.proargtypes::regtype[]::text[] as in_types
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prokind = 'f'`,
  },
];

export function parseCatalog([cols, fkRows, fnRows]: [Rows, Rows, Rows]): Catalog {
  const tables = new Map<string, TableMeta>();
  for (const r of cols) {
    const t = tables.get(r["tbl"] as string) ?? { columns: new Map() };
    t.columns.set(r["col"] as string, { type: r["type"] as string });
    tables.set(r["tbl"] as string, t);
  }
  const fks = fkRows.map((r) => ({
    table: r["tbl"] as string,
    column: r["col"] as string,
    refTable: r["ref_tbl"] as string,
    refColumn: r["ref_col"] as string,
  }));
  const functions = new Map<string, FnMeta[]>();
  for (const r of fnRows) {
    const names = (r["names"] as string[] | null) ?? [];
    const modes = r["modes"] as string[] | null;
    const args: FnArg[] = [];
    if (!modes) {
      (r["in_types"] as string[]).forEach((type, i) =>
        args.push({ name: names[i] ?? `$${i + 1}`, type }),
      );
    } else {
      (r["all_types"] as string[]).forEach((type, i) => {
        if (["i", "b", "v"].includes(modes[i]!)) args.push({ name: names[i] ?? `$${i + 1}`, type });
      });
    }
    const meta: FnMeta = {
      name: r["name"] as string,
      args,
      required: args.length - Number(r["ndefaults"]),
      returnsSet: !!r["retset"],
      composite: !!r["composite"],
      returnsVoid: !!r["is_void"],
    };
    functions.set(meta.name, [...(functions.get(meta.name) ?? []), meta]);
  }
  return { tables, fks, functions };
}
