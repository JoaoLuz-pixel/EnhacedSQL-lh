import assert from "node:assert/strict";
import { test } from "node:test";
import { splitStatements, statementAt } from "../src/sql/split.ts";

const texts = (sql: string) => splitStatements(sql).map(s => s.text);

test("splits on semicolons, keeping offsets that point into the source", () => {
  const sql = "SELECT 1;\n\n  SELECT 2 ;SELECT 3";
  const parts = splitStatements(sql);
  assert.deepEqual(parts.map(p => p.text), ["SELECT 1", "SELECT 2", "SELECT 3"]);
  for (const p of parts) assert.equal(sql.slice(p.from, p.from + p.text.length), p.text);
  assert.equal(sql.slice(parts[0]!.from, parts[0]!.to), "SELECT 1;");
  assert.equal(parts[2]!.to, sql.length, "an unterminated last statement ends at its last character");
});

test("ignores semicolons in strings, quoted identifiers and comments", () => {
  assert.deepEqual(texts(`SELECT 'a;b', "c;d", \`e;f\`, [g;h] FROM t; SELECT 'it''s;'`), [
    `SELECT 'a;b', "c;d", \`e;f\`, [g;h] FROM t`, `SELECT 'it''s;'`,
  ]);
  assert.deepEqual(texts("-- one; two\nSELECT 1; /* a; b */ SELECT 2;"), ["SELECT 1", "SELECT 2"]);
  assert.deepEqual(texts("SELECT 1 -- trailing; note\n, 2;"), ["SELECT 1 -- trailing; note\n, 2"]);
});

test("comment-only and empty input give no statements", () => {
  assert.deepEqual(texts(""), []);
  assert.deepEqual(texts("  ;; -- nothing\n/* here */ ;"), []);
});

test("keeps trigger bodies together, including CASE … END inside them", () => {
  const sql = `CREATE TRIGGER log_it AFTER INSERT ON t BEGIN
  INSERT INTO log VALUES (CASE WHEN new.x > 0 THEN 'pos' ELSE 'neg' END);
  UPDATE t SET y = 1;
END;
SELECT * FROM log;`;
  const parts = texts(sql);
  assert.equal(parts.length, 2);
  assert.match(parts[0]!, /^CREATE TRIGGER[\s\S]*END$/);
  assert.equal(parts[1], "SELECT * FROM log");
  assert.deepEqual(texts("BEGIN TRANSACTION; INSERT INTO t VALUES (1); COMMIT;"), ["BEGIN TRANSACTION", "INSERT INTO t VALUES (1)", "COMMIT"]);
});

test("current statement follows the caret like DataGrip", () => {
  const sql = "SELECT 1;\n\nSELECT 2;   \n\n\nSELECT 3";
  const parts = splitStatements(sql);
  const at = (caret: number) => statementAt(sql, parts, caret)?.text;
  assert.equal(at(0), "SELECT 1");
  assert.equal(at(4), "SELECT 1");
  assert.equal(at(9), "SELECT 1", "right after the semicolon");
  assert.equal(at(sql.indexOf("SELECT 2") + 3), "SELECT 2");
  assert.equal(at(sql.indexOf(";   ") + 3), "SELECT 2", "trailing spaces on the same line");
  assert.equal(at(sql.indexOf("\n\n\n") + 2), "SELECT 3", "blank lines pick the next statement");
  assert.equal(at(sql.length), "SELECT 3");
  assert.equal(statementAt("", [], 0), undefined);
});
