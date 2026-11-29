/** Plugin-only build into ./dist, the layout every LearnHarness ≥ 0.6.0 loads:
 * <plugins-directory>/enhanced-sql/dist/{manifest.json,main.js,backend.cjs,styles.css,sql-worker.cjs,sql-wasm.wasm}.
 * Cleanup replaces only dist/ and never touches the sibling data/ folder. */
import * as fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = path.join(root, "dist");
try {
  if (fs.lstatSync(output).isSymbolicLink()) throw new Error("Refusing to build into a linked directory.");
  try { fs.lstatSync(path.join(output, "data")); throw new Error("Refusing to build over plugin data. Move it to a safe location first."); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
} catch (error) { if (error.code !== "ENOENT") throw error; }
fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });

const common = { bundle: true, target: "es2022", minify: true, legalComments: "eof", logLevel: "warning", absWorkingDir: root };
await build({ ...common, entryPoints: { main: "src/main.ts" }, outdir: output, format: "esm", platform: "browser" });
await build({ ...common, entryPoints: ["src/backend.ts"], outfile: path.join(output, "backend.cjs"), format: "cjs", platform: "node" });
await build({ ...common, entryPoints: ["src/sql/worker.ts"], outfile: path.join(output, "sql-worker.cjs"), format: "cjs", platform: "node" });
const wasm = path.join(path.dirname(createRequire(import.meta.url).resolve("sql.js")), "sql-wasm.wasm");
for (const [from, to] of [["manifest.json", "manifest.json"], ["src/styles.css", "styles.css"], ["README.md", "README.md"], ["LICENSE", "LICENSE"], [wasm, "sql-wasm.wasm"]]) {
  fs.copyFileSync(path.isAbsolute(from) ? from : path.join(root, from), path.join(output, to));
}
const sizes = fs.readdirSync(output).map(name => `${name} ${fs.statSync(path.join(output, name)).size}B`);
console.log(`Built ${output}: ${sizes.join(", ")}`);
