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
//     bin/main.ts while keeping the "live edit" feel.
//   - a crash right after an edit: most likely a typo, so the wrapper waits
//     for the next save instead of running the same error again.
//   - killed by a signal (SIGINT/SIGTERM): follow the caller, exit 0.
//
// Usage: `kumiko-dev src/app/server.ts` in package.json:
//
//   "scripts": { "dev": "kumiko-dev src/app/server.ts" }

import { spawn } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, normalize, sep } from "node:path";
import process from "node:process";
import { createCrashTracker } from "@cosmicdrift/kumiko-dev-server/cli";

const SCHEMA_RESTART_EXIT_CODE = 75;
const MAX_CRASHES = 5;
const CRASH_WINDOW_MS = 10_000;
const CRASH_BACKOFF_MS = 500;
const EDIT_POLL_MS = 300;

const USAGE = "Usage: kumiko-dev <server-entry.ts> [server args...]\n";
const entry = process.argv[2];
if (entry === "--help" || entry === "-h") {
  process.stdout.write(USAGE);
  process.exit(0);
}
const isMissingOrFlag = entry === undefined || entry === "" || entry.startsWith("-");
if (isMissingOrFlag) {
  process.stderr.write(USAGE);
  process.exit(2);
}

// Pass the remaining args (e.g. --port 4175) through to the server.
const passthroughArgs = process.argv.slice(3);

// The server is a new process and reloads the env files, so flags such as --preload
// or --env-file must reach it too, not only this wrapper.
const bunPath = process.argv[0] ?? "bun";

const crashTracker = createCrashTracker({ maxCrashes: MAX_CRASHES, windowMs: CRASH_WINDOW_MS });

function editRoots(): readonly string[] {
  const entryRoot = normalize(entry).split(sep)[0] ?? "src";
  return [...new Set([entryRoot, "src"])].filter((root) => existsSync(root));
}

function newestChange(roots: readonly string[]): number {
  const paths = roots.flatMap((root) => [
    root,
    ...(statSync(root, { throwIfNoEntry: false })?.isDirectory()
      ? readdirSync(root, { recursive: true, encoding: "utf8" }).map((name) => join(root, name))
      : []),
  ]);
  const savedAt = paths.map((path) => {
    // A file may vanish between listing and stat, e.g. an editor's swap file.
    const stat = statSync(path, { throwIfNoEntry: false });
    // Folders do not count: the dev server itself creates and removes a probe folder at boot.
    return stat?.isFile() ? stat.mtimeMs : 0;
  });
  return Math.max(0, ...savedAt);
}

// Compares file times instead of using fs.watch: a watcher needs a moment to start, and a
// save in that moment was lost.
function respawnOnNextEdit(lastChange: number): void {
  const poll = setInterval(() => {
    if (newestChange(editRoots()) === lastChange) return;
    clearInterval(poll);
    process.stdout.write("[kumiko-dev] file changed, starting again…\n");
    spawnServer("edit");
  }, EDIT_POLL_MS);
}

const spawnServer = (startedBy: "wrapper" | "edit"): void => {
  const startedAt = Date.now();
  // Taken before the start: a fix saved while the broken server is still coming up counts too.
  const lastChange = newestChange(editRoots());
  const serverCommand = ["run", ...process.execArgv, entry, ...passthroughArgs];
  // Error responses carry cause details only under an explicit development/test NODE_ENV,
  // so a local dev run without one would hide them.
  const env = { ...process.env, NODE_ENV: process.env["NODE_ENV"] ?? "development" };
  // tssecurity:S8705: a local tool that runs the file its caller names. No shell, and a flag as entry is refused above.
  const child = spawn(bunPath, serverCommand, { stdio: "inherit", env }); // NOSONAR

  child.on("exit", (code, signal) => {
    if (signal !== null) {
      // Signal-killed (e.g. SIGINT): the caller wanted out → so do we.
      process.exit(0);
      return;
    }
    if (code === SCHEMA_RESTART_EXIT_CODE) {
      process.stdout.write("[kumiko-dev] respawn after schema change…\n");
      spawnServer("edit");
      return;
    }
    if (code === 0) {
      process.exit(0);
      return;
    }
    const now = Date.now();
    // A server that never came up still exits below, so CI does not hang.
    if (startedBy === "edit" && now - startedAt < CRASH_WINDOW_MS) {
      respawnOnNextEdit(lastChange);
      process.stderr.write(
        `[kumiko-dev] server exited with code ${code} after an edit. Fix the error above; ` +
          `it starts again when a file in ${editRoots().join(" or ")} is saved. ` +
          "After a fix anywhere else, restart it yourself.\n",
      );
      return;
    }
    // Non-zero exit without a schema change: code error or transient
    // crash. Respawn with backoff + crash-loop protection.
    const allowed = crashTracker.noteCrash(now);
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
    setTimeout(() => spawnServer("wrapper"), CRASH_BACKOFF_MS);
  });
};

spawnServer("wrapper");
