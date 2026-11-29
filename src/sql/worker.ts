/**
 * Worker thread body (dist/sql-worker.cjs). SQLite runs here, off the app's
 * server thread, so a runaway query can be stopped by terminating the worker.
 */
import { readFileSync } from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import initSqlJs from "sql.js";
import type { RunRequest } from "../shared.ts";
import { runOnFreshDatabase } from "./engine.ts";

const { wasmPath } = workerData as { wasmPath: string };
const ready = initSqlJs({ wasmBinary: new Uint8Array(readFileSync(wasmPath)).buffer as ArrayBuffer });

parentPort!.on("message", async (message: { id: number; request: RunRequest }) => {
  try {
    const SQL = await ready;
    parentPort!.postMessage({ id: message.id, response: runOnFreshDatabase(SQL, message.request) });
  } catch (error) {
    parentPort!.postMessage({ id: message.id, error: error instanceof Error ? error.message : String(error) });
  }
});
