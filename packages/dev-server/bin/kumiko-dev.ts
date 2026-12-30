#!/usr/bin/env bun
// kumiko-dev: wrapper script for sample dev scripts. Spawns the given
// server entry and respawns it automatically.
//
// Restart policy:
//   - exit 75 (EX_TEMPFAIL, raised by the dev-server on a schema change
//     because Bun's module cache forces a process restart): respawn
//     immediately without counting towards the crash loop. This is expected.
//   - any other non-zero exit: respawn with a short backoff, guarded by
//     createCrashTracker. Prevents an endless loop on a syntactically broken
//     bin/main.ts while keeping the "live edit" feel: a code error in one
//     feature does not kill the whole bun dev session. After an edit the
//     wrapper then waits for the next save instead of exiting.
//   - killed by a signal (SIGINT/SIGTERM): follow the caller, exit 0.
//
// Usage: `kumiko-dev src/app/server.ts` in package.json:
//
//   "scripts": { "dev": "kumiko-dev src/app/server.ts" }

import { spawn } from "node:child_process";
import { existsSync, type FSWatcher, watch } from "node:fs";
import { normalize, sep } from "node:path";
import process from "node:process";
import { createCrashTracker } from "@cosmicdrift/kumiko-dev-server/cli";

const SCHEMA_RESTART_EXIT_CODE = 75;
const MAX_CRASHES = 5;
const CRASH_WINDOW_MS = 10_000;
const CRASH_BACKOFF_MS = 500;

const USAGE = "Usage: kumiko-dev <server-entry.ts> [server args...]\n";
const entry = process.argv[2];
if (entry === "--help" || entry === "-h") {
  process.stdout.write(USAGE);
  process.exit(0);
}
if (entry === undefined || entry === "") {
  process.stderr.write(USAGE);
  process.exit(2);
}

// Pass the remaining args (e.g. --port 4175) through to the server.
const passthroughArgs = process.argv.slice(3);

// The server is a new process and reloads the env files, so flags such as --preload
// or --env-file must reach it too, not only this wrapper.
const bunPath = process.argv[0] ?? "bun";

const newCrashTracker = () =>
  createCrashTracker({ maxCrashes: MAX_CRASHES, windowMs: CRASH_WINDOW_MS });
let crashTracker = newCrashTracker();
// Only a server that restarted on an edit was running before: its crash is most likely a typo
// the next save fixes. A server that never came up still exits, so CI does not hang.
let restartedOnEdit = false;

function respawnOnNextEdit(): readonly string[] {
  const entryRoot = normalize(entry).split(sep)[0] ?? "src";
  const dirs = [...new Set([entryRoot, "src"])].filter((dir) => existsSync(dir));
  const watchers: FSWatcher[] = [];
  let respawned = false;
  const respawn = (): void => {
    // skip: one save raises several events
    if (respawned) return;
    respawned = true;
    for (const watcher of watchers) watcher.close();
    crashTracker = newCrashTracker();
    process.stdout.write("[kumiko-dev] file changed, starting again…\n");
    spawnServer();
  };
  for (const dir of dirs) watchers.push(watch(dir, { recursive: true }, respawn));
  return dirs;
}

const spawnServer = (): void => {
  const child = spawn(bunPath, [...process.execArgv, entry, ...passthroughArgs], {
    stdio: "inherit",
    // Error responses carry cause details only under an explicit development/test NODE_ENV,
    // so a local dev run without one would hide them.
    env: { ...process.env, NODE_ENV: process.env["NODE_ENV"] ?? "development" },
  });

  child.on("exit", (code, signal) => {
    if (signal !== null) {
      // Signal-killed (e.g. SIGINT): the caller wanted out → so do we.
      process.exit(0);
      return;
    }
    if (code === SCHEMA_RESTART_EXIT_CODE) {
      restartedOnEdit = true;
      process.stdout.write("[kumiko-dev] respawn after schema change…\n");
      spawnServer();
      return;
    }
    if (code === 0) {
      process.exit(0);
      return;
    }
    // Non-zero exit without a schema change: code error or transient
    // crash. Respawn with backoff + crash-loop protection.
    const now = Date.now();
    const allowed = crashTracker.noteCrash(now);
    if (!allowed && restartedOnEdit) {
      const watchedDirs = respawnOnNextEdit();
      process.stderr.write(
        `[kumiko-dev] ${MAX_CRASHES} crashes in ${CRASH_WINDOW_MS / 1000}s — fix the error above; ` +
          `the server starts again when a file in ${watchedDirs.join(" or ")} is saved.\n`,
      );
      return;
    }
    if (!allowed) {
      process.stderr.write(
        `[kumiko-dev] ${MAX_CRASHES} crashes in ${CRASH_WINDOW_MS / 1000}s — giving up (exit ${code}). ` +
          "Fix the error above and start the dev server again.\n",
      );
      process.exit(code);
      return;
    }
    process.stderr.write(
      `[kumiko-dev] server exited with code ${code} — respawn in ${CRASH_BACKOFF_MS}ms ` +
        `(${crashTracker.crashCountInWindow(now)}/${MAX_CRASHES} in window)\n`,
    );
    setTimeout(spawnServer, CRASH_BACKOFF_MS);
  });
};

spawnServer();
