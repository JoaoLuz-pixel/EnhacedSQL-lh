/**
 * Read-only access to the CodeMirror 6 editor that Coding Questions mounts.
 * The editor belongs to another plugin's bundle, so its classes can't be
 * imported; CodeMirror stores its view on the content element (`cmTile` in
 * current releases, `cmView` in older ones), which is what its own
 * EditorView.findFromDOM reads. Only plain reads are used: the document, the
 * selection and DOM positions. This plugin never edits the learner's code.
 */
export interface EditorReader {
  readonly content: HTMLElement;
  text(): string;
  selection(): { from: number; to: number; head: number };
  /** A DOM range for [from, to] in the rendered document, when it is rendered. */
  range(from: number, to: number): Range | null;
  focus(): void;
}

interface CmViewLike {
  state: { doc: { toString(): string; length: number }; selection: { main: { from: number; to: number; head: number } } };
  domAtPos(pos: number): { node: Node; offset: number };
  focus(): void;
}

function viewOf(content: Element): CmViewLike | null {
  const holder = content as unknown as { cmTile?: { root?: { view?: unknown } }; cmView?: { rootView?: { view?: unknown } } };
  const view = (holder.cmTile?.root?.view ?? holder.cmView?.rootView?.view) as Partial<CmViewLike> | undefined;
  if (!view || typeof view.domAtPos !== "function" || typeof view.state?.doc?.toString !== "function" || !view.state.selection?.main) return null;
  return view as CmViewLike;
}

export function findEditor(frame: Element): EditorReader | null {
  const content = frame.querySelector<HTMLElement>(".cm-content");
  if (!content) return null;
  const read = () => viewOf(content);
  if (!read()) return null;
  return {
    content,
    text: () => read()?.state.doc.toString() ?? content.textContent ?? "",
    selection() {
      const main = read()?.state.selection.main;
      return main ? { from: main.from, to: main.to, head: main.head } : { from: 0, to: 0, head: 0 };
    },
    range(from, to) {
      const view = read();
      if (!view) return null;
      try {
        const length = view.state.doc.length;
        const a = view.domAtPos(Math.max(0, Math.min(from, length)));
        const b = view.domAtPos(Math.max(0, Math.min(to, length)));
        if (!content.contains(a.node) || !content.contains(b.node)) return null;
        const range = content.ownerDocument.createRange();
        range.setStart(a.node, a.offset);
        range.setEnd(b.node, b.offset);
        return range;
      } catch { return null; }
    },
    focus() { try { read()?.focus(); } catch { /* editor gone */ } },
  };
}
