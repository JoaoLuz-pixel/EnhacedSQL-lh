import { isBlobCell, LIMITS, type Cell, type RunResponse, type StatementResult } from "../shared.ts";

/** A run as shown: what ran (with its editor offsets) and what came back. */
export interface ShownRun {
  statements: { text: string; from: number; to: number }[];
  response: RunResponse;
  setupUsed: boolean;
}

export interface ResultsCallbacks {
  /** Pointer/focus over a statement's tab: show its range in the editor (null clears). */
  hoverStatement(index: number | null): void;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const time = (ms: number) => ms < 1 ? "<1 ms" : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`;

/** A short tab title: the statement's first keyword plus its first table-ish word. */
export function statementTitle(text: string): string {
  const flat = text.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, " ").replace(/\s+/g, " ").trim();
  const words = flat.split(" ");
  const verb = (words[0] ?? "").toUpperCase();
  const from = flat.match(/\b(?:FROM|INTO|UPDATE|TABLE|VIEW|INDEX|JOIN)\s+([`"[]?[\w.]+)/i)?.[1]?.replace(/^[`"[]/, "");
  return from && verb !== from.toUpperCase() ? `${verb} ${from}` : verb || "Statement";
}

function summary(result: StatementResult): string {
  switch (result.kind) {
    case "rows": return `${plural(result.rowCount, "row")}${result.truncated ? ` (showing first ${LIMITS.rows.toLocaleString()})` : ""} · ${time(result.ms)}`;
    case "changes": return `${plural(result.changes, "row")} affected · ${time(result.ms)}`;
    case "error": return `Error · ${time(result.ms)}`;
    case "skipped": return "Not run: an earlier statement failed";
  }
}

export function renderResults(host: HTMLElement, run: ShownRun, callbacks: ResultsCallbacks, signal: AbortSignal): void {
  const doc = host.ownerDocument;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text?: string) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  host.replaceChildren();
  const { response } = run;

  if (response.error || response.setupError) {
    const box = el("div", "lh-esql__error");
    box.setAttribute("role", "alert");
    box.append(el("strong", "", response.setupError ? "The database setup failed" : "The run failed"));
    box.append(el("pre", "", response.setupError ?? response.error ?? ""));
    if (response.setupError) box.append(el("p", "lh-esql__hint", "This comes from the question's sql-setup block, not from your query."));
    host.append(box);
    if (!response.results.some(r => r.kind !== "skipped")) return;
  }

  const results = response.results;
  // The tab to open: the first error, else the last result set, else the last statement.
  let selected = results.findIndex(r => r.kind === "error");
  if (selected < 0) selected = results.map(r => r.kind).lastIndexOf("rows");
  if (selected < 0) selected = results.length - 1;

  const tabs = el("div", "lh-esql__tabs");
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", "Statement results");
  const panel = el("div", "lh-esql__panel");
  panel.setAttribute("role", "tabpanel");
  const buttons: HTMLButtonElement[] = [];

  const show = (index: number) => {
    selected = index;
    buttons.forEach((b, i) => { b.setAttribute("aria-selected", String(i === index)); b.tabIndex = i === index ? 0 : -1; });
    panel.replaceChildren(renderOne(results[index]!, run.statements[index]?.text ?? ""));
  };

  results.forEach((result, index) => {
    const tab = el("button", `lh-esql__tab is-${result.kind}`);
    tab.type = "button";
    tab.setAttribute("role", "tab");
    tab.title = run.statements[index]?.text ?? "";
    tab.append(el("span", "lh-esql__tab-index", String(index + 1)), el("span", "lh-esql__tab-title", statementTitle(run.statements[index]?.text ?? "")));
    tab.addEventListener("click", () => { if (!signal.aborted) show(index); });
    tab.addEventListener("pointerenter", () => callbacks.hoverStatement(index));
    tab.addEventListener("pointerleave", () => callbacks.hoverStatement(null));
    tab.addEventListener("focus", () => callbacks.hoverStatement(index));
    tab.addEventListener("blur", () => callbacks.hoverStatement(null));
    tab.addEventListener("keydown", event => {
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      event.preventDefault();
      const next = (index + (event.key === "ArrowRight" ? 1 : results.length - 1)) % results.length;
      show(next);
      buttons[next]?.focus();
    });
    buttons.push(tab);
    tabs.append(tab);
  });
  if (results.length > 1) host.append(tabs);
  host.append(panel);
  show(selected);

  function renderOne(result: StatementResult, sql: string): HTMLElement {
    const wrap = el("div", "lh-esql__result");
    const meta = el("div", `lh-esql__meta is-${result.kind}`, summary(result));
    if (results.length === 1) meta.title = sql;
    if (result.kind === "error") {
      const box = el("div", "lh-esql__error");
      box.setAttribute("role", "alert");
      box.append(el("pre", "", result.error));
      wrap.append(box, meta);
      return wrap;
    }
    if (result.kind !== "rows") { wrap.append(meta); return wrap; }
    const scroller = el("div", "lh-esql__table-wrap");
    scroller.tabIndex = 0;
    scroller.setAttribute("aria-label", `Result of statement: ${statementTitle(sql)}`);
    const table = el("table", "lh-esql__table");
    const head = el("thead");
    const headRow = el("tr");
    headRow.append(el("th", "lh-esql__rownum", "#"));
    for (const column of result.columns) headRow.append(el("th", "", column));
    head.append(headRow);
    const body = el("tbody");
    result.rows.forEach((row, r) => {
      const tr = el("tr");
      tr.append(el("td", "lh-esql__rownum", String(r + 1)));
      for (const cell of row) tr.append(cellElement(cell));
      body.append(tr);
    });
    table.append(head, body);
    scroller.append(table);
    if (result.rows.length === 0) scroller.append(el("p", "lh-esql__empty", "No rows"));
    wrap.append(scroller);
    // No "n rows · x ms" footer under result tables; only say so when rows were cut off.
    if (result.truncated) wrap.append(el("div", "lh-esql__meta is-rows", `Showing the first ${LIMITS.rows.toLocaleString()} of ${plural(result.rowCount, "row")}`));
    return wrap;
  }

  function cellElement(cell: Cell): HTMLTableCellElement {
    if (cell === null) return el("td", "is-null", "NULL");
    if (typeof cell === "number") return el("td", "is-number", String(cell));
    if (isBlobCell(cell)) {
      const td = el("td", "is-blob", cell.blob);
      td.title = `${plural(cell.size, "byte")}`;
      return td;
    }
    const td = el("td", "", cell);
    if (cell.length > 80) td.title = cell.slice(0, 2000);
    return td;
  }
}
