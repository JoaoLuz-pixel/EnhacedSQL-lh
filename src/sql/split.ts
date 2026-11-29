/**
 * Split SQL text into statements the way a database console does: on `;`,
 * except inside strings, quoted identifiers, comments and trigger bodies
 * (CREATE TRIGGER … BEGIN … END, where CASE … END nests). Offsets are UTF-16
 * positions in the original text, so they line up with the editor's document.
 */
export interface SqlStatement {
  /** First character of the statement (after leading whitespace/comments). */
  from: number;
  /** One past the last character, including the terminating `;` when present. */
  to: number;
  /** The statement text, without the terminating `;`. */
  text: string;
}

const WORD = /[A-Za-z_]/;
const WORD_CHAR = /[A-Za-z0-9_$]/;

export function splitStatements(source: string): SqlStatement[] {
  const out: SqlStatement[] = [];
  const n = source.length;
  let start = -1; // first meaningful character of the current statement
  let i = 0;
  // Trigger handling: the first words of the statement, and BEGIN/CASE … END depth.
  let words: string[] = [];
  let trigger = false;
  let depth = 0;

  const finish = (end: number, terminated: boolean) => {
    if (start >= 0) {
      let last = end;
      while (last > start && /\s/.test(source[last - 1]!)) last--;
      out.push({ from: start, to: terminated ? end + 1 : last, text: source.slice(start, last) });
    }
    start = -1;
    words = [];
    trigger = false;
    depth = 0;
  };

  while (i < n) {
    const c = source[i]!;
    const next = source[i + 1];
    if (c === "-" && next === "-") { // line comment
      while (i < n && source[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && next === "*") { // block comment
      const close = source.indexOf("*/", i + 2);
      i = close < 0 ? n : close + 2;
      continue;
    }
    if (/\s/.test(c)) { i++; continue; }
    if (c === ";" && start < 0) { i++; continue; } // empty statement
    if (start < 0) start = i;
    if (c === "'" || c === '"' || c === "`") { // string or quoted identifier; doubled quote escapes
      i++;
      while (i < n) {
        if (source[i] === c) { if (source[i + 1] === c) { i += 2; continue; } i++; break; }
        i++;
      }
      continue;
    }
    if (c === "[") { // SQL Server / SQLite bracketed identifier
      const close = source.indexOf("]", i + 1);
      i = close < 0 ? n : close + 1;
      continue;
    }
    if (WORD.test(c)) {
      let j = i + 1;
      while (j < n && WORD_CHAR.test(source[j]!)) j++;
      const word = source.slice(i, j).toUpperCase();
      if (words.length < 6) {
        words.push(word);
        // CREATE [TEMP|TEMPORARY] TRIGGER …
        if (words[0] === "CREATE" && word === "TRIGGER") trigger = true;
      }
      if (trigger) {
        if (word === "BEGIN" || (depth > 0 && word === "CASE")) depth++;
        else if (word === "END" && depth > 0) depth--;
      }
      i = j;
      continue;
    }
    if (c === ";") {
      if (trigger && depth > 0) { i++; continue; }
      finish(i, true);
      i++;
      continue;
    }
    i++;
  }
  finish(n, false);
  return out;
}

/**
 * The statement a "run current" acts on for a caret position, like DataGrip:
 * the statement containing the caret; else the one that ends on the caret's
 * line before it; else the next one; else the last one.
 */
export function statementAt(source: string, statements: readonly SqlStatement[], caret: number): SqlStatement | undefined {
  if (!statements.length) return undefined;
  const inside = statements.find(s => caret >= s.from && caret <= s.to);
  if (inside) return inside;
  const lineStart = source.lastIndexOf("\n", caret - 1) + 1;
  const before = [...statements].reverse().find(s => s.to <= caret);
  if (before && before.to >= lineStart) return before;
  return statements.find(s => s.from >= caret) ?? before;
}
