import type { PluginBackendContext } from "learnharness-plugin-api";
import { OP_RUN, OP_SCHEMA, SETUP_FENCE } from "./shared.ts";
import { createRunner, readRunRequest, readSchemaRequest } from "./sql/runner.ts";
import { OP_INSTALL, OP_RELEASES } from "./update/shared.ts";
import { createUpdater, DEFAULT_REPOSITORY, githubRepository, readAppVersion } from "./update/updater.ts";

const example = `\`\`\`${SETUP_FENCE}\nCREATE TABLE departments (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);\nCREATE TABLE employees (\n  id INTEGER PRIMARY KEY,\n  name TEXT NOT NULL,\n  dept_id INTEGER REFERENCES departments(id),\n  salary REAL NOT NULL\n);\nCREATE INDEX idx_employees_dept ON employees(dept_id);\nINSERT INTO departments VALUES (1, 'Engineering'), (2, 'Sales');\nINSERT INTO employees VALUES (1, 'Ana', 1, 3200), (2, 'Bruno', 2, 2800);\n\`\`\``;

const setupRules = `Put the complete SQLite setup for the exercise (CREATE TABLE, optional CREATE INDEX / CREATE VIEW, and INSERT statements) in ONE fenced code block with the language "${SETUP_FENCE}" inside the question or statement text, for example:\n\n${example}\n\nThe learner does not see this SQL as text: the app turns it into an interactive schema diagram (tables, columns, types, primary and foreign keys, unique constraints, indexes, row counts and relationship lines), and every Run starts from a fresh SQLite database built from it. So declare the structure you want the learner to see: PRIMARY KEY, REFERENCES (foreign keys), NOT NULL, UNIQUE, DEFAULT and CREATE INDEX where they matter, with meaningful table and column names. Use SQLite syntax and expect SQLite behaviour from the learner's queries. Keep the data small (a few dozen rows at most) but realistic enough that wrong queries give visibly wrong results. Do not also paste the CREATE TABLE statements as plain text or in an ordinary sql block; refer to the tables by name. The ${SETUP_FENCE} block only feeds the learner's runs and the diagram: the tests must still build their own data, which is easiest with python3 or python and its built-in sqlite3 module, reusing the same CREATE TABLE statements, reading the query from answer.txt and comparing result rows (consider a second, hidden dataset with the same schema so the query cannot be hard-coded).`;

/**
 * Additive guidance so SQL questions carry their database setup in a fence
 * this plugin can find. Coding Questions' own payload and tests are unchanged.
 * The teacher is told to reach for coding_question whenever SQL is practised,
 * so the learner gets the runnable editor and the schema diagram in teaching
 * checks too, not only in practice problems.
 */
export const teacherInstructions = `SQL questions (Enhanced SQL plugin). Whenever the topic involves SQL or relational databases and a prediction or understanding check asks the learner to write, fix or complete a query (SELECT, joins, grouping, subqueries, window functions, INSERT/UPDATE/DELETE, DDL), use coding_question with language "sql" instead of a free-text or multiple-choice question. In that editor the learner can run their SQL against an embedded SQLite database and see the result tables before submitting, which is far better feedback than reading a query in prose. Reserve other question types for conceptual SQL questions that involve no query writing. ${setupRules}`;

export const practiceInstructions = `SQL problems (Enhanced SQL plugin). Whenever a practice problem asks the learner to write, fix or complete SQL, use coding_problem with payload.language "sql". The learner can run their SQL against an embedded SQLite database and see the result tables before submitting. ${setupRules}`;

/**
 * Uses only API present since LearnHarness 0.6.0: additive instructions and
 * the frontend call bridge. SQL runs in a worker thread on a fresh in-memory
 * SQLite database per run; nothing is written to disk. The only network and
 * file access is the version switcher in the plugin's settings, when the
 * learner asks for it there.
 */
export function activate(ctx: PluginBackendContext): () => void {
  const runner = createRunner({ directory: ctx.directory });
  const unregisterTeacher = ctx.registerInstructions({ agents: ["teacher"], text: teacherInstructions });
  const unregisterPractice = ctx.registerInstructions({ agents: ["practice"], text: practiceInstructions });
  const unregisterRun = ctx.handle(OP_RUN, input => runner.run(readRunRequest(input)));
  const unregisterSchema = ctx.handle(OP_SCHEMA, input => runner.schema(readSchemaRequest(input)));
  const updater = createUpdater({
    directory: ctx.directory,
    currentVersion: ctx.manifest.version,
    repository: githubRepository((ctx.manifest as { repository?: unknown }).repository) ?? DEFAULT_REPOSITORY,
    appVersion: readAppVersion(),
  });
  const unregisterReleases = ctx.handle(OP_RELEASES, input => updater.list((input as { force?: unknown } | null)?.force === true));
  const unregisterInstall = ctx.handle(OP_INSTALL, input => updater.install(input));
  return () => {
    unregisterInstall();
    unregisterReleases();
    unregisterSchema();
    unregisterRun();
    unregisterPractice();
    unregisterTeacher();
    runner.close();
  };
}
