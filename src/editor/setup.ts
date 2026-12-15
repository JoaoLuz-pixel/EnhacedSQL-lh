import type { PluginCodeBlockProps } from "learnharness-plugin-api";
import { mountSchema } from "../schema/diagram.ts";
import { SETUP_FENCE } from "../shared.ts";

type Call = <T>(operation: string, input?: unknown) => Promise<T>;

/**
 * The teacher's database setup lives in a ```sql-setup fence in the question
 * or problem statement. Where plugin fences run, this plugin renders it; where
 * the host renders Markdown without plugin fences (Coding Questions' prompt,
 * saved questions in answered cards), the host's own code block carries
 * data-language="sql-setup". Either way the learner sees a schema diagram,
 * not the CREATE TABLE text (which stays one click away).
 */
const sources = new WeakMap<Element, string>();
const MARK = "data-enhanced-sql-setup";

export function tableCount(sql: string): number {
  return (sql.match(/\bCREATE\s+(?:TEMP(?:ORARY)?\s+)?(?:VIRTUAL\s+)?TABLE\b/gi) ?? []).length;
}

export function setupBlockRenderer(call: Call) {
  return (container: HTMLElement, block: PluginCodeBlockProps): () => void => {
    const root = container.ownerDocument.createElement("div");
    root.className = "lh-esql-setup";
    root.setAttribute(MARK, "");
    sources.set(root, block.source);
    container.append(root);
    const dispose = mountSchema(root, block.source, call, { incomplete: block.incomplete });
    return () => { dispose(); sources.delete(root); root.remove(); };
  };
}

/** Marks a host code block whose place the diagram took; CSS hides it, findSetup still reads it. */
const REPLACED = "data-enhanced-sql-replaced";
const HOST_SELECTOR = `[data-language="${SETUP_FENCE}"][data-streamdown="code-block-body"], code.language-${SETUP_FENCE}`;

/**
 * Show a diagram in place of every sql-setup code block the host rendered
 * itself. The host block stays in the page (hidden), so the host keeps owning
 * its DOM and findSetup reads the setup from it as before.
 */
export function replaceHostSetupBlocks(doc: Document, call: Call, signal: AbortSignal): () => void {
  const shown = new Map<Element, { source: string; root: HTMLElement; dispose(): void }>();
  let scheduled = 0;
  const scan = () => {
    scheduled = 0;
    if (signal.aborted) return;
    for (const [wrapper, entry] of shown) if (!wrapper.isConnected || !entry.root.isConnected) { shown.delete(wrapper); entry.dispose(); }
    for (const block of doc.querySelectorAll(HOST_SELECTOR)) {
      if (block.closest(`[${MARK}], .lh-esql-setup`)) continue;
      const wrapper = block.closest('[data-streamdown="code-block"]') ?? block.closest("pre") ?? block;
      const source = sourceOf(block);
      const entry = shown.get(wrapper);
      if (entry?.source === source) continue;
      entry?.dispose();
      wrapper.setAttribute(REPLACED, "");
      const root = doc.createElement("div");
      root.className = "lh-esql-setup";
      wrapper.after(root);
      // A block still streaming in remounts on every change; mountSchema waits briefly before reading.
      const dispose = mountSchema(root, source, call);
      shown.set(wrapper, { source, root, dispose: () => { dispose(); root.remove(); } });
    }
  };
  const schedule = () => { if (!scheduled && !signal.aborted) scheduled = requestAnimationFrame(scan); };
  const observer = new MutationObserver(schedule);
  observer.observe(doc.body, { childList: true, subtree: true, characterData: true });
  scan();
  const dispose = () => {
    observer.disconnect();
    if (scheduled) cancelAnimationFrame(scheduled);
    for (const [wrapper, entry] of shown) { entry.dispose(); wrapper.removeAttribute(REPLACED); }
    shown.clear();
  };
  signal.addEventListener("abort", dispose, { once: true });
  return dispose;
}

function sourceOf(el: Element): string {
  const own = sources.get(el);
  if (own !== undefined) return own;
  // Host code block: one span per line inside pre > code; line numbers are CSS counters.
  const code = el.querySelector("code") ?? el;
  const lines = [...code.children].filter(child => child.tagName === "SPAN");
  return lines.length ? lines.map(line => line.textContent ?? "").join("\n") : code.textContent ?? "";
}

const SELECTOR = `[${MARK}], [data-language="${SETUP_FENCE}"][data-streamdown="code-block-body"], code.language-${SETUP_FENCE}`;

function blocksIn(scope: Element): Element[] {
  // Keep only the outermost match, so one block is never read twice.
  return [...scope.querySelectorAll(SELECTOR)].filter(el => !el.parentElement?.closest(SELECTOR));
}

const precedes = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

/** The card whose statement belongs to this editor, using the host's stable test ids. */
function scopeFor(frame: Element): Element | null {
  const question = frame.closest('[data-testid="plugin-question-dock"], [data-testid="plugin-question-answered"]');
  if (question) return question;
  const problem = frame.closest('[data-testid="problem-card"]');
  if (problem) return problem;
  const practice = frame.closest('[data-testid="plugin-problem-dock"], [data-testid="plugin-problem-submitted"]');
  if (practice) {
    // The practice statement is its own card earlier in the transcript.
    const cards = [...frame.ownerDocument.querySelectorAll('[data-testid="problem-card"]')].filter(card => precedes(card, practice));
    return cards.at(-1) ?? null;
  }
  return null;
}

export interface FoundSetup { sql: string; tables: number; blocks: number }

/** Every setup block in this editor's question or problem, joined in page order. */
export function findSetup(frame: Element): FoundSetup | null {
  const scope = scopeFor(frame);
  if (!scope) return null;
  const blocks = blocksIn(scope).filter(block => !frame.contains(block));
  if (!blocks.length) return null;
  const sql = blocks.map(sourceOf).filter(s => /\S/.test(s)).join("\n;\n");
  return sql ? { sql, tables: tableCount(sql), blocks: blocks.length } : null;
}
