/**
 * Shows which SQL will run, using the CSS Custom Highlight API: it paints
 * ranges without changing the editor's DOM, which CodeMirror owns and would
 * redraw. Browsers without the API simply show no highlight.
 */
const NAME = "enhanced-sql-run";

interface HighlightRegistry { set(name: string, value: unknown): void; delete(name: string): void; get(name: string): unknown }
type HighlightCtor = new (...ranges: Range[]) => unknown;

function registry(): { highlights: HighlightRegistry; Highlight: HighlightCtor } | null {
  const css = (globalThis as { CSS?: { highlights?: HighlightRegistry } }).CSS;
  const Highlight = (globalThis as { Highlight?: HighlightCtor }).Highlight;
  return css?.highlights && Highlight ? { highlights: css.highlights, Highlight } : null;
}

let owner: object | null = null;

/** Paint the ranges, replacing any other highlight; `token` identifies the caller. */
export function showRanges(token: object, ranges: readonly Range[]): void {
  const api = registry();
  if (!api) return;
  owner = token;
  if (ranges.length) api.highlights.set(NAME, new api.Highlight(...ranges));
  else api.highlights.delete(NAME);
}

/** Clear the highlight if `token` still owns it. */
export function clearRanges(token: object): void {
  if (owner !== token) return;
  owner = null;
  registry()?.highlights.delete(NAME);
}

export const supportsHighlight = () => registry() !== null;
