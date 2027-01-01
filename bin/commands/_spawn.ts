import { type ChildProcess, spawn } from "node:child_process";
import { constants } from "node:os";

/** Shared docker-compose probe budget — cold Docker Desktop often exceeds this. */
export const DOCKER_PROBE_TIMEOUT_MS = 2000;

// One path for the three commands that spawn the step pipeline.
export const CHECK_PIPELINE_BIN = "bin/check-pipeline.ts";

// A worktree hook also exports GIT_COMMON_DIR; left in place it points a temp repo's refs and
// objects at the hook's repo.
export const GIT_LOCATION_ENV = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_NAMESPACE",
  "GIT_PREFIX",
  "GIT_CEILING_DIRECTORIES",
] as const;

/** A killed child reports `code: null` — map signal-kills to the shell's
 *  128+n convention so a caller checking `=== 0` never sees a false success. */
export function exitStatusFromChild(code: number | null, signal: NodeJS.Signals | null): number {
  if (code !== null) return code;
  if (signal) return 128 + (constants.signals[signal] ?? 0);
  return 1;
}

const KILL_GRACE_MS = 500;
const PIPE_DRAIN_GRACE_MS = 1000;

// "close" never fires while a grandchild (hook, watcher) still holds an inherited pipe, so
// after the child's "exit" the pipes get a bounded time to drain before the caller moves on.
function pipeDrainGuard(onExpired: () => void): {
  schedulePipeDrain: () => void;
  cancelPipeDrain: () => void;
} {
  let drainTimer: ReturnType<typeof setTimeout> | undefined;
  return {
    schedulePipeDrain: () => {
      drainTimer = setTimeout(onExpired, PIPE_DRAIN_GRACE_MS);
    },
    cancelPipeDrain: () => {
      if (drainTimer) clearTimeout(drainTimer);
    },
  };
}

// Bun on macOS emits "exit" and "close" inside spawn() when the child dies at once
// (oven-sh/bun#45483). Nobody listens yet, so the drain grace settles from the child itself.
function exitedBeforeListening(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

export interface RunResult {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
  /** Distinguishes our own timeout kill from a spawn failure (ENOENT), both of which report status -1. */
  readonly timedOut: boolean;
}

export function isProbeTimeout(result: RunResult): boolean {
  return result.timedOut;
}

/** Strips GIT_DIR/GIT_WORK_TREE/etc from the current env — a `git` hook
 *  (e.g. pre-push) sets these for itself, and without stripping them any
 *  `git` subprocess spawned from here (incl. inside a temp-repo test)
 *  silently targets the hook's repo instead of its own `cwd`. */
export function envWithoutGitOverrides(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = { ...base };
  for (const key of GIT_LOCATION_ENV) delete env[key];
  return env;
}

/** Async-spawn — collects stdout/stderr, returns exit code + strings.
 *  Essential so all commands use the same pattern. spawnSync
 *  does NOT work (blocks MainThread). */
export function run(
  cmd: string,
  args: ReadonlyArray<string>,
  opts?: {
    readonly cwd?: string;
    readonly env?: Record<string, string>;
    readonly timeoutMs?: number;
    readonly killGraceMs?: number;
    /** Written to the child's stdin, which is then closed. */
    readonly input?: string;
  },
): Promise<RunResult> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args as string[], {
      cwd: opts?.cwd,
      env: opts?.env ? { ...envWithoutGitOverrides(), ...opts.env } : envWithoutGitOverrides(),
    });
    if (opts?.input !== undefined) {
      // The child may exit before reading all of it; its exit status carries the failure.
      child.stdin?.on("error", () => {});
      child.stdin?.end(opts.input);
    }
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    const settle = (status: number): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      cancelPipeDrain();
      resolve({ status, stdout, stderr, timedOut });
    };
    const settleAfterExit = (): void => {
      child.stdout?.destroy();
      child.stderr?.destroy();
      settle(exitStatusFromChild(child.exitCode, child.signalCode));
    };
    const { schedulePipeDrain, cancelPipeDrain } = pipeDrainGuard(settleAfterExit);
    child.stdout?.on("data", (c: Buffer) => {
      stdout += c.toString("utf-8");
    });
    child.stderr?.on("data", (c: Buffer) => {
      stderr += c.toString("utf-8");
    });
    child.on("error", () => settle(-1));
    child.on("exit", () => {
      if (killTimer) clearTimeout(killTimer);
      schedulePipeDrain();
    });
    // "exit" can fire before the stdio pipes are drained; settling there drops trailing
    // output, which `status` once read as a clean tree. "close" waits for the pipes.
    child.on("close", (code, signal) => settle(exitStatusFromChild(code, signal)));
    if (exitedBeforeListening(child)) schedulePipeDrain();
    if (opts?.timeoutMs) {
      timer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill("SIGTERM");
          child.stdout?.destroy();
          child.stderr?.destroy();
          // Stays ref'd on purpose: it must fire even after settle(), otherwise a
          // child ignoring SIGTERM outlives the CLI. Cleared on the child's real exit.
          killTimer = setTimeout(() => {
            if (child.exitCode === null && child.signalCode === null) {
              child.kill("SIGKILL");
            }
          }, opts.killGraceMs ?? KILL_GRACE_MS);
          timedOut = true;
          settle(-1);
        }
        // A child that already exited is settled by the drain grace its "exit" scheduled or by
        // "close"; settling here would drop output still sitting in the pipes.
      }, opts.timeoutMs);
    }
  });
}

/** Stream-mode: spawn + pipe stdout/stderr through ctx.out, return
 *  exit code. For commands that must show LIVE output (check, test). */
export function runStreaming(
  cmd: string,
  args: ReadonlyArray<string>,
  out: { readonly log: (m: string) => void },
  opts?: { readonly cwd?: string; readonly env?: Record<string, string> },
): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args as string[], {
      cwd: opts?.cwd,
      env: opts?.env ? { ...envWithoutGitOverrides(), ...opts.env } : envWithoutGitOverrides(),
    });
    const onData = (chunk: Buffer): void => {
      const text = chunk.toString("utf-8");
      for (const line of text.split("\n")) {
        if (line) out.log(line);
      }
    };
    let settled = false;
    const settle = (status: number): void => {
      if (settled) return;
      settled = true;
      cancelPipeDrain();
      resolve(status);
    };
    const finish = (code: number | null, signal: NodeJS.Signals | null): void => {
      if (signal && !settled) out.log(`killed by ${signal}`);
      settle(exitStatusFromChild(code, signal));
    };
    const { schedulePipeDrain, cancelPipeDrain } = pipeDrainGuard(() => {
      child.stdout?.destroy();
      child.stderr?.destroy();
      finish(child.exitCode, child.signalCode);
    });
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.on("error", () => settle(-1));
    child.on("exit", schedulePipeDrain);
    // "close", not "exit": the last lines may still sit in the pipes when the child exits.
    child.on("close", finish);
    if (exitedBeforeListening(child)) schedulePipeDrain();
  });
}
