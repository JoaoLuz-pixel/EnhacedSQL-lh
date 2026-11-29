import type { Database, SqlJsStatic } from "sql.js";
import { LIMITS, type Cell, type RunRequest, type RunResponse, type StatementResult } from "../shared.ts";

/**
 * Run one request on a fresh in-memory SQLite database. Pure computation:
 * the database never touches the disk, and nothing outlives the call.
 */
export function runOnFreshDatabase(SQL: SqlJsStatic, request: RunRequest): RunResponse {
  const started = performance.now();
  const db = new SQL.Database();
  try {
    if (request.setup && /\S/.test(request.setup)) {
      try { db.exec(request.setup); }
      catch (error) {
        return { setupError: message(error), results: request.statements.map(() => ({ kind: "skipped" })), ms: elapsed(started) };
      }
    }
    const results: StatementResult[] = [];
    let failed = false;
    for (const sql of request.statements) {
      if (failed) { results.push({ kind: "skipped" }); continue; }
      const result = runStatement(db, sql);
      if (result.kind === "error") failed = true;
      results.push(result);
    }
    return { results, ms: elapsed(started) };
  } finally {
    db.close();
  }
}

function runStatement(db: Database, sql: string): StatementResult {
  const started = performance.now();
  let statement: ReturnType<Database["prepare"]> | undefined;
  try {
    const before = totalChanges(db);
    statement = db.prepare(sql);
    const columns = statement.getColumnNames();
    const rows: Cell[][] = [];
    let rowCount = 0;
    while (statement.step()) {
      rowCount++;
      if (rows.length < LIMITS.rows) rows.push(statement.get().map(toCell));
    }
    if (columns.length === 0) return { kind: "changes", changes: totalChanges(db) - before, ms: elapsed(started) };
    return { kind: "rows", columns, rows, rowCount, truncated: rowCount > rows.length, ms: elapsed(started) };
  } catch (error) {
    return { kind: "error", error: message(error), ms: elapsed(started) };
  } finally {
    try { statement?.free(); } catch { /* already released */ }
  }
}

/** sqlite3_total_changes: unlike changes(), it doesn't report a stale count after DDL. */
function totalChanges(db: Database): number {
  const value = db.exec("SELECT total_changes()")[0]?.values[0]?.[0];
  return typeof value === "number" ? value : 0;
}

function toCell(value: unknown): Cell {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return value;
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "string") return value.length > LIMITS.cell ? `${value.slice(0, LIMITS.cell)}…` : value;
  if (value instanceof Uint8Array) {
    const shown = value.subarray(0, 32);
    const hex = Array.from(shown, b => b.toString(16).padStart(2, "0")).join("").toUpperCase();
    return { blob: `x'${hex}${value.length > shown.length ? "…" : ""}'`, size: value.length };
  }
  return String(value);
}

const elapsed = (from: number) => Math.round((performance.now() - from) * 10) / 10;
const message = (error: unknown) => (error instanceof Error ? error.message : String(error)) || "Unknown SQLite error";
