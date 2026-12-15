import { OP_SCHEMA, type SchemaColumn, type SchemaForeignKey, type SchemaIndex, type SchemaResponse, type SchemaTable } from "../shared.ts";

type Call = <T>(operation: string, input?: unknown) => Promise<T>;

/**
 * A dbdiagram-style picture of the question's database: one card per table
 * (columns, types, primary/foreign keys, unique and not-null markers, indexes,
 * row count) and crow's-foot lines for every foreign key. The schema comes
 * from SQLite itself (the setup runs in the plugin's worker), so it is exactly
 * the database the learner's queries run against.
 */

const cache = new Map<string, Promise<SchemaResponse>>();
function loadSchema(call: Call, setup: string): Promise<SchemaResponse> {
  let hit = cache.get(setup);
  if (!hit) {
    hit = call<SchemaResponse>(OP_SCHEMA, { setup });
    hit.catch(() => cache.delete(setup));
    cache.set(setup, hit);
    if (cache.size > 40) cache.delete(cache.keys().next().value!);
  }
  return hit;
}

const SVG = "http://www.w3.org/2000/svg";
const ICON_KEY = '<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><circle cx="5" cy="8" r="3.2" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M8.2 8H15M12.5 8v2.6M14.6 8v2" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>';
const ICON_LINK = '<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path d="M6.5 9.5l3-3M5.2 7.3L3.8 8.7a2.3 2.3 0 003.3 3.3l1.4-1.4M10.8 8.7l1.4-1.4a2.3 2.3 0 00-3.3-3.3L7.5 5.4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
const ICON_CHEVRON = '<svg viewBox="0 0 16 16" width="10" height="10" aria-hidden="true"><path d="M3.5 6l4.5 4.5L12.5 6" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>';

const PAD = 16, GAP_X = 96, GAP_Y = 26, STUB = 14;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const key = (name: string) => name.toLowerCase();

export interface SchemaMountOptions {
  /** The block is still streaming: show a placeholder and read nothing yet. */
  incomplete?: boolean;
}

