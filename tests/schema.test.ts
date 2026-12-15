/** Runs the BUILT worker (dist/sql-worker.cjs + dist/sql-wasm.wasm): `npm run build` first. */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { autoLayout } from "../src/schema/diagram.ts";
import { createRunner, readSchemaRequest } from "../src/sql/runner.ts";

const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
if (!fs.existsSync(path.join(dist, "sql-worker.cjs"))) throw new Error("Run npm run build before the tests.");
const runner = createRunner({ directory: dist, timeoutMs: 3000 });
after(() => runner.close());

const setup = `
CREATE TABLE departments (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, budget REAL DEFAULT 0);
CREATE TABLE employees (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  dept_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
  manager_id INTEGER REFERENCES employees,
  email TEXT,
  UNIQUE (name, email)
);
CREATE INDEX idx_employees_dept ON employees(dept_id);
CREATE TABLE projects (code TEXT, year INTEGER, title TEXT, PRIMARY KEY (code, year)) WITHOUT ROWID;
CREATE TABLE assignments (
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  code TEXT, year INTEGER,
  FOREIGN KEY (code, year) REFERENCES projects(code, year) ON DELETE CASCADE
);
CREATE TABLE badges (employee_id INTEGER PRIMARY KEY REFERENCES employees(id), level TEXT);
CREATE VIEW payroll AS SELECT d.name AS department, SUM(1) AS headcount FROM employees e JOIN departments d ON d.id = e.dept_id GROUP BY d.name;
INSERT INTO departments (id, name) VALUES (1, 'Eng'), (2, 'Sales');
INSERT INTO employees VALUES (1, 'Ana', 1, NULL, 'a@x'), (2, 'Bruno', 2, 1, NULL), (3, 'Carla', 1, 1, NULL);
`;

test("reads tables, columns, keys, indexes, views and row counts from SQLite", async () => {
  const r = await runner.schema(setup);
  assert.equal(r.error, undefined);
  assert.deepEqual(r.tables.map(t => [t.name, t.kind, t.rows]), [
    ["departments", "table", 2], ["employees", "table", 3], ["projects", "table", 0],
    ["assignments", "table", 0], ["badges", "table", 0], ["payroll", "view", null],
  ]);
  const [departments, employees, projects, assignments, badges, payroll] = r.tables;
  assert.deepEqual(departments!.columns.map(c => [c.name, c.type, c.pk, c.notNull, c.unique, c.default]), [
    ["id", "INTEGER", 1, true, true, null], ["name", "TEXT", 0, true, true, null], ["budget", "REAL", 0, false, false, "0"],
  ]);
  // Inline, bare (to the parent's primary key) and self references.
  assert.deepEqual(employees!.foreignKeys.map(f => [f.from, f.table, f.to, f.onDelete]).sort(), [
    [["dept_id"], "departments", ["id"], "SET NULL"], [["manager_id"], "employees", ["id"], "NO ACTION"],
  ].sort());
  assert.deepEqual(employees!.indexes.map(i => [i.name, i.columns, i.unique, i.origin]).sort(), [
    ["idx_employees_dept", ["dept_id"], false, "c"], ["sqlite_autoindex_employees_1", ["name", "email"], true, "u"],
  ].sort());
  assert.equal(employees!.columns.find(c => c.name === "name")!.unique, false, "only part of a composite UNIQUE");
  // Composite primary key on a WITHOUT ROWID table: both columns are keys and not null.
  assert.equal(projects!.withoutRowid, true);
  assert.deepEqual(projects!.columns.filter(c => c.pk).map(c => [c.name, c.pk, c.notNull]), [["code", 1, true], ["year", 2, true]]);
  assert.deepEqual(assignments!.foreignKeys.find(f => f.table === "projects"), { table: "projects", from: ["code", "year"], to: ["code", "year"], onUpdate: "NO ACTION", onDelete: "CASCADE" });
  assert.equal(badges!.columns[0]!.pk, 1);
  assert.deepEqual(payroll!.columns.map(c => c.name), ["department", "headcount"]);
});

test("a failing setup reports the error and the tables made before it", async () => {
  const r = await runner.schema("CREATE TABLE a (id INTEGER PRIMARY KEY);\nCREATE TABLE b (oops;\nCREATE TABLE c (x);");
  assert.match(r.error ?? "", /syntax error/);
  assert.deepEqual(r.tables.map(t => t.name), ["a"]);
});

test("schema requests are checked", () => {
  assert.throws(() => readSchemaRequest({ setup: 1 }), /SQL text/);
  assert.equal(readSchemaRequest({ setup: "SELECT 1" }), "SELECT 1");
});

test("layout: parents left of children, unrelated tables below", async () => {
  const { tables } = await runner.schema(setup + "CREATE TABLE notes (body TEXT);");
  const sizes = new Map(tables.map(t => [t.name.toLowerCase(), { w: 200, h: 100 }]));
  const at = autoLayout(tables, sizes, 900);
  const x = (n: string) => at.get(n)!.x;
  assert.ok(x("departments") < x("employees"), "departments left of employees");
  assert.ok(x("employees") < x("assignments") && x("projects") < x("assignments"));
  assert.ok(x("employees") < x("badges"));
  const related = ["departments", "employees", "projects", "assignments", "badges"];
  const bottom = Math.max(...related.map(n => at.get(n)!.y + 100));
  assert.ok(at.get("notes")!.y >= bottom && at.get("payroll")!.y >= bottom, "unrelated tables and views flow below");
  // No two cards overlap.
  const boxes = [...at.values()];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i]!, b = boxes[j]!;
    assert.ok(Math.abs(a.x - b.x) >= 200 || Math.abs(a.y - b.y) >= 100, "cards do not overlap");
  }
});
