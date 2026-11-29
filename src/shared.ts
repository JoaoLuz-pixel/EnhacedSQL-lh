/** Shared by the frontend, the backend and the SQL worker. */
export const PLUGIN_ID = "enhanced-sql";
export const OP_RUN = "run-sql";

/** The fence language teachers use for a question's database setup. */
export const SETUP_FENCE = "sql-setup";

/** Coding-question languages this plugin treats as SQL. */
export const SQL_LANGUAGES = /^(?:sql|sqlite|sqlite3|postgres|postgresql|psql|pgsql|mysql|mariadb|mssql|tsql|t-sql|plsql|pl\/sql|plpgsql|ansi sql|standard sql)$/i;

export const LIMITS = {
  /** Rows returned per result set; the full count is still reported. */
  rows: 1000,
  /** Characters kept per text cell. */
  cell: 10_000,
  /** Characters accepted for setup plus statements. */
  input: 2_000_000,
  /** Statements per run. */
  statements: 200,
  /** Wall-clock limit for one run, setup included. */
  timeoutMs: 10_000,
} as const;

export interface RunRequest {
  /** The teacher's setup SQL, run first on a fresh database; null for none. */
  setup: string | null;
  /** Statements in order; they share the database, so later ones see earlier changes. */
  statements: string[];
}

/** A blob cell, shown as a hex preview. */
export interface BlobCell { blob: string; size: number }
export type Cell = string | number | null | BlobCell;

export type StatementResult =
  | { kind: "rows"; columns: string[]; rows: Cell[][]; rowCount: number; truncated: boolean; ms: number }
  | { kind: "changes"; changes: number; ms: number }
  | { kind: "error"; error: string; ms: number }
  | { kind: "skipped" };

export interface RunResponse {
  /** Set when the setup itself failed; then no statement ran. */
  setupError?: string;
  /** Set when the whole run failed (time limit, engine failure). */
  error?: string;
  results: StatementResult[];
  ms: number;
}

export function isBlobCell(cell: Cell): cell is BlobCell {
  return typeof cell === "object" && cell !== null && "blob" in cell;
}