export function mountSchema(container: HTMLElement, setup: string, call: Call, options: SchemaMountOptions = {}): () => void {
  const doc = container.ownerDocument;
  const life = new AbortController();
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text?: string) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (className: string, text: string) => { const b = el("button", className, text); b.type = "button"; return b; };

  const root = el("section", "lh-esql-schema");
  root.setAttribute("aria-label", "Database schema");
  const head = el("div", "lh-esql-schema__head");
  const collapse = button("lh-esql-schema__collapse", "");
  collapse.innerHTML = `${ICON_CHEVRON}<span class="lh-esql-schema__title">Database schema</span>`;
  collapse.setAttribute("aria-expanded", "true");
  const summary = el("span", "lh-esql-schema__summary", options.incomplete ? "reading…" : "loading…");
  const views = el("div", "lh-esql-schema__views");
  views.setAttribute("role", "group");
  views.setAttribute("aria-label", "Show the schema as");
  const showDiagram = button("lh-esql-schema__view", "Diagram");
  const showSql = button("lh-esql-schema__view", "Setup SQL");
  const reset = button("lh-esql-schema__reset", "Reset layout");
  reset.hidden = true;
  views.append(showDiagram, showSql);
  head.append(collapse, summary, el("span", "lh-esql-schema__spacer"), reset, views);

  const body = el("div", "lh-esql-schema__body");
  const canvas = el("div", "lh-esql-schema__canvas");
  const stage = el("div", "lh-esql-schema__stage");
  stage.setAttribute("role", "img");
  const links = doc.createElementNS(SVG, "svg");
  links.classList.add("lh-esql-schema__links");
  links.setAttribute("aria-hidden", "true");
  stage.append(links);
  canvas.append(stage);
  const sql = el("pre", "lh-esql-schema__sql", setup);
  sql.hidden = true;
  const notice = el("p", "lh-esql-schema__notice");
  notice.hidden = true;
  const legend = el("div", "lh-esql-schema__legend");
  legend.innerHTML = `<span><i class="is-pk">${ICON_KEY}</i>primary key</span><span><i class="is-fk">${ICON_LINK}</i>foreign key</span><span><b>NN</b>not null</span><span><b>UQ</b>unique</span><span class="lh-esql-schema__crow">one <svg viewBox="0 0 44 12" width="44" height="12" aria-hidden="true"><path d="M2 6H42M8 1v10M42 1L32 6 42 11" fill="none" stroke="currentColor" stroke-width="1.3"/></svg> many</span><span class="lh-esql-schema__drag-hint">drag a table to move it · hover to trace its keys</span>`;
  body.append(notice, canvas, sql, legend);
  root.append(head, body);
  container.append(root);

  const setView = (diagram: boolean) => {
    showDiagram.setAttribute("aria-pressed", String(diagram));
    showSql.setAttribute("aria-pressed", String(!diagram));
    canvas.hidden = !diagram;
    legend.hidden = !diagram || !stage.querySelector(".lh-esql-schema__table");
    sql.hidden = diagram;
    reset.hidden = !diagram || !moved;
    if (diagram) redraw();
  };
  showDiagram.addEventListener("click", () => setView(true));
  showSql.addEventListener("click", () => setView(false));
  collapse.addEventListener("click", () => {
    const open = collapse.getAttribute("aria-expanded") !== "true";
    collapse.setAttribute("aria-expanded", String(open));
    body.hidden = !open;
    views.hidden = !open;
    reset.hidden = !open || !moved || canvas.hidden;
    if (open) redraw();
  });
  // Enter on the schema's buttons must not reach the host, where it submits the answer.
  root.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") event.stopPropagation(); });

  let tables: SchemaTable[] = [];
  const cards = new Map<string, HTMLElement>();
  const positions = new Map<string, { x: number; y: number }>();
  let moved = false;
  let frame = 0;
  const redraw = () => {
    if (frame || life.signal.aborted) return;
    frame = requestAnimationFrame(() => { frame = 0; layoutAndDraw(); });
  };
  const resize = typeof ResizeObserver === "function" ? new ResizeObserver(redraw) : null;
  resize?.observe(canvas);

  function layoutAndDraw() {
    if (life.signal.aborted || canvas.hidden || body.hidden || !tables.length) return;
    const sizes = new Map<string, { w: number; h: number }>();
    for (const [name, card] of cards) sizes.set(name, { w: card.offsetWidth, h: card.offsetHeight });
    if ([...sizes.values()].every(s => s.w === 0)) return; // not laid out yet (hidden ancestor)
    if (!moved) {
      positions.clear();
      for (const [name, at] of autoLayout(tables, sizes, Math.max(canvas.clientWidth, 320))) positions.set(name, at);
    }
    let width = 0, height = 0;
    for (const [name, card] of cards) {
      const at = positions.get(name) ?? { x: PAD, y: PAD };
      const size = sizes.get(name)!;
      card.style.transform = `translate(${at.x}px, ${at.y}px)`;
      width = Math.max(width, at.x + size.w + PAD);
      height = Math.max(height, at.y + size.h + PAD);
    }
    stage.style.width = `${width}px`;
    stage.style.height = `${height}px`;
    links.setAttribute("width", String(width));
    links.setAttribute("height", String(height));
    drawLinks(sizes);
  }

  function rowY(table: string, column: string): number | null {
    const card = cards.get(key(table));
    const at = positions.get(key(table));
    const row = card?.querySelector<HTMLElement>(`[data-column="${CSS.escape(key(column))}"]`);
    return card && at && row ? at.y + row.offsetTop + row.offsetHeight / 2 : null;
  }

  function drawLinks(sizes: Map<string, { w: number; h: number }>) {
    links.replaceChildren();
    for (const table of tables) for (const fk of table.foreignKeys) {
      const parent = tables.find(t => key(t.name) === key(fk.table));
      if (!parent) continue;
      const childAt = positions.get(key(table.name)), parentAt = positions.get(key(parent.name));
      const childSize = sizes.get(key(table.name)), parentSize = sizes.get(key(parent.name));
      const y1 = rowY(table.name, fk.from[0]!), y2 = rowY(parent.name, fk.to[0] || fk.from[0]!);
      if (!childAt || !parentAt || !childSize || !parentSize || y1 === null || y2 === null) continue;
      let x1: number, d1: number, x2: number, d2: number;
      if (parent === table) { x1 = x2 = childAt.x + childSize.w; d1 = d2 = 1; }
      else if (childAt.x + childSize.w + STUB * 2 <= parentAt.x) { x1 = childAt.x + childSize.w; d1 = 1; x2 = parentAt.x; d2 = -1; }
      else if (parentAt.x + parentSize.w + STUB * 2 <= childAt.x) { x1 = childAt.x; d1 = -1; x2 = parentAt.x + parentSize.w; d2 = 1; }
      else { x1 = childAt.x + childSize.w; x2 = parentAt.x + parentSize.w; d1 = d2 = 1; }
      const many = !isOneToOne(table, fk);
      const reach = Math.max(28, Math.abs((x2 + d2 * STUB) - (x1 + d1 * STUB)) / 2, parent === table ? 34 : 0);
      const g = doc.createElementNS(SVG, "g");
      g.classList.add("lh-esql-schema__link");
      g.dataset.from = key(table.name);
      g.dataset.to = key(parent.name);
      g.dataset.columns = fk.from.map(key).join(",");
      const sameSide = d1 === d2 && parent !== table;
      const path = (d: string, className = "") => { const p = doc.createElementNS(SVG, "path"); p.setAttribute("d", d); if (className) p.classList.add(className); g.append(p); return p; };
      const s1 = x1 + d1 * STUB, s2 = x2 + d2 * STUB;
      const bulge = sameSide ? Math.max(s1, s2) - Math.min(s1, s2) + reach : reach;
      const curve = sameSide
        ? `M${x1},${y1}H${s1}C${Math.max(s1, s2) + bulge * 0.6},${y1} ${Math.max(s1, s2) + bulge * 0.6},${y2} ${s2},${y2}H${x2}`
        : `M${x1},${y1}H${s1}C${s1 + d1 * reach},${y1} ${s2 + d2 * reach},${y2} ${s2},${y2}H${x2}`;
      path(curve, "lh-esql-schema__wire");
      path(curve, "lh-esql-schema__hit"); // wide invisible stroke for hovering
      // Child end: crow's foot (many) or a bar (one); parent end: a bar (exactly one).
      path(many ? `M${x1 + d1 * 10},${y1}L${x1},${y1 - 5.5}M${x1 + d1 * 10},${y1}L${x1},${y1 + 5.5}` : `M${x1 + d1 * 7},${y1 - 5.5}V${y1 + 5.5}`, "lh-esql-schema__end");
      path(`M${x2 + d2 * 7},${y2 - 5.5}V${y2 + 5.5}`, "lh-esql-schema__end");
      const title = doc.createElementNS(SVG, "title");
      title.textContent = `${table.name}(${fk.from.join(", ")}) ${many ? ">" : "-"} ${parent.name}(${fk.to.join(", ")})  ·  ${many ? "many-to-one" : "one-to-one"}${actions(fk)}`;
      g.prepend(title);
      g.addEventListener("pointerenter", () => focusOn({ link: g }));
      g.addEventListener("pointerleave", () => focusOn(null));
      links.append(g);
    }
  }

  /** Hovering a table, column or line lights up its relationships and dims the rest. */
  function focusOn(target: { table?: string; column?: string; link?: SVGGElement } | null) {
    stage.classList.toggle("has-focus", !!target);
    const lit = new Set<string>();
    for (const g of links.querySelectorAll<SVGGElement>(".lh-esql-schema__link")) {
      const { from = "", to = "", columns = "" } = g.dataset;
      const on = !!target && (target.link === g
        || (!!target.table && !target.column && (from === target.table || to === target.table))
        || (!!target.column && from === target.table && columns.split(",").includes(target.column)));
      g.classList.toggle("is-lit", on);
      if (on) { lit.add(from); lit.add(to); }
    }
    if (target?.table) lit.add(target.table);
    for (const [name, card] of cards) card.classList.toggle("is-lit", lit.has(name));
  }

  function buildCards() {
    for (const card of cards.values()) card.remove();
    cards.clear();
    const referenced = new Map<string, Set<string>>(); // table -> its columns other tables point at
    for (const t of tables) for (const fk of t.foreignKeys) for (const c of fk.to) {
      if (!c) continue;
      const set = referenced.get(key(fk.table)) ?? new Set();
      set.add(key(c));
      referenced.set(key(fk.table), set);
    }
    for (const table of tables) {
      const card = el("div", `lh-esql-schema__table${table.kind === "view" ? " is-view" : ""}`);
      card.dataset.table = key(table.name);
      const header = el("div", "lh-esql-schema__thead");
      header.append(el("span", "lh-esql-schema__tname", table.name));
      if (table.kind === "view") header.append(el("span", "lh-esql-schema__chip", "view"));
      if (table.withoutRowid) header.append(el("span", "lh-esql-schema__chip", "without rowid"));
      header.append(el("span", "lh-esql-schema__rows", table.rows === null ? "" : plural(table.rows, "row")));
      header.title = "Drag to move";
      const list = el("ul", "lh-esql-schema__cols");
      for (const column of table.columns) list.append(columnRow(table, column, referenced.get(key(table.name))));
      card.append(header, list);
      const shown = visibleIndexes(table);
      if (shown.length) {
        const section = el("div", "lh-esql-schema__indexes");
        section.append(el("div", "lh-esql-schema__ihead", shown.length === 1 ? "Index" : "Indexes"));
        for (const index of shown) {
          const row = el("div", "lh-esql-schema__index");
          row.append(el("span", "lh-esql-schema__iname", index.origin === "u" ? "unique" : index.name), el("span", "lh-esql-schema__icols", `(${index.columns.join(", ")})`));
          if (index.unique && index.origin !== "u") row.append(el("span", "lh-esql-schema__chip", "unique"));
          if (index.partial) row.append(el("span", "lh-esql-schema__chip", "partial"));
          row.title = `${index.origin === "u" ? "UNIQUE constraint" : `${index.unique ? "Unique index" : "Index"} ${index.name}`} on ${table.name}(${index.columns.join(", ")})${index.partial ? " WHERE …" : ""}`;
          section.append(row);
        }
        card.append(section);
      }
      card.addEventListener("pointerenter", () => focusOn({ table: key(table.name) }));
      card.addEventListener("pointerleave", () => focusOn(null));
      header.addEventListener("pointerdown", event => drag(event, key(table.name), card));
      stage.append(card);
      cards.set(key(table.name), card);
      resize?.observe(card);
    }
  }

  function columnRow(table: SchemaTable, column: SchemaColumn, referenced: Set<string> | undefined): HTMLLIElement {
    const fk = table.foreignKeys.find(f => f.from.some(c => key(c) === key(column.name)));
    const row = el("li", "lh-esql-schema__col");
    row.dataset.column = key(column.name);
    if (column.pk) row.classList.add("is-pk");
    if (fk) row.classList.add("is-fk");
    const icon = el("i", `lh-esql-schema__icon${column.pk ? " is-pk" : fk ? " is-fk" : ""}`);
    icon.innerHTML = column.pk ? ICON_KEY : fk ? ICON_LINK : "";
    const name = el("span", "lh-esql-schema__cname", column.name);
    const badges = el("span", "lh-esql-schema__badges");
    if (column.notNull && !column.pk) badges.append(el("b", "", "NN"));
    if (column.unique && !column.pk) badges.append(el("b", "", "UQ"));
    if (column.generated) badges.append(el("b", "", "GEN"));
    const type = el("span", "lh-esql-schema__type", column.type ? column.type.toLowerCase() : "any");
    row.append(icon, name, badges, type);
    const details = [`${column.name} ${column.type || "(no declared type)"}`];
    if (column.pk) details.push(table.columns.filter(c => c.pk).length > 1 ? `Primary key (part ${column.pk} of ${table.columns.filter(c => c.pk).length})` : "Primary key");
    if (fk) {
      const i = fk.from.findIndex(c => key(c) === key(column.name));
      const exists = tables.some(t => key(t.name) === key(fk.table));
      details.push(`Foreign key → ${fk.table}.${fk.to[i] || "?"}${actions(fk)}${exists ? "" : " (that table does not exist)"}`);
      if (!exists) row.classList.add("is-broken");
    }
    if (referenced?.has(key(column.name))) details.push(`Referenced by ${tables.filter(t => t.foreignKeys.some(f => key(f.table) === key(table.name) && f.to.some(c => key(c) === key(column.name)))).map(t => t.name).join(", ")}`);
    details.push(column.pk || column.notNull ? "Not null" : "Nullable");
    if (column.unique && !column.pk) details.push("Unique");
    if (column.default !== null) details.push(`Default ${column.default}`);
    if (column.generated) details.push("Generated column");
    row.title = details.join("\n");
    row.addEventListener("pointerenter", () => { if (fk) focusOn({ table: key(table.name), column: key(column.name) }); });
    row.addEventListener("pointerleave", () => { if (fk) focusOn({ table: key(table.name) }); });
    return row;
  }

  function drag(event: PointerEvent, name: string, card: HTMLElement) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const start = positions.get(name);
    if (!start) return;
    const from = { x: event.clientX, y: event.clientY };
    const handle = event.currentTarget as HTMLElement;
    handle.setPointerCapture(event.pointerId);
    card.classList.add("is-dragging");
    const move = (e: PointerEvent) => {
      positions.set(name, { x: Math.max(4, start.x + e.clientX - from.x), y: Math.max(4, start.y + e.clientY - from.y) });
      if (!moved) { moved = true; reset.hidden = false; }
      layoutAndDraw();
    };
    const up = () => {
      card.classList.remove("is-dragging");
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  }
  reset.addEventListener("click", () => { moved = false; reset.hidden = true; layoutAndDraw(); });

  function show(response: SchemaResponse) {
    tables = response.tables;
    const relationships = tables.reduce((n, t) => n + t.foreignKeys.length, 0);
    const indexes = tables.reduce((n, t) => n + visibleIndexes(t).length, 0);
    const real = tables.filter(t => t.kind === "table").length, viewCount = tables.length - real;
    summary.textContent = tables.length
      ? [plural(real, "table"), viewCount ? plural(viewCount, "view") : "", relationships ? plural(relationships, "relationship") : "", indexes ? `${indexes} ${indexes === 1 ? "index" : "indexes"}` : ""].filter(Boolean).join(" · ")
      : "no tables";
    stage.setAttribute("aria-label", `Schema diagram: ${tables.map(t => `${t.name} (${t.columns.map(c => c.name).join(", ")})`).join("; ")}`);
    if (response.error) {
      notice.hidden = false;
      notice.classList.add("is-error");
      notice.textContent = `The question's setup failed in SQLite: ${response.error}${tables.length ? " The diagram shows the tables created before the error." : ""}`;
    } else if (!tables.length) {
      notice.hidden = false;
      notice.textContent = "The setup creates no tables.";
    }
    buildCards();
    setView(tables.length > 0);
  }

  if (options.incomplete) {
    setView(false);
  } else {
    const timer = setTimeout(() => {
      loadSchema(call, setup).then(response => { if (!life.signal.aborted) show(response); }, error => {
        if (life.signal.aborted) return;
        summary.textContent = "unavailable";
        notice.hidden = false;
        notice.classList.add("is-error");
        notice.textContent = `Couldn't read the schema: ${(error as Error).message.replace(/^Error:\s*/, "")}`;
        setView(false);
      });
    }, 150); // text still streaming in remounts within this window and never reaches SQLite
    life.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    setView(true);
  }

  return () => {
    life.abort();
    if (frame) cancelAnimationFrame(frame);
    resize?.disconnect();
    root.remove();
  };
}

