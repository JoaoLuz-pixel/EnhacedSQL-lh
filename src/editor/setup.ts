import type { PluginCodeBlockProps } from "learnharness-plugin-api";
import { SETUP_FENCE } from "../shared.ts";

/**
 * The teacher's database setup lives in a ```sql-setup fence in the question
 * or problem statement. Where plugin fences run, this plugin renders it; where
 * the host renders Markdown without plugin fences (saved questions in answered
 * cards), the host's own code block carries data-language="sql-setup".
 */
const sources = new WeakMap<Element, string>();
const MARK = "data-enhanced-sql-setup";

export function tableCount(sql: string): number {
  return (sql.match(/\bCREATE\s+(?:TEMP(?:ORARY)?\s+)?(?:VIRTUAL\s+)?TABLE\b/gi) ?? []).length;
}

export function mountSetupBlock(container: HTMLElement, block: PluginCodeBlockProps): () => void {
  const doc = container.ownerDocument;
  const root = doc.createElement("div");
  root.className = "lh-esql-setup";
  root.setAttribute(MARK, "");
  sources.set(root, block.source);
  const details = doc.createElement("details");
  const summary = doc.createElement("summary");
  const tables = tableCount(block.source);
  summary.textContent = `Database setup${tables ? ` · ${tables} table${tables === 1 ? "" : "s"}` : ""}`;
  const pre = doc.createElement("pre");
  pre.className = "lh-esql-setup__code";
  pre.textContent = block.source;
  details.append(summary, pre);
  root.append(details);
  container.append(root);
  return () => { sources.delete(root); root.remove(); };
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
