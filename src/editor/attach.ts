import { OP_RUN, SQL_LANGUAGES, type RunRequest, type RunResponse } from "../shared.ts";
import { splitStatements, statementAt, type SqlStatement } from "../sql/split.ts";
import { findEditor, type EditorReader } from "./cm.ts";
import { clearRanges, showRanges } from "./highlight.ts";
import { renderResults, type ShownRun } from "./results.ts";
import { findSetup } from "./setup.ts";

type Call = <T>(operation: string, input?: unknown) => Promise<T>;

/**
 * Finds Coding Questions' code editors whose language is SQL and adds a Run
 * toolbar and a results pane under each one. Coding Questions is not changed:
 * its editor is only read, and everything added here is a sibling of it.
 * Works for pending questions, practice problems and answered cards alike.
 */
export function attachToSqlEditors(doc: Document, call: Call, signal: AbortSignal): () => void {
  const attached = new Map<Element, () => void>();
  let scheduled = 0;

  const scan = () => {
    scheduled = 0;
    if (signal.aborted) return;
    for (const [frame, dispose] of attached) if (!frame.isConnected) { attached.delete(frame); dispose(); }
    for (const frame of doc.querySelectorAll(".lh-coding-question")) {
      if (attached.has(frame)) continue;
      const label = frame.querySelector(".lh-coding-question__header > span")?.textContent?.trim() ?? "";
      if (!SQL_LANGUAGES.test(label)) continue;
      const editor = findEditor(frame);
      if (!editor) continue; // not ready yet: the next mutation retries
      attached.set(frame, attachOne(frame, editor, call));
    }
  };
  const schedule = () => { if (!scheduled && !signal.aborted) scheduled = requestAnimationFrame(scan); };
  const observer = new MutationObserver(schedule);
  observer.observe(doc.body, { childList: true, subtree: true });
  scan();

  const dispose = () => {
    observer.disconnect();
    if (scheduled) cancelAnimationFrame(scheduled);
    for (const cleanup of attached.values()) { try { cleanup(); } catch { /* keep releasing */ } }
    attached.clear();
  };
  signal.addEventListener("abort", dispose, { once: true });
  return dispose;
}

const ICON_RUN = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4 2.5v11l9-5.5z" fill="currentColor"/></svg>';
const ICON_MORE = '<svg viewBox="0 0 16 16" width="10" height="10" aria-hidden="true"><path d="M3.5 6l4.5 4.5L12.5 6" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>';

interface Choice { key: "selection" | "current" | "all"; label: string; detail: string; statements: SqlStatement[] }

