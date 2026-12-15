# Enhanced SQL

A LearnHarness plugin that lets you **run the SQL you write in Coding questions and Coding
problems** and see the result tables, like a database console. It adds to the
[Coding questions](https://github.com/amosblomqvist/learnharness/tree/main/plugins/coding-questions)
core plugin, which provides the code editor; Enhanced SQL adds the **Run** button and the results.

- **Statement by statement, like DataGrip.** If an editor holds several statements, each one can
  run on its own. **Run** asks whether to run the **current statement** (the one under the
  cursor) or **all statements**. The code that will run is **highlighted** in the editor while
  you choose, both on hover and with the arrow keys. If text is selected, the first choice is
  **Selection**. If there is only one statement, Run runs it straight away.
- **Result tables.** Each statement gets a result tab, with sticky column headers, row numbers,
  `NULL` and blob cells (a note appears only when a result is cut off). Statements that change data show how many
  rows they affected. If a statement fails, its error tab opens and the statements after it are
  marked *not run*. Hover a result tab to see which statement it came from.
- **Everywhere a SQL editor appears:** pending teaching questions, practice problems, and
  answered cards in the history (re-run a past answer).
- **The database as a diagram.** Instead of the teacher's `CREATE TABLE` text, the question
  shows a schema diagram in the style of dbdiagram.io: one card per table with its columns,
  types, primary keys, foreign keys, `NOT NULL` and `UNIQUE` markers, indexes and row count, and
  crow's-foot lines for every relationship. Hover a table, column or line to trace its keys.
  Drag tables to rearrange them (**Reset layout** puts them back), and switch to **Setup SQL**
  to read the statements themselves.
- **Used by the teacher, not only in practice.** The teacher agent is told to ask SQL
  query-writing checks as Coding questions in SQL, so teaching checks get the Run button and
  diagram too, not only practice problems.
- **Embedded SQLite.** Nothing to install: SQLite (sql.js, WebAssembly) ships inside the plugin.
  Each run starts from a **fresh in-memory database** built from the question's setup, so runs
  never affect each other and nothing is written to disk. Statements in one run share that
  database, so `INSERT` then `SELECT` works as expected.
- **Safe to experiment.** Queries run in a worker thread with a 10-second limit, so an endless
  recursive query is stopped without freezing the app. Result sets show at most 1,000 rows but
  report the full count.

Coding Questions itself is unchanged. Enhanced SQL only reads its editor and never edits your
code. Submitting the answer and the teacher's tests work exactly as before.

## Where the data comes from: `sql-setup`

Coding Questions has no field for a database, so the teacher puts the setup in the question or
problem text, in a fenced block with the language `sql-setup`:

````markdown
List the employees who earn more than 3000.

```sql-setup
CREATE TABLE employees (id INTEGER PRIMARY KEY, name TEXT NOT NULL, salary REAL);
INSERT INTO employees VALUES (1, 'Ana', 3200), (2, 'Bruno', 2800), (3, 'Carla', 4100);
```
````

The plugin adds instructions to the **teacher** and **practice** agents so they write this
block for SQL questions. The teacher is also told to use `coding_question` with language SQL
whenever a check asks the learner to write or fix a query, instead of a free-text or
multiple-choice question. (The prober agent can't ask Coding questions, so it is not changed.)

The learner sees the block as a **Database schema** diagram. The setup runs in the plugin's
SQLite worker and the schema is read back from SQLite itself (`PRAGMA table_xinfo`,
`foreign_key_list`, `index_list`), so the diagram shows exactly the database the queries will
run on: inline and table-level keys, composite keys, foreign keys written without columns,
`WITHOUT ROWID` tables and views. If the setup fails, the diagram shows the tables made before
the error, with the error above it. Where the app renders the question itself, without plugin
renderers (Coding Questions' prompt, answered cards), the host's code block is hidden and the
same diagram takes its place. The plugin still reads the setup from that block.

The status line under each editor says which database a run will use, for example
*2 statements · database: 1 table from the question*. If the question has no `sql-setup`
block, queries run on an empty database, and you can still `CREATE TABLE` in your own code. If
the setup itself is broken, the error says it came from the question's setup, not from your
query.

SQL editors are recognised by the Coding question's language: `sql`, `sqlite`, `postgresql`,
`mysql`, `mariadb`, `mssql`, `t-sql`, `pl/sql` and similar names. Whatever the label, queries
run on SQLite.

## Compatibility

| LearnHarness | Status |
| --- | --- |
| 0.6.0 and newer: the original project and the JoaoLuz-pixel fork | Supported |
| older than 0.6.0 | Not possible: these apps have no plugin settings page or Coding questions plugin. The app refuses the package with "Requires LearnHarness 0.6.0 or newer". |

- The plugin uses only API that shipped in LearnHarness **0.6.0**. The committed type-only SDK
  in [`.sdk/`](.sdk/) is generated from that tag, so `npm run typecheck` fails if newer API is
  used by mistake. Every optional registration is also checked at runtime.
- Coding Questions' editor source is identical from v0.6.0 through the newest upstream and fork
  releases. The browser test bundles that real editor from a LearnHarness checkout.
- Fork-only features are used only when present: *Install plugin from file…* and the fork's
  own *Update* button work through the manifest's `repository` field, which older apps ignore.
- **Coding questions** must be enabled (Settings → Core plugins). Without it there are no code
  editors, so Enhanced SQL has nothing to attach to.

## Install

The plugin ID is **`enhanced-sql`**, and the folder name must match it.

**From a release zip** (apps with *Install plugin from file…*, such as the fork ≥ 0.7.1):
Settings → Community plugins → *Install plugin from file…* → choose
`enhanced-sql-<version>.zip`, then enable it.

**Any version ≥ 0.6.0:** extract the zip so that
`<plugins-directory>/enhanced-sql/dist/manifest.json` exists. Find the plugins directory in
Settings → Community plugins. Then click Refresh and enable the plugin. To build from source
in place:

```sh
git clone https://github.com/JoaoLuz-pixel/EnhacedSQL-lh "<plugins-directory>/enhanced-sql"
cd "<plugins-directory>/enhanced-sql"
npm ci
npm run build
```

Restart LearnHarness after updating code that is already loaded. Updates replace only `dist/`.

## Version, updating and going back to an older version

Settings → Community plugins → **Enhanced SQL** shows the plugin's own *Version* page on every
app version from 0.6.0 on:

- the **installed version**, and whether a newer release is out (checked when the page opens;
  **Check for updates** asks again);
- **Update to vX** for the newest release;
- every release from **0.1.0** on, each with **Update** or **Downgrade** (both ask first) and
  its **release notes rendered as Markdown**: headings, lists, bold, code and links, not plain
  text. The app's own Markdown renderer is used, so notes look like the rest of the app. A
  bundled renderer takes over on any app where that widget is missing or shows nothing. Raw
  HTML in notes is shown as text, and only `http(s)`/`mailto` links are kept.

Releases come from this repository's published GitHub releases; drafts are never offered.
Installing downloads the release's `enhanced-sql-<version>.zip` from github.com and checks it:
the right plugin and version, safe file names, all six files present, and the minimum app
version when the app's version can be read. It then swaps the `dist/` folder. If anything
fails, the installed version stays as it was. **Restart LearnHarness** to load the new version.
Development installs (a source checkout or a linked `dist/`) can't switch from here: use git and
`npm run build`.

### Publishing a release

1. Bump `version` in `manifest.json` and `package.json`.
2. `npm run package` → `release/enhanced-sql-<version>.zip`.
3. Create a GitHub release tagged `v<version>`, attach that zip, and write the notes in
   Markdown. They appear rendered on the Version page.

## Development

Use a Linux Node (≥ 22) for `npm`. Under WSL, the Windows `npm` on the PATH can't create the
`.sdk` link.

```sh
npm ci
npm run typecheck                 # against the committed v0.6.0 SDK (oldest supported API)
npm run typecheck:host -- ../learnharness   # against any newer checkout
npm run build                     # → dist/
npm test                          # splitter, the built SQL worker, schema reading and layout, the release switcher
npm run test:browser              # built plugin + the REAL Coding Questions editor in Electron
npm run package                   # → release/enhanced-sql-<version>.zip
npm run install:local -- "<plugins-directory>"
```

`npm test` runs the built worker, so build first. `test:browser` needs a LearnHarness checkout
(`$LEARNHARNESS`, default `../learnharness`) with `plugins/coding-questions` dependencies
installed. It bundles that plugin's actual editor, builds a mock host page with the host's
`data-testid` markers, and drives it with real mouse and keyboard input:
- attaching to SQL editors only, below the editor container;
- typing into the real editor, the chooser and its highlights (focus, arrows, hover);
- Escape and Enter never reaching the host (no collapse, no accidental submit);
- current, all and selection runs; result tabs; errors and skipped statements;
- the answered card reading the host's own code-block markup; the practice dock reading the
  problem card; Clear results;
- the schema diagram: columns, keys and badges, parents left of children, hover tracing,
  dragging and Reset layout, the Setup SQL view, and the host's code block replaced;
- the Version page, and Markdown notes through both fallback paths.

Pass a directory to save screenshots. It does not exercise the real host's submission flow.
For that, install the plugin in an app profile you can throw away.

### Source map

- [`src/editor/attach.ts`](src/editor/attach.ts): finds SQL editors, the Run bar, the chooser and running.
- [`src/editor/cm.ts`](src/editor/cm.ts): read-only access to Coding Questions' CodeMirror view.
- [`src/editor/highlight.ts`](src/editor/highlight.ts): the "what will run" highlight (CSS Custom Highlight API).
- [`src/editor/setup.ts`](src/editor/setup.ts): the `sql-setup` block, replacing the host's copy, and finding it for an editor.
- [`src/schema/diagram.ts`](src/schema/diagram.ts): the schema diagram (cards, layout, relationship lines, dragging).
- [`src/sql/schema.ts`](src/sql/schema.ts): reads tables, keys and indexes back from SQLite after the setup.
- [`src/editor/results.ts`](src/editor/results.ts): result tabs and tables.
- [`src/sql/split.ts`](src/sql/split.ts): statement splitting and the current statement.
- [`src/sql/engine.ts`](src/sql/engine.ts), [`src/sql/worker.ts`](src/sql/worker.ts),
  [`src/sql/runner.ts`](src/sql/runner.ts): SQLite runs in a worker thread with a time limit.
- [`src/update/`](src/update/), [`src/ui/settings.ts`](src/ui/settings.ts),
  [`src/ui/markdown.ts`](src/ui/markdown.ts): the Version page, release switcher and notes.

## License

AGPL-3.0-only, like LearnHarness. `scripts/install-local.mjs` is adapted from LearnHarness by
Amos Blomqvist. SQLite is public domain; sql.js is MIT-licensed; marked is MIT-licensed.
