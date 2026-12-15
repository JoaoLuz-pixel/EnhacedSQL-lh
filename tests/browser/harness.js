// Mock host: just enough of PluginFrontendContext, with the REAL Coding Questions editor.
import { mountAnswerEditor, mountAnswered, mountSubmissionEditor } from "/tests/browser/.cache/coding-editor.js";
import { activate } from "/dist/main.js";
import { mountReleaseNotes } from "/tests/browser/.cache/notes.js";

const blocks = {};
let settingsMount = null;
const notes = "## What's new\n\n- **Run** a single statement or all of them\n- Results as `tables`\n\n<script>window.__pwned = true</script>\n\n[Docs](https://example.com) and [bad](javascript:alert(1))";
const ctx = {
  manifest: { id: "enhanced-sql", version: "0.1.0" },
  registerCodeBlock(r) { blocks[r.language] = r; return () => { delete blocks[r.language]; }; },
  registerSettings(mount) { settingsMount = mount; return () => { settingsMount = null; }; },
  async call(op, input) {
    if (op === "releases") return {
      current: "0.1.0", repository: "JoaoLuz-pixel/EnhacedSQL-lh", checkedAt: new Date().toISOString(),
      releases: [
        { version: "0.2.0", name: "0.2.0", prerelease: false, publishedAt: "2026-12-10T10:00:00Z", notes, url: "https://github.com/JoaoLuz-pixel/EnhacedSQL-lh/releases/tag/v0.2.0" },
        { version: "0.1.0", name: "0.1.0", prerelease: false, publishedAt: "2026-11-29T10:00:00Z", notes: "First release with **Run**." },
      ],
    };
    const res = await fetch(`/call/${op}`, { method: "POST", body: JSON.stringify(input ?? null) });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error);
    return body;
  },
  ui: { mountMarkdown() { throw new Error("unavailable in this host"); } },
};
window.__keys = [];
window.addEventListener("keydown", e => window.__keys.push({ key: e.key, prevented: e.defaultPrevented }));
window.__answers = [];

activate(ctx);
const setup = "CREATE TABLE employees (id INTEGER PRIMARY KEY, name TEXT, salary REAL);\nINSERT INTO employees VALUES (1, 'Ana', 3200), (2, 'Bruno', 2800), (3, 'Carla', 4100);";
const signal = new AbortController().signal;
blocks["sql-setup"].mount(document.getElementById("q-setup"), { language: "sql-setup", source: setup, meta: "", incomplete: false, signal });
const shop = "CREATE TABLE categories (id INTEGER PRIMARY KEY, label TEXT NOT NULL UNIQUE);\nCREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT NOT NULL, price REAL, category_id INTEGER REFERENCES categories(id));\nCREATE INDEX idx_products_category ON products(category_id);\nINSERT INTO categories VALUES (1, 'office'), (2, 'home');\nINSERT INTO products (name, price, category_id) VALUES ('pen', 1.5, 1), ('desk', 120, 1), ('lamp', 30, 2);";
blocks["sql-setup"].mount(document.getElementById("p-setup"), { language: "sql-setup", source: shop, meta: "", incomplete: false, signal });

const payload = (language) => ({ language, tests: { program: "true", args: [], code: "x" }, modelSolution: "x" });
window.__editor = mountAnswerEditor(document.getElementById("q-editor"), {
  input: { payload: payload("SQL") }, answer: { status: "empty" }, active: true, signal, onChange: a => window.__answers.push(a),
});
mountAnswered(document.getElementById("a-body"), { input: { payload: payload("sql") }, answer: "SELECT COUNT(*) AS total FROM employees;", signal });
mountSubmissionEditor(document.getElementById("p-editor"), {
  input: { payload: payload("sqlite") }, submission: { status: "ready", value: "SELECT name, price FROM products ORDER BY price DESC LIMIT 1;\nSELECT COUNT(*) FROM products;" }, active: true, signal, onChange() {},
});
mountAnswered(document.getElementById("py-body"), { input: { payload: payload("python") }, answer: "print('hi')", signal });

settingsMount(document.getElementById("settings"), signal);
// A host widget that renders nothing: the bundled renderer must take over.
mountReleaseNotes(document.getElementById("settings-empty"), notes, signal, () => ({ dispose() {} }));
window.__ready = true;
