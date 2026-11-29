import { Marked } from "marked";

/**
 * Release notes are Markdown and must always be shown rendered. The host's
 * own Markdown widget (ctx.ui.mountMarkdown) is used first, so notes look like
 * the rest of the app; this bundled renderer is the fallback for any host
 * where that widget is missing or fails. Raw HTML in the notes is shown as
 * text, and only http(s)/mailto links and https images are kept.
 */
const escape = (text: string) => text.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const safeUrl = (href: string, schemes: RegExp) => { try { return schemes.test(new URL(href).protocol) ? href : null; } catch { return null; } };

const marked = new Marked({
  gfm: true,
  breaks: false,
  renderer: {
    html({ text }) { return escape(text); },
    link({ href, title, tokens }) {
      const inner = this.parser.parseInline(tokens);
      const url = safeUrl(href, /^(?:https?|mailto):$/);
      if (!url) return inner;
      return `<a href="${escape(url)}"${title ? ` title="${escape(title)}"` : ""} target="_blank" rel="noopener noreferrer">${inner}</a>`;
    },
    image({ href, title, text }) {
      const url = safeUrl(href, /^https:$/);
      return url ? `<img src="${escape(url)}" alt="${escape(text)}"${title ? ` title="${escape(title)}"` : ""} loading="lazy">` : escape(text);
    },
  },
});

export function renderMarkdownFallback(container: HTMLElement, markdown: string): void {
  const body = container.ownerDocument.createElement("div");
  body.className = "lh-esql-markdown";
  body.innerHTML = marked.parse(markdown, { async: false });
  container.append(body);
}

type MountMarkdown = (container: HTMLElement, props: { text: string }, options: { signal: AbortSignal }) => { dispose(): void };

/** Render Markdown with the host widget when it works, else the bundled renderer. */
export function mountReleaseNotes(container: HTMLElement, markdown: string, signal: AbortSignal, mountMarkdown?: MountMarkdown): () => void {
  if (mountMarkdown) {
    try {
      const handle = mountMarkdown(container, { text: markdown }, { signal });
      // The host renders asynchronously; if nothing appears, use the bundled renderer.
      let replaced = false;
      const check = setTimeout(() => {
        if (signal.aborted || container.textContent?.trim() || !/\S/.test(markdown)) return;
        try { handle.dispose(); } catch { /* already gone */ }
        replaced = true;
        container.replaceChildren();
        renderMarkdownFallback(container, markdown);
      }, 2000);
      return () => {
        clearTimeout(check);
        if (replaced) container.replaceChildren();
        else try { handle.dispose(); } catch { /* already gone */ }
      };
    } catch { container.replaceChildren(); /* fall through to the bundled renderer */ }
  }
  renderMarkdownFallback(container, markdown);
  return () => container.replaceChildren();
}
