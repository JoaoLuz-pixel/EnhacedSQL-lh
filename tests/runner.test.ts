/** Runs the BUILT worker (dist/sql-worker.cjs + dist/sql-wasm.wasm): `npm run build` first. */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { RunResponse } from "../src/shared.ts";
import { createRunner, readRunRequest } from "../src/sql/runner.ts";

const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
if (!fs.existsSync(path.join(dist, "sql-worker.cjs"))) throw new Error("Run npm run build before the tests.");
const runner = createRunner({ directory: dist, timeoutMs: 3000 });
after(() => runner.close());

const setup = `CREATE TABLE employees (id INTEGER PRIMARY KEY, name TEXT NOT NULL, salary REAL, photo BLOB);
INSERT INTO employees VALUES (1, 'Ana', 3200, NULL), (2, 'Bruno', 2800, x'CAFE'), (3, 'Carla', NULL, NULL);`;

test("runs statements on the teacher's setup and returns result tables", async () => {
  const r = await runner.run({ setup, statements: ["SELECT name, salary FROM employees WHERE salary > 3000", "SELECT photo FROM employees WHERE id = 2"] });
  assert.equal(r.setupError, undefined);
  assert.deepEqual(r.results[0], { ...r.results[0], kind: "rows", columns: ["name", "salary"], rows: [["Ana", 3200]], rowCount: 1, truncated: false });
  const blob = r.results[1];
  assert.equal(blob?.kind, "rows");
  assert.deepEqual(blob.kind === "rows" && blob.rows[0]![0], { blob: "x'CAFE'", size: 2 });
});

test("later statements see earlier changes; changes are counted; DDL counts zero", async () => {
  const r = await runner.run({ setup, statements: ["UPDATE employees SET salary = 1000 WHERE salary IS NULL OR salary < 3000", "CREATE TABLE x (a)", "SELECT COUNT(*) AS n FROM employees WHERE salary = 1000"] });
  assert.deepEqual(r.results.map(x => x.kind), ["changes", "changes", "rows"]);
  assert.equal(r.results[0]!.kind === "changes" && r.results[0]!.changes, 2);
  assert.equal(r.results[1]!.kind === "changes" && r.results[1]!.changes, 0);
  assert.deepEqual(r.results[2]!.kind === "rows" && r.results[2]!.rows, [[2]]);
});

test("every run starts from a fresh database", async () => {
  await runner.run({ setup, statements: ["DELETE FROM employees"] });
  const r = await runner.run({ setup, statements: ["SELECT COUNT(*) FROM employees"] });
  assert.deepEqual(r.results[0]!.kind === "rows" && r.results[0]!.rows, [[3]]);
  const empty = await runner.run({ setup: null, statements: ["SELECT name FROM sqlite_master"] });
  assert.deepEqual(empty.results[0]!.kind === "rows" && empty.results[0]!.rows, []);
});

test("an error stops the run; the rest is marked skipped", async () => {
  const r = await runner.run({ setup, statements: ["SELECT 1", "SELECT nope FROM employees", "SELECT 2"] });
  assert.deepEqual(r.results.map(x => x.kind), ["rows", "error", "skipped"]);
  assert.match(r.results[1]!.kind === "error" ? r.results[1]!.error : "", /no such column: nope/);
});

test("a broken setup is reported as the setup's fault", async () => {
  const r = await runner.run({ setup: "CREATE TABLE (", statements: ["SELECT 1"] });
  assert.match(r.setupError ?? "", /syntax error/);
  assert.deepEqual(r.results.map(x => x.kind), ["skipped"]);
});

test("caps returned rows but reports the full count", async () => {
  const r = await runner.run({ setup: null, statements: ["WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2500) SELECT i FROM n"] });
  const x = r.results[0]!;
  assert.equal(x.kind, "rows");
  assert.equal(x.kind === "rows" && x.rows.length, 1000);
  assert.equal(x.kind === "rows" && x.rowCount, 2500);
  assert.equal(x.kind === "rows" && x.truncated, true);
});

test("a runaway query is stopped at the time limit and the next run still works", async () => {
  const started = Date.now();
  const r: RunResponse = await runner.run({ setup: null, statements: ["WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT COUNT(*) FROM n"] });
  assert.match(r.error ?? "", /took too long/);
  assert.ok(Date.now() - started < 6000);
  const next = await runner.run({ setup: null, statements: ["SELECT 42"] });
  assert.deepEqual(next.results[0]!.kind === "rows" && next.results[0]!.rows, [[42]]);
});

test("requests are validated before running", () => {
  assert.throws(() => readRunRequest(null), /Nothing to run/);
  assert.throws(() => readRunRequest({ statements: [] }), /no statement/);
  assert.throws(() => readRunRequest({ statements: [1] }), /SQL text/);
  assert.throws(() => readRunRequest({ setup: 3, statements: ["SELECT 1"] }), /setup/);
  assert.deepEqual(readRunRequest({ statements: ["SELECT 1"] }), { setup: null, statements: ["SELECT 1"] });
});
