import type { PluginBackendContext } from "learnharness-plugin-api";
import { OP_RUN, SETUP_FENCE } from "./shared.ts";
import { createRunner, readRunRequest } from "./sql/runner.ts";
import { OP_INSTALL, OP_RELEASES } from "./update/shared.ts";
import { createUpdater, DEFAULT_REPOSITORY, githubRepository, readAppVersion } from "./update/updater.ts";

/**
 * Additive teacher/practice guidance so SQL questions carry their database
 * setup in a fence this plugin can find. Coding Questions' own payload and
 * tests are unchanged.
 */
export const instructions = `When a coding_question or coding_problem has language SQL, the learner can run their SQL against an embedded SQLite database and see the result tables. To give the query data, put the complete SQLite setup for the exercise (CREATE TABLE and INSERT statements) in a fenced code block with the language "${SETUP_FENCE}" inside the question or problem statement text, for example:\n\n\`\`\`${SETUP_FENCE}\nCREATE TABLE employees (id INTEGER PRIMARY KEY, name TEXT NOT NULL, salary REAL);\nINSERT INTO employees VALUES (1, 'Ana', 3200), (2, 'Bruno', 2800);\n\`\`\`\n\nThe learner sees this block. Each run starts from a fresh database built from it. Use SQLite syntax for the setup and expect SQLite behaviour from the learner's queries. Keep the data small (a few dozen rows at most). The ${SETUP_FENCE} block is only for the learner's runs; the question's tests still need to set up their own data.`;

/**
 * Uses only API present since LearnHarness 0.6.0: additive instructions and
 * the frontend call bridge. SQL runs in a worker thread on a fresh in-memory
 * SQLite database per run; nothing is written to disk. The only network and
 * file access is the version switcher in the plugin's settings, when the
 * learner asks for it there.
 */
export function activate(ctx: PluginBackendContext): () => void {
  const runner = createRunner({ directory: ctx.directory });
  const unregisterInstructions = ctx.registerInstructions({ agents: ["teacher", "practice"], text: instructions });
  const unregisterRun = ctx.handle(OP_RUN, input => runner.run(readRunRequest(input)));
  const updater = createUpdater({
    directory: ctx.directory,
    currentVersion: ctx.manifest.version,
    repository: githubRepository((ctx.manifest as { repository?: unknown }).repository) ?? DEFAULT_REPOSITORY,
    appVersion: readAppVersion(),
  });
  const unregisterReleases = ctx.handle(OP_RELEASES, input => updater.list((input as { force?: unknown } | null)?.force === true));
  const unregisterInstall = ctx.handle(OP_INSTALL, input => updater.install(input));
  return () => {
    unregisterInstall();
    unregisterReleases();
    unregisterRun();
    unregisterInstructions();
    runner.close();
  };
}
