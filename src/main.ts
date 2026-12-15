import type { PluginFrontendContext } from "learnharness-plugin-api";
import { attachToSqlEditors } from "./editor/attach.ts";
import { replaceHostSetupBlocks, setupBlockRenderer } from "./editor/setup.ts";
import { SETUP_FENCE } from "./shared.ts";
import { mountReleaseSettings } from "./ui/settings.ts";

/**
 * Everything used here exists since LearnHarness 0.6.0, upstream and forks
 * alike; each registration is still feature-checked so a host without one
 * keeps the rest working.
 */
export function activate(ctx: PluginFrontendContext): () => void {
  const cleanups: (() => void)[] = [];
  const life = new AbortController();
  cleanups.push(() => life.abort());

  const call = <T,>(op: string, input?: unknown) => ctx.call<T>(op, input);

  // Learners see the teacher's setup as a schema diagram (tables, keys, indexes, relationships).
  if (typeof ctx.registerCodeBlock === "function") {
    try { cleanups.push(ctx.registerCodeBlock({ language: SETUP_FENCE, mount: setupBlockRenderer(call) })); }
    catch (error) { console.warn("[enhanced-sql] sql-setup blocks keep the default code look:", error); }
  }
  // Where the host renders the fence itself (Coding Questions' prompt, answered cards), too.
  replaceHostSetupBlocks(document, call, life.signal);

  // Run controls and results under every SQL editor from Coding Questions.
  attachToSqlEditors(document, call, life.signal);

  // Settings → Enhanced SQL: installed version, updates, downgrades and release notes.
  if (typeof ctx.registerSettings === "function") {
    cleanups.push(ctx.registerSettings((container: HTMLElement, signal: AbortSignal) =>
      mountReleaseSettings(container, signal, call, ctx.manifest.version, ctx.ui)));
  }

  return () => { for (const cleanup of cleanups.splice(0).reverse()) { try { cleanup(); } catch { /* keep releasing */ } } };
}