function attachOne(frame: Element, editor: EditorReader, call: Call): () => void {
  const doc = frame.ownerDocument;
  const life = new AbortController();
  const signal = life.signal;
  const token = {};
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text?: string) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  const pane = el("section", "lh-esql");
  pane.setAttribute("aria-label", "Run SQL");
  const bar = el("div", "lh-esql__bar");
  const run = el("button", "lh-esql__run");
  run.type = "button";
  run.innerHTML = `${ICON_RUN}<span>Run</span>${ICON_MORE}`;
  run.setAttribute("aria-haspopup", "menu");
  run.setAttribute("aria-expanded", "false");
  const status = el("span", "lh-esql__status");
  status.setAttribute("aria-live", "polite");
  const spacer = el("span", "lh-esql__spacer");
  const clear = el("button", "lh-esql__clear", "Clear results");
  clear.type = "button";
  clear.hidden = true;
  bar.append(run, status, spacer, clear);
  const output = el("div", "lh-esql__output");
  output.hidden = true;
  pane.append(bar, output);

  // In a pending question the host gives Enter/Escape inside the editor's container
  // to the editor, so the pane goes after that container rather than inside it.
  const inDock = frame.closest('[data-testid="plugin-question-dock"], [data-testid="plugin-problem-dock"]');
  const anchor = inDock && frame.parentElement && frame.parentElement !== inDock ? frame.parentElement : frame;
  anchor.after(pane);

  let menu: { close(restoreFocus: boolean): void } | null = null;
  let running = false;
  let shown: (ShownRun & { doc: string }) | null = null;
  let resultsLife: AbortController | null = null;

  const rangesFor = (statements: readonly { from: number; to: number }[]) =>
    statements.map(s => editor.range(s.from, s.to)).filter((r): r is Range => r !== null);
  const highlight = (statements: readonly { from: number; to: number }[]) => showRanges(token, rangesFor(statements));
  let flashTimer = 0;
  const flash = (statements: readonly { from: number; to: number }[]) => {
    highlight(statements);
    clearTimeout(flashTimer);
    flashTimer = window.setTimeout(() => clearRanges(token), 900);
  };

  function choices(): Choice[] {
    const text = editor.text();
    const statements = splitStatements(text).filter(s => /\S/.test(s.text));
    const sel = editor.selection();
    const out: Choice[] = [];
    if (sel.to > sel.from) {
      const picked = splitStatements(text.slice(sel.from, sel.to))
        .filter(s => /\S/.test(s.text))
        .map(s => ({ ...s, from: s.from + sel.from, to: s.to + sel.from }));
      if (picked.length) out.push({ key: "selection", label: "Selection", detail: picked.length === 1 ? preview(picked[0]!.text) : `${picked.length} statements`, statements: picked });
    } else {
      const current = statementAt(text, statements, sel.head);
      if (current) out.push({ key: "current", label: "Current statement", detail: preview(current.text), statements: [current] });
    }
    if (statements.length) out.push({ key: "all", label: "All statements", detail: `${statements.length} statement${statements.length === 1 ? "" : "s"}`, statements });
    return out;
  }

  function updateStatus(message?: string) {
    if (message !== undefined) { status.textContent = message; return; }
    const count = splitStatements(editor.text()).filter(s => /\S/.test(s.text)).length;
    const setup = findSetup(frame);
    const parts = [count ? `${count} statement${count === 1 ? "" : "s"}` : "No SQL yet"];
    parts.push(setup ? `database: ${setup.tables ? `${setup.tables} table${setup.tables === 1 ? "" : "s"} from the question` : "setup from the question"}` : "empty database (the question has no sql-setup block)");
    status.textContent = parts.join(" · ");
  }

  async function execute(choice: Choice) {
    if (running || signal.aborted) return;
    running = true;
    run.disabled = true;
    flash(choice.statements);
    updateStatus("Running…");
    const setup = findSetup(frame);
    const request: RunRequest = { setup: setup?.sql ?? null, statements: choice.statements.map(s => s.text) };
    let response: RunResponse;
    try { response = await call<RunResponse>(OP_RUN, request); }
    catch (error) { response = { error: (error as Error).message.replace(/^Error:\s*/, ""), results: [], ms: 0 }; }
    running = false;
    run.disabled = false;
    if (signal.aborted) return;
    shown = { statements: choice.statements.map(s => ({ text: s.text, from: s.from, to: s.to })), response, setupUsed: !!setup, doc: editor.text() };
    resultsLife?.abort();
    resultsLife = new AbortController();
    output.hidden = false;
    clear.hidden = false;
    renderResults(output, shown, {
      hoverStatement(index) {
        // Only while the code still matches what ran, so the highlight is truthful.
        if (index === null || !shown || editor.text() !== shown.doc) { clearRanges(token); return; }
        const s = shown.statements[index];
        if (s) highlight([s]);
      },
    }, resultsLife.signal);
    const failed = response.error || response.setupError || response.results.some(r => r.kind === "error");
    updateStatus(`${failed ? "Finished with errors" : "Done"} in ${response.ms < 1000 ? `${Math.round(response.ms)} ms` : `${(response.ms / 1000).toFixed(2)} s`}${setup ? "" : " · empty database"}`);
  }

  function openMenu() {
    const list = choices();
    if (!list.length) { updateStatus("Nothing to run: write a SQL statement first."); return; }
    // One statement and no selection: nothing to choose, run it (like DataGrip).
    if (list.length === 2 && list[0]!.key === "current" && list[1]!.statements.length === 1) { void execute(list[0]!); return; }
    menu?.close(false);
    const box = el("div", "lh-esql__menu");
    box.setAttribute("role", "menu");
    box.setAttribute("aria-label", "Choose what to run");
    const items = list.map(choice => {
      const item = el("button", "lh-esql__item");
      item.type = "button";
      item.setAttribute("role", "menuitem");
      item.tabIndex = -1;
      item.append(el("span", "lh-esql__item-label", choice.label), el("span", "lh-esql__item-detail", choice.detail));
      item.addEventListener("pointerenter", () => select(item));
      item.addEventListener("focus", () => highlight(choice.statements));
      item.addEventListener("click", () => { close(false); void execute(choice); });
      return item;
    });
    box.append(...items, el("div", "lh-esql__menu-hint", "The highlighted code is what will run."));
    /** Move to a choice and show what it runs (directly, not only via the focus event). */
    const select = (item: HTMLButtonElement | undefined) => {
      if (!item) return;
      item.focus({ preventScroll: true });
      highlight(list[items.indexOf(item)]!.statements);
    };
    const close = (restoreFocus: boolean) => {
      if (menu !== handle) return;
      menu = null;
      doc.removeEventListener("pointerdown", outside, true);
      box.remove();
      run.setAttribute("aria-expanded", "false");
      clearRanges(token);
      if (restoreFocus) run.focus({ preventScroll: true });
    };
    const handle = { close };
    const outside = (event: PointerEvent) => { if (!box.contains(event.target as Node) && event.target !== run && !run.contains(event.target as Node)) close(false); };
    box.addEventListener("keydown", event => {
      const at = items.indexOf(doc.activeElement as HTMLButtonElement);
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const next = at < 0 ? 0 : (at + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
        select(items[next]);
      } else if (event.key === "Home") select(items[0]);
      else if (event.key === "End") select(items.at(-1));
      else if (event.key === "Escape") close(true);
      else if (event.key === "Tab") close(false);
      else if (event.key === "Enter" || event.key === " ") { if (at >= 0) items[at]!.click(); }
      else return;
      // Keep the key from also reaching the host (Enter submits, Escape collapses).
      event.preventDefault();
      event.stopPropagation();
    });
    box.addEventListener("focusout", event => { if (!box.contains(event.relatedTarget as Node | null) && event.relatedTarget !== null) close(false); });
    pane.append(box);
    box.style.left = `${run.offsetLeft}px`;
    box.style.top = `${run.offsetTop + run.offsetHeight + 4}px`;
    menu = handle;
    run.setAttribute("aria-expanded", "true");
    doc.addEventListener("pointerdown", outside, true);
    select(items[0]);
  }

  run.addEventListener("click", () => { if (menu) menu.close(true); else openMenu(); });
  // Keyboard-focused buttons keep native Enter in the host; stop it there so it never submits.
  run.addEventListener("keydown", event => { if (event.key === "Enter") event.stopPropagation(); });
  clear.addEventListener("click", () => {
    resultsLife?.abort();
    shown = null;
    output.replaceChildren();
    output.hidden = true;
    clear.hidden = true;
    clearRanges(token);
    updateStatus();
  });

  // Keep the status line current as the learner types (cheap: split only).
  let statusTimer = 0;
  const refreshStatus = () => { clearTimeout(statusTimer); statusTimer = window.setTimeout(() => { if (!running && !signal.aborted) updateStatus(); }, 250); };
  // CodeMirror redraws its content on every change; watching that catches typing,
  // paste, undo and host updates alike, without hooking the editor itself.
  const contentObserver = new MutationObserver(refreshStatus);
  contentObserver.observe(editor.content, { childList: true, subtree: true, characterData: true });
  signal.addEventListener("abort", () => contentObserver.disconnect(), { once: true });
  updateStatus();
  // Setup blocks may render after the editor (streamed or lazily mounted Markdown).
  const late = window.setTimeout(() => { if (!running && !signal.aborted) updateStatus(); }, 600);

  return () => {
    life.abort();
    resultsLife?.abort();
    menu?.close(false);
    clearTimeout(flashTimer);
    clearTimeout(statusTimer);
    clearTimeout(late);
    clearRanges(token);
    pane.remove();
  };
}

function preview(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 60 ? `${flat.slice(0, 57)}…` : flat;
}
