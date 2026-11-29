/** Run tests/browser/run.cjs in Electron against the built dist/ and the REAL
 * Coding Questions editor, bundled from a LearnHarness checkout's source.
 *   npm run build && npm run test:browser [-- screenshot-dir]
 * The checkout comes from $LEARNHARNESS (default ../learnharness) and needs its
 * plugins/coding-questions dependencies installed; Electron comes from $ELECTRON
 * or that checkout's node_modules. This project installs neither. */
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const checkout = path.resolve(process.env.LEARNHARNESS ?? path.join(root, "..", "learnharness"));
const coding = path.join(checkout, "plugins", "coding-questions");
if (!fs.existsSync(path.join(coding, "src", "editor.ts")) || !fs.existsSync(path.join(coding, "node_modules", "@codemirror"))) {
  console.error(`Coding Questions source with node_modules not found at ${coding}. Set LEARNHARNESS=/path/to/learnharness.`);
  process.exit(1);
}
let electron = process.env.ELECTRON;
if (!electron) { try { electron = createRequire(path.join(checkout, "package.json"))("electron"); } catch { /* reported below */ } }
if (!electron || !fs.existsSync(electron)) { console.error("Electron not found. Set ELECTRON=/path/to/electron."); process.exit(1); }
if (!fs.existsSync(path.join(root, "dist", "main.js"))) { console.error("Run npm run build first."); process.exit(1); }

// The host's own Coding Questions editor, unchanged, as a browser module.
const cache = path.join(root, "tests", "browser", ".cache");
fs.mkdirSync(cache, { recursive: true });
await build({
  entryPoints: [path.join(coding, "src", "editor.ts")], bundle: true, format: "esm", platform: "browser", target: "es2022",
  outfile: path.join(cache, "coding-editor.js"), absWorkingDir: coding, logLevel: "warning",
});
// This plugin's release-notes renderer on its own, to test its fallback paths directly.
await build({ entryPoints: [path.join(root, "src", "ui", "markdown.ts")], bundle: true, format: "esm", platform: "browser", target: "es2022", outfile: path.join(cache, "notes.js"), logLevel: "warning" });
fs.copyFileSync(path.join(coding, "src", "styles.css"), path.join(cache, "coding-styles.css"));

const result = spawnSync(electron, [path.join(root, "tests", "browser", "run.cjs"), ...process.argv.slice(2)], { cwd: root, encoding: "utf8" });
const output = `${result.stdout}\n${result.stderr}`.split("\n").filter(line => line.trim() && !/^\[\d+:\d+\/|dbus|Fontconfig|libva|GPU|viz_main/.test(line));
console.log(output.join("\n"));
process.exit(result.status ?? 1);
