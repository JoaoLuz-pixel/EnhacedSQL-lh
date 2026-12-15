/* Drives the BUILT plugin (dist/) in Electron, with real mouse/keyboard input,
 * around the real Coding Questions editor in a mock host page. Usage, via
 * `npm run test:browser [-- screenshot-dir]` (which bundles that editor first). */
const { app, BrowserWindow } = require("electron");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const root = path.resolve(__dirname, "..", "..");
const shots = process.argv.find((arg, i) => i > 1 && !arg.startsWith("-") && !arg.endsWith(".cjs"));

// The built backend, through the same public hooks the host calls.
const handlers = {};
const backend = require(path.join(root, "dist", "backend.cjs"));
const deactivate = backend.activate({
  registerInstructions() { return () => {}; },
  handle(name, fn) { handlers[name] = fn; return () => { delete handlers[name]; }; },
  manifest: { id: "enhanced-sql", version: "0.1.0" },
  directory: path.join(root, "dist"),
});

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (req.method === "POST" && url.pathname.startsWith("/call/")) {
    let body = "";
    req.on("data", c => { body += c; });
    req.on("end", async () => {
      try { const out = await handlers[url.pathname.slice(6)](JSON.parse(body)); res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(out)); }
      catch (error) { res.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ error: error.message })); }
    });
    return;
  }
  const file = path.join(root, decodeURIComponent(url.pathname));
  if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream" }).end(fs.readFileSync(file));
});

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const win = new BrowserWindow({ width: 900, height: 2600, show: false, webPreferences: { offscreen: true } });
  const page = win.webContents;
  const errors = [];
  page.on("console-message", (event) => { if (event.level === "error") errors.push(event.message); });
  await win.loadURL(`http://127.0.0.1:${server.address().port}/tests/browser/harness.html`);
  const js = (code) => page.executeJavaScript(code);
  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  const settle = () => js("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))");
  const until = async (code, what, ms = 4000) => {
    for (let t = 0; t < ms; t += 50) { if (await js(code)) return; await wait(50); }
    assert.fail(`timed out waiting for ${what}`);
  };
  await until("window.__ready === true", "harness start");
  page.focus();
  await settle();

  const center = async (selector) => {
    const box = await js(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect(); const k = devicePixelRatio; return { x: Math.round((r.x + Math.min(r.width / 2, 40)) * k), y: Math.round((r.y + r.height / 2) * k) }; })()`);
    assert.ok(box, `missing element ${selector}`);
    return box;
  };
  const mouse = (type, { x, y }, extra = {}) => page.sendInputEvent({ type, x, y, button: "left", clickCount: 1, ...extra });
  const click = async (selector) => { const p = await center(selector); mouse("mouseMove", p); await settle(); mouse("mouseDown", p); mouse("mouseUp", p); await settle(); };
  const key = async (keyCode, modifiers = []) => { page.sendInputEvent({ type: "keyDown", keyCode, modifiers }); if (keyCode.length === 1 || keyCode === "Enter") page.sendInputEvent({ type: "char", keyCode: keyCode === "Enter" ? "\r" : keyCode, modifiers }); page.sendInputEvent({ type: "keyUp", keyCode, modifiers }); await settle(); };
  const type = async (text) => { for (const ch of text) { if (ch === "\n") { await js("window.__editor.handleKeyDown('Enter')"); await settle(); } else await key(ch); } };
  const highlighted = () => js(`(() => { const h = CSS.highlights.get("enhanced-sql-run"); return h ? [...h].map(r => r.toString()) : []; })()`);
  const shot = async (name) => { if (!shots) return; fs.mkdirSync(shots, { recursive: true }); fs.writeFileSync(path.join(shots, `${name}.png`), (await page.capturePage()).toPNG()); };
  const Q = '[data-testid="plugin-question-dock"]';

  // ---- attaches to the three SQL editors, never the Python one ----
  await until(`document.querySelectorAll(".lh-esql").length === 3`, "three SQL panes");
  assert.equal(await js(`!!document.querySelector('#py-body ~ .lh-esql, #py-body .lh-esql')`), false, "python editor untouched");
  assert.equal(await js(`!!document.querySelector('${Q} #q-editor + .lh-esql')`), true, "pending pane sits after the editor's container, not inside it");
  assert.equal(await js(`!!document.querySelector('#q-editor .lh-esql')`), false);
  assert.match(await js(`document.querySelector('${Q} .lh-esql__status').textContent`), /1 table from the question/);
  assert.match(await js(`document.querySelector('[data-testid="plugin-problem-dock"] .lh-esql__status').textContent`), /2 statements · database: 2 tables from the question/, "practice dock finds the problem card's setup");

  // ---- the setup shows as a schema diagram, not as CREATE TABLE text ----
  const PC = '[data-testid="problem-card"]';
  await until(`document.querySelectorAll('${PC} .lh-esql-schema__table').length === 2 && document.querySelector('${PC} .lh-esql-schema__link')`, "practice schema diagram");
  assert.equal(await js(`document.querySelector('#q-setup .lh-esql-schema__summary').textContent`), "1 table");
  assert.equal(await js(`document.querySelector('${PC} .lh-esql-schema__summary').textContent`), "2 tables · 1 relationship · 1 index");
  assert.equal(await js(`document.querySelector('${PC} .lh-esql-schema__sql').hidden`), true, "SQL text hidden by default");
  const card = (t) => `${PC} .lh-esql-schema__table[data-table="${t}"]`;
  assert.deepEqual(await js(`[...document.querySelectorAll('${card("products")} .lh-esql-schema__col')].map(r => [r.dataset.column, r.querySelector('.lh-esql-schema__type').textContent, r.classList.contains('is-pk'), r.classList.contains('is-fk'), r.querySelector('.lh-esql-schema__badges').textContent])`),
    [["id", "integer", true, false, ""], ["name", "text", false, false, "NN"], ["price", "real", false, false, ""], ["category_id", "integer", false, true, ""]]);
  assert.equal(await js(`document.querySelector('${card("categories")} [data-column="label"] .lh-esql-schema__badges').textContent`), "NNUQ");
  assert.equal(await js(`document.querySelector('${card("products")} .lh-esql-schema__rows').textContent`), "3 rows");
  assert.equal(await js(`document.querySelector('${card("products")} .lh-esql-schema__index').textContent`), "idx_products_category(category_id)");
  assert.match(await js(`document.querySelector('${card("products")} [data-column="category_id"]').title`), /Foreign key → categories\.id/);
  const boxes = await js(`[...document.querySelectorAll('${PC} .lh-esql-schema__table')].map(c => { const r = c.getBoundingClientRect(); return { t: c.dataset.table, x: r.x, w: r.width }; })`);
  const [cat, prod] = ["categories", "products"].map(t => boxes.find(b => b.t === t));
  assert.ok(cat.x + cat.w < prod.x, "the referenced table sits left of the table pointing at it");
  // Hovering a table lights its relationship.
  mouse("mouseMove", await center(`${card("categories")} .lh-esql-schema__thead`)); await settle();
  assert.equal(await js(`document.querySelector('${PC} .lh-esql-schema__link').classList.contains('is-lit')`), true, "hover traces the foreign key");
  await shot("7-schema");
  // Dragging a table moves it and its line follows.
  const before = await js(`document.querySelector('${PC} .lh-esql-schema__wire').getAttribute('d')`);
  const grab = await center(`${card("products")} .lh-esql-schema__thead`);
  mouse("mouseDown", grab); await settle();
  mouse("mouseMove", { x: grab.x + 30, y: grab.y + 40 }); await settle();
  mouse("mouseUp", { x: grab.x + 30, y: grab.y + 40 }); await settle();
  assert.notEqual(await js(`document.querySelector('${PC} .lh-esql-schema__wire').getAttribute('d')`), before, "the line follows a dragged table");
  assert.equal(await js(`document.querySelector('${PC} .lh-esql-schema__reset').hidden`), false, "Reset layout appears after a drag");
  await click(`${PC} .lh-esql-schema__reset`);
  assert.equal(await js(`document.querySelector('${PC} .lh-esql-schema__wire').getAttribute('d')`), before, "Reset layout restores it");
  // The setup SQL stays one click away.
  await click(`${PC} .lh-esql-schema__view:nth-child(2)`);
  assert.equal(await js(`document.querySelector('${PC} .lh-esql-schema__sql').hidden`), false);
  assert.equal(await js(`document.querySelector('${PC} .lh-esql-schema__canvas').hidden`), true);
  await click(`${PC} .lh-esql-schema__view:nth-child(1)`);
  // The host's own sql-setup code block (answered card) is replaced too, and still read once.
  const AC = '[data-testid="plugin-question-answered"]';
  assert.equal(await js(`getComputedStyle(document.querySelector('${AC} [data-streamdown="code-block-body"]')).display`), "none", "host code block hidden");
  await until(`document.querySelector('${AC} .lh-esql-schema__table[data-table="employees"]')`, "answered-card diagram");

  // ---- type two statements into the real editor ----
  await click(`#q-editor .cm-content`);
  await js(`document.querySelector('#q-editor .cm-content').focus()`);
  await until(`document.activeElement?.classList.contains("cm-content")`, "editor focus");
  await type("SELECT name, salary FROM employees WHERE salary > 3000 ORDER BY salary;\nSELECT COUNT(*) AS n FROM employees;");
  assert.equal(await js(`window.__answers.at(-1).value`), "SELECT name, salary FROM employees WHERE salary > 3000 ORDER BY salary;\nSELECT COUNT(*) AS n FROM employees;", "the learner's code is unchanged by the plugin");
  await until(`/2 statements/.test(document.querySelector('${Q} .lh-esql__status').textContent)`, "status follows typing");
  await key("Home", ["control"]); // caret into the first statement
  await settle();

  // ---- Run opens the chooser; the focused choice is highlighted ----
  await shot("0-start");
  await click(`${Q} .lh-esql__run`);
  assert.equal(await js(`document.querySelectorAll('${Q} .lh-esql__item').length`), 2);
  assert.deepEqual(await highlighted(), ["SELECT name, salary FROM employees WHERE salary > 3000 ORDER BY salary;"], "current statement highlighted");
  await shot("1-menu-current");
  await key("Down");
  assert.deepEqual(await highlighted(), ["SELECT name, salary FROM employees WHERE salary > 3000 ORDER BY salary;", "SELECT COUNT(*) AS n FROM employees;"], "all statements highlighted");
  await shot("2-menu-all");
  // Hovering moves the highlight too.
  mouse("mouseMove", await center(`${Q} .lh-esql__item:first-child`)); await settle();
  assert.equal((await highlighted()).length, 1, "hover highlights the current statement");
  // Escape closes without reaching the host.
  await js("window.__keys.length = 0");
  await key("Escape");
  assert.equal(await js(`!!document.querySelector('${Q} .lh-esql__menu')`), false, "Escape closes the chooser");
  assert.deepEqual(await js("window.__keys"), [], "Escape never reaches the host");
  assert.deepEqual(await highlighted(), [], "closing clears the highlight");
  assert.equal(await js(`document.activeElement?.classList.contains("lh-esql__run")`), true, "focus returns to Run");

  // ---- keyboard: Enter on Run opens it; Enter on a choice runs it; nothing reaches the host ----
  await js("window.__keys.length = 0");
  await key("Enter");
  assert.equal(await js(`!!document.querySelector('${Q} .lh-esql__menu')`), true, "Enter on Run opens the chooser");
  await key("Enter");
  assert.deepEqual(await js("window.__keys.filter(k => k.key === 'Enter')"), [], "Enter never reaches the host's submit");
  await until(`document.querySelector('${Q} .lh-esql__table')`, "result table");
  assert.deepEqual(await js(`[...document.querySelectorAll('${Q} .lh-esql__table thead th')].map(t => t.textContent)`), ["#", "name", "salary"]);
  assert.deepEqual(await js(`[...document.querySelectorAll('${Q} .lh-esql__table tbody tr')].map(r => [...r.children].slice(1).map(c => c.textContent).join("|"))`), ["Ana|3200", "Carla|4100"]);
  assert.equal(await js(`!!document.querySelector('${Q} .lh-esql__result .lh-esql__meta')`), false, "no row count / time footer under a result table");
  assert.equal(await js(`window.__answers.at(-1).value.split(";").length`), 3, "code still unchanged");
  await shot("3-current-result");

  // ---- Run all: one tab per statement ----
  await click(`${Q} .lh-esql__run`);
  await click(`${Q} .lh-esql__item:nth-child(2)`);
  await until(`document.querySelectorAll('${Q} .lh-esql__tab').length === 2`, "two result tabs");
  assert.deepEqual(await js(`[...document.querySelectorAll('${Q} .lh-esql__tab')].map(t => t.textContent)`), ["1SELECT employees", "2SELECT employees"]);
  assert.deepEqual(await js(`[...document.querySelectorAll('${Q} .lh-esql__table tbody td')].map(c => c.textContent)`), ["1", "3"], "last result set opens: COUNT = 3");
  mouse("mouseMove", await center(`${Q} .lh-esql__tab:first-child`)); await settle();
  assert.deepEqual(await highlighted(), ["SELECT name, salary FROM employees WHERE salary > 3000 ORDER BY salary;"], "hovering a result tab shows its statement");
  await shot("4-all-results");

  // ---- a selection runs just the selection ----
  await js(`document.querySelector('#q-editor .cm-content').focus()`);
  await key("End", ["control"]); await key("Home", ["shift"]);
  await click(`${Q} .lh-esql__run`);
  assert.equal(await js(`document.querySelector('${Q} .lh-esql__item-label').textContent`), "Selection");
  assert.deepEqual(await highlighted(), ["SELECT COUNT(*) AS n FROM employees;"]);
  await key("Escape");

  // ---- errors: shown in red, later statements skipped ----
  await js(`document.querySelector('#q-editor .cm-content').focus()`);
  await key("End", ["control"]);
  await type("\nSELECT nope FROM employees;\nSELECT 1;");
  await click(`${Q} .lh-esql__run`);
  await click(`${Q} .lh-esql__item:nth-child(2)`);
  await until(`document.querySelectorAll('${Q} .lh-esql__tab').length === 4`, "four tabs");
  assert.match(await js(`document.querySelector('${Q} .lh-esql__panel .lh-esql__error').textContent`), /no such column: nope/, "the error tab opens");
  assert.deepEqual(await js(`[...document.querySelectorAll('${Q} .lh-esql__tab')].map(t => t.className.match(/is-(\\w+)/)[1])`), ["rows", "rows", "error", "skipped"]);
  await shot("5-error");

  // ---- answered card: read-only editor, setup from the host's own code block ----
  const A = '[data-testid="plugin-question-answered"]';
  assert.match(await js(`document.querySelector('${A} .lh-esql__status').textContent`), /1 statement · database: 1 table/);
  await click(`${A} .lh-esql__run`);
  assert.equal(await js(`!!document.querySelector('${A} .lh-esql__menu')`), false, "a single statement runs without a chooser");
  await until(`document.querySelector('${A} .lh-esql__table')`, "answered result");
  assert.deepEqual(await js(`[...document.querySelectorAll('${A} .lh-esql__table tbody td')].map(c => c.textContent)`), ["1", "2"]);

  // ---- practice dock ----
  const P = '[data-testid="plugin-problem-dock"]';
  await click(`${P} .lh-esql__run`);
  await click(`${P} .lh-esql__item:nth-child(2)`);
  await until(`document.querySelectorAll('${P} .lh-esql__tab').length === 2`, "practice tabs");
  await click(`${P} .lh-esql__tab:first-child`);
  assert.deepEqual(await js(`[...document.querySelectorAll('${P} .lh-esql__table tbody td')].map(c => c.textContent)`), ["1", "desk", "120"]);
  await click(`${P} .lh-esql__clear`);
  assert.equal(await js(`document.querySelector('${P} .lh-esql__output').hidden`), true, "Clear results hides the pane");

  // ---- settings: version, update/downgrade, notes rendered as Markdown even without the host widget ----
  await until(`document.querySelectorAll('#settings .lh-esql-settings__release').length === 2`, "release list");
  assert.match(await js(`document.querySelector('#settings .lh-esql-settings__summary').textContent`), /Installed: v0\.1\.0.*v0\.2\.0 is available/);
  assert.deepEqual(await js(`[...document.querySelectorAll('#settings .lh-esql-settings__actions button')].map(b => b.textContent)`), ["Update to v0.2.0", "Check for updates"]);
  const notesChecks = async (sel) => {
    assert.equal(await js(`document.querySelector('${sel} h2')?.textContent`), "What's new", `${sel}: heading rendered`);
    assert.equal(await js(`document.querySelectorAll('${sel} ul li').length`), 2, `${sel}: list rendered`);
    assert.equal(await js(`document.querySelector('${sel} li strong')?.textContent`), "Run");
    assert.equal(await js(`document.querySelector('${sel} li code')?.textContent`), "tables");
    assert.equal(await js(`document.querySelector('${sel} a')?.getAttribute("href")`), "https://example.com");
    assert.equal(await js(`document.querySelectorAll('${sel} a').length`), 1, `${sel}: javascript: link dropped`);
    assert.equal(await js(`document.querySelectorAll('${sel} script').length`), 0, `${sel}: raw HTML is not run`);
  };
  await notesChecks("#settings .lh-esql-settings__release:first-child .lh-esql-settings__notes-body");
  assert.equal(await js(`document.querySelector('#settings .lh-esql-settings__release:first-child details').open`), true, "latest notes start open");
  await until(`document.querySelector('#settings-empty h2')`, "empty-widget fallback", 4000);
  await notesChecks("#settings-empty");
  assert.equal(await js("window.__pwned"), undefined);
  assert.equal(await js(`document.querySelector('#settings .lh-esql-settings__release:last-child .lh-esql-settings__tag')?.textContent`), "running", "the installed version is marked");
  assert.equal(await js(`!!document.querySelector('#settings .lh-esql-settings__release:last-child .lh-esql-settings__button')`), false, "and has no switch button");
  await click(`#settings .lh-esql-settings__release:first-child .lh-esql-settings__button`);
  assert.equal(await js(`document.querySelector('#settings .lh-esql-settings__confirm')?.textContent`), "Install this version?", "switching asks first");
  await shot("6-settings");

  assert.deepEqual(errors, [], "no console errors");
  deactivate?.();
  console.log("browser test passed");
  app.exit(0);
}).catch(error => { console.error(error.stack ?? error); app.exit(1); });