/** Indexes worth showing: explicit ones and multi-column UNIQUE constraints. Single-column
 * UNIQUE and PRIMARY KEY constraints already show on the column itself. */
function visibleIndexes(table: SchemaTable): SchemaIndex[] {
  return table.indexes.filter(i => i.origin === "c" || i.origin === "u" && i.columns.length > 1);
}

function isOneToOne(table: SchemaTable, fk: SchemaForeignKey): boolean {
  const cols = new Set(fk.from.map(key));
  const pk = table.columns.filter(c => c.pk).map(c => key(c.name));
  if (pk.length && pk.length === cols.size && pk.every(c => cols.has(c))) return true;
  return table.indexes.some(i => i.unique && !i.partial && i.columns.length === cols.size && i.columns.every(c => cols.has(key(c))));
}

function actions(fk: SchemaForeignKey): string {
  const parts = [fk.onDelete !== "NO ACTION" ? `on delete ${fk.onDelete.toLowerCase()}` : "", fk.onUpdate !== "NO ACTION" ? `on update ${fk.onUpdate.toLowerCase()}` : ""].filter(Boolean);
  return parts.length ? ` (${parts.join(", ")})` : "";
}

/**
 * Parents (referenced tables) on the left, the tables that point at them to
 * the right, one column per depth; tables in no relationship flow in rows
 * below. Within a column, tables follow their parents' order to keep lines
 * from crossing.
 */
