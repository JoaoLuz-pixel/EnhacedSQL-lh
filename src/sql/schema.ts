import type { Database, SqlJsStatic } from "sql.js";
import type { SchemaColumn, SchemaForeignKey, SchemaIndex, SchemaResponse, SchemaTable } from "../shared.ts";

/**
 * Build the teacher's database on a fresh in-memory SQLite and read its real
 * schema back with PRAGMAs. SQLite parsed the DDL itself, so every dialect
 * detail it accepts (inline or table-level keys, composite keys, defaults,
 * WITHOUT ROWID, views) comes out exactly as the learner's queries will see it.
 */
export function describeSchema(SQL: SqlJsStatic, setup: string): SchemaResponse {
  const db = new SQL.Database();
  try {
    let error: string | undefined;
    try { db.exec(setup); }
    catch (e) { error = (e instanceof Error ? e.message : String(e)) || "Unknown SQLite error"; }
    const objects = rows(db, "SELECT name, type, sql FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY rowid");
    const tables = objects.map(([name, type, sql]) => describeTable(db, String(name), type === "view" ? "view" : "table", typeof sql === "string" ? sql : ""));
    // A FOREIGN KEY written without columns references the parent's primary key.
    const byName = new Map(tables.map(t => [t.name.toLowerCase(), t]));
    for (const table of tables) for (const fk of table.foreignKeys) {
      if (fk.to.every(c => c)) continue;
      const parent = byName.get(fk.table.toLowerCase());
      const pk = parent ? parent.columns.filter(c => c.pk).sort((a, b) => a.pk - b.pk).map(c => c.name) : [];
      fk.to = fk.to.map((c, i) => c || pk[i] || (pk.length === 0 && parent ? "rowid" : ""));
    }
    return error === undefined ? { tables } : { tables, error };
  } finally {
    db.close();
  }
}

function describeTable(db: Database, name: string, kind: "table" | "view", sql: string): SchemaTable {
  const info = rows(db, "SELECT name, type, \"notnull\", dflt_value, pk, hidden FROM pragma_table_xinfo(?)", [name])
    .filter(([, , , , , hidden]) => hidden !== 1); // 1 = hidden column of a virtual table
  const indexes: SchemaIndex[] = kind === "view" ? [] : rows(db, "SELECT name, \"unique\", origin, partial FROM pragma_index_list(?) ORDER BY seq DESC", [name])
    .map(([index, unique, origin, partial]) => ({
      name: String(index),
      columns: rows(db, "SELECT name FROM pragma_index_info(?) ORDER BY seqno", [String(index)]).map(([c]) => c === null ? "(expression)" : String(c)),
      unique: unique === 1,
      origin: origin === "u" || origin === "pk" ? origin : "c",
      partial: partial === 1,
    }));
  const withoutRowid = /\)\s*(?:STRICT\s*,\s*)?WITHOUT\s+ROWID\b/i.test(sql);
  const uniqueColumns = new Set(indexes.filter(i => i.unique && !i.partial && i.columns.length === 1).map(i => i.columns[0]!.toLowerCase()));
  const pkCount = info.filter(([, , , , pk]) => Number(pk) > 0).length;
  const columns: SchemaColumn[] = info.map(([column, type, notNull, dflt, pk, hidden]) => ({
    name: String(column),
    type: String(type ?? ""),
    // WITHOUT ROWID tables enforce NOT NULL on every primary-key column.
    notNull: notNull === 1 || Number(pk) > 0 && withoutRowid,
    pk: Number(pk) || 0,
    default: dflt === null ? null : String(dflt),
    unique: uniqueColumns.has(String(column).toLowerCase()) || pkCount === 1 && Number(pk) === 1,
    generated: hidden === 2 || hidden === 3,
  }));
  // An INTEGER PRIMARY KEY is the rowid: never null, even though SQLite reports notnull 0.
  if (pkCount === 1) for (const c of columns) if (c.pk && /^integer$/i.test(c.type.trim())) c.notNull = true;

  const keys = new Map<number, SchemaForeignKey>();
  if (kind === "table") {
    for (const [id, , table, from, to, onUpdate, onDelete] of rows(db, "SELECT id, seq, \"table\", \"from\", \"to\", on_update, on_delete FROM pragma_foreign_key_list(?) ORDER BY id, seq", [name])) {
      let fk = keys.get(Number(id));
      if (!fk) keys.set(Number(id), fk = { table: String(table), from: [], to: [], onUpdate: String(onUpdate ?? "NO ACTION"), onDelete: String(onDelete ?? "NO ACTION") });
      fk.from.push(String(from));
      fk.to.push(to === null ? "" : String(to));
    }
  }
  let count: number | null = null;
  if (kind === "table") {
    const value = rows(db, `SELECT COUNT(*) FROM ${quote(name)}`)[0]?.[0];
    count = typeof value === "number" ? value : null;
  }
  return { name, kind, columns, foreignKeys: [...keys.values()], indexes, rows: count, withoutRowid };
}

const quote = (identifier: string) => `"${identifier.replace(/"/g, '""')}"`;

function rows(db: Database, sql: string, params: (string | number)[] = []): unknown[][] {
  const statement = db.prepare(sql);
  try {
    statement.bind(params);
    const out: unknown[][] = [];
    while (statement.step()) out.push(statement.get());
    return out;
  } catch {
    return [];
  } finally {
    statement.free();
  }
}
