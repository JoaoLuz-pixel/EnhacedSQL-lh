import * as path from "node:path";
import { Worker } from "node:worker_threads";
import { LIMITS, type RunRequest, type RunResponse, type SchemaResponse } from "../shared.ts";

/** Check a frontend request's shape and size before it reaches SQLite. */
export function readRunRequest(input: unknown): RunRequest {
  const value = input as { setup?: unknown; statements?: unknown } | null;
  if (!value || typeof value !== "object") throw new Error("Nothing to run.");
  const setup = value.setup === null || value.setup === undefined ? null : value.setup;
  if (setup !== null && typeof setup !== "string") throw new Error("The setup must be SQL text.");
  if (!Array.isArray(value.statements) || !value.statements.every(s => typeof s === "string")) throw new Error("The statements must be SQL text.");
  const statements = value.statements as string[];
  if (statements.length === 0) throw new Error("There is no statement to run.");
  if (statements.length > LIMITS.statements) throw new Error(`At most ${LIMITS.statements} statements can run at once.`);
  const size = (setup?.length ?? 0) + statements.reduce((sum, s) => sum + s.length, 0);
  if (size > LIMITS.input) throw new Error("The SQL is too long to run.");
  return { setup, statements };
}

/** Check a schema request: the setup SQL whose tables are described. */
export function readSchemaRequest(input: unknown): string {
  const setup = (input as { setup?: unknown } | null)?.setup;
  if (typeof setup !== "string") throw new Error("The setup must be SQL text.");
  if (setup.length > LIMITS.input) throw new Error("The setup is too long to read.");
  return setup;
}

type Job = { request: RunRequest } | { schema: string };

/**
 * One warm worker thread; runs are queued one at a time. A run that passes the
 * time limit terminates the worker (the next run starts a new one).
 */
export function createRunner(options: { directory: string; timeoutMs?: number }) {
  const workerPath = path.join(options.directory, "sql-worker.cjs");
  const wasmPath = path.join(options.directory, "sql-wasm.wasm");
  const timeoutMs = options.timeoutMs ?? LIMITS.timeoutMs;
  let worker: Worker | null = null;
  let nextId = 1;
  let queue: Promise<unknown> = Promise.resolve();
  let closed = false;
  const pending = new Map<number, { resolve(r: unknown): void; reject(e: Error): void }>();

  const failAll = (error: Error) => { for (const p of pending.values()) p.reject(error); pending.clear(); };
  function spawn(): Worker {
    const w = new Worker(workerPath, { workerData: { wasmPath }, resourceLimits: { maxOldGenerationSizeMb: 256 } });
    w.unref();
    w.on("message", (message: { id: number; response?: unknown; error?: string }) => {
      const p = pending.get(message.id);
      if (!p) return;
      pending.delete(message.id);
      if (message.response) p.resolve(message.response);
      else p.reject(new Error(message.error ?? "The SQL engine failed."));
    });
    // Only the current worker's failure affects pending runs: a worker retired
    // after a time limit exits later, when a new worker may already be running.
    w.on("error", error => { if (worker !== w) return; worker = null; failAll(error); });
    w.on("exit", () => { if (worker !== w) return; worker = null; failAll(new Error("The SQL engine stopped.")); });
    return w;
  }

  function runNow<T>(job: Job, timedOut: T): Promise<T> {
    if (closed) return Promise.reject(new Error("The plugin is shutting down."));
    const w = worker ??= spawn();
    const id = nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        if (worker === w) worker = null;
        void w.terminate();
        resolve(timedOut);
      }, timeoutMs);
      pending.set(id, {
        resolve: r => { clearTimeout(timer); resolve(r as T); },
        reject: e => { clearTimeout(timer); reject(e); },
      });
      w.postMessage({ id, ...job });
    });
  }
  function enqueue<T>(job: Job, timedOut: T): Promise<T> {
    const result = queue.then(() => runNow(job, timedOut));
    queue = result.catch(() => undefined);
    return result;
  }
  const stopped = `Stopped after ${timeoutMs / 1000} s`;

  return {
    run(request: RunRequest): Promise<RunResponse> {
      return enqueue<RunResponse>({ request }, { error: `${stopped}: the query took too long.`, results: [], ms: timeoutMs });
    },
    /** Build the setup on a fresh database and describe its tables, keys and indexes. */
    schema(setup: string): Promise<SchemaResponse> {
      return enqueue<SchemaResponse>({ schema: setup }, { tables: [], error: `${stopped}: the setup took too long.` });
    },
    close() {
      closed = true;
      const w = worker;
      worker = null;
      failAll(new Error("The plugin is shutting down."));
      void w?.terminate();
    },
  };
}