export function autoLayout(tables: SchemaTable[], sizes: Map<string, { w: number; h: number }>, width: number): Map<string, { x: number; y: number }> {
  const names = new Set(tables.map(t => key(t.name)));
  const parents = new Map(tables.map(t => [key(t.name), [...new Set(t.foreignKeys.map(f => key(f.table)).filter(p => names.has(p) && p !== key(t.name)))]]));
  const linked = new Set<string>();
  for (const [child, ps] of parents) if (ps.length) { linked.add(child); for (const p of ps) linked.add(p); }

  const level = new Map<string, number>();
  const depth = (name: string, visiting: Set<string>): number => {
    const known = level.get(name);
    if (known !== undefined) return known;
    if (visiting.has(name)) return 0; // a cycle: break it here
    visiting.add(name);
    const ps = parents.get(name) ?? [];
    const value = ps.length ? 1 + Math.max(...ps.map(p => depth(p, visiting))) : 0;
    visiting.delete(name);
    level.set(name, value);
    return value;
  };
  const columns: string[][] = [];
  for (const t of tables) {
    const name = key(t.name);
    if (!linked.has(name)) continue;
    (columns[depth(name, new Set())] ??= []).push(name);
  }
  const out = new Map<string, { x: number; y: number }>();
  const rank = new Map<string, number>();
  columns.forEach((column, i) => {
    if (i > 0) {
      const score = (name: string) => { const ps = (parents.get(name) ?? []).filter(p => rank.has(p)); return ps.length ? ps.reduce((s, p) => s + rank.get(p)!, 0) / ps.length : Infinity; };
      column.sort((a, b) => score(a) - score(b));
    }
    column.forEach((name, r) => rank.set(name, r));
  });
  const heights = columns.map(c => c.reduce((h, n) => h + (sizes.get(n)?.h ?? 0), 0) + GAP_Y * Math.max(0, c.length - 1));
  const tallest = Math.max(0, ...heights);
  let x = PAD;
  columns.forEach((column, i) => {
    if (!column?.length) return;
    let y = PAD + (tallest - heights[i]!) / 2;
    const w = Math.max(...column.map(n => sizes.get(n)?.w ?? 0));
    for (const name of column) {
      out.set(name, { x: x + (w - (sizes.get(name)?.w ?? 0)) / 2, y });
      y += (sizes.get(name)?.h ?? 0) + GAP_Y;
    }
    x += w + GAP_X;
  });

  // Unrelated tables: rows that wrap at the visible width (or the related block's width).
  const limit = Math.max(width, x - GAP_X + PAD);
  let rowX = PAD, rowY = linked.size ? PAD + tallest + GAP_Y * 1.5 : PAD, rowH = 0;
  for (const t of tables) {
    const name = key(t.name);
    if (linked.has(name)) continue;
    const s = sizes.get(name) ?? { w: 0, h: 0 };
    if (rowX > PAD && rowX + s.w + PAD > limit) { rowX = PAD; rowY += rowH + GAP_Y; rowH = 0; }
    out.set(name, { x: rowX, y: rowY });
    rowX += s.w + GAP_Y * 1.5;
    rowH = Math.max(rowH, s.h);
  }
  return out;
}
