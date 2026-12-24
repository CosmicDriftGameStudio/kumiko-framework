import { afterEach, describe, expect, mock, test } from "bun:test";
import { EventEmitter } from "node:events";
import {
  DEFAULT_DRAIN_TIMEOUT_MS,
  installShutdownSignals,
  readShutdownDrainTimeoutMs,
  resolveDrainTimeoutMs,
  SERVER_STOP_GRACE_MS,
  SHUTDOWN_TAIL_RESERVE_MS,
  type SignalProcess,
  shutdownBudgetsMs,
} from "../boot-options/process-signals.ts";
import { installFatalErrorHandlers } from "../fatal-error-handlers.ts";

type Stop = () => Promise<void>;

const hangingStop: Stop = () => new Promise(() => {});
const failingStop: Stop = () => Promise.reject(new Error("close failed"));

function heldStop() {
  const { promise, resolve } = Promise.withResolvers<void>();
  return { stop: mock(() => promise), release: resolve };
}

function exitRecorder() {
  const codes: number[] = [];
  const { promise, resolve } = Promise.withResolvers<void>();
  const exit = (code: number): void => {
    codes.push(code);
    resolve();
  };
  return { codes, exited: promise, exit };
}

describe("installShutdownSignals", () => {
  function install(stop: Stop, drainTimeoutMs?: number) {
    const emitter = new EventEmitter();
    const signalProcess: SignalProcess = {
      on: (signal, listener) => emitter.on(signal, listener),
      off: (signal, listener) => emitter.off(signal, listener),
    };
    const recorder = exitRecorder();
    const uninstall = installShutdownSignals({
      stop,
      signalProcess,
      exit: recorder.exit,
      log: () => {},
      logError: () => {},
      ...(drainTimeoutMs !== undefined && { drainTimeoutMs }),
    });
    return {
      ...recorder,
      uninstall,
      signal: (name: "SIGTERM" | "SIGINT") => emitter.emit(name),
      listeners: () => emitter.listenerCount("SIGTERM") + emitter.listenerCount("SIGINT"),
    };
  }

  test("SIGTERM drains via stop() and exits 0", async () => {
    const stop = mock(async () => {});
    const server = install(stop);
    server.signal("SIGTERM");
    await server.exited;
    expect(server.codes).toEqual([0]);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  test("a second signal during the drain does not call stop() again", async () => {
    const { stop, release } = heldStop();
    const server = install(stop);
    server.signal("SIGINT");
    server.signal("SIGTERM");
    release();
    await server.exited;
    expect(server.codes).toEqual([0]);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  test.each<[string, Stop, number | undefined]>([
    ["a drain that outlives the timeout", hangingStop, 5],
    ["a failing stop()", failingStop, undefined],
  ])("%s exits 1", async (_case, stop, drainTimeoutMs) => {
    const server = install(stop, drainTimeoutMs);
    server.signal("SIGTERM");
    await server.exited;
    expect(server.codes).toEqual([1]);
  });

  test("the returned uninstall removes both listeners", () => {
    const server = install(async () => {});
    expect(server.listeners()).toBe(2);
    server.uninstall();
    expect(server.listeners()).toBe(0);
  });
});

describe("shutdown time budget", () => {
  const readTimeout = (value: string) =>
    readShutdownDrainTimeoutMs({ KUMIKO_SHUTDOWN_DRAIN_TIMEOUT_MS: value });

  test("an unset or blank variable leaves the budget to the caller, an integer is parsed", () => {
    expect(readShutdownDrainTimeoutMs({})).toBeUndefined();
    expect(readTimeout(" ")).toBeUndefined();
    expect(readTimeout("290000")).toBe(290_000);
  });

  test.each(["0", "-5", "1.5", "abc", "10s"])("invalid value %p fails the boot", (value) => {
    expect(() => readTimeout(value)).toThrow(/KUMIKO_SHUTDOWN_DRAIN_TIMEOUT_MS/);
  });

  test("explicit option wins over the variable, the variable over the default", () => {
    expect(resolveDrainTimeoutMs(1_000, 290_000)).toBe(1_000);
    expect(resolveDrainTimeoutMs(undefined, 290_000)).toBe(290_000);
    expect(resolveDrainTimeoutMs(undefined, undefined)).toBe(DEFAULT_DRAIN_TIMEOUT_MS);
  });

  test("the default budget fits HTTP grace, job drain and tail", () => {
    const budgets = shutdownBudgetsMs(25_000);
    expect(budgets).toEqual({ serverGraceMs: 5_000, jobDrainMs: 15_000 });
    expect(
      budgets.serverGraceMs + budgets.jobDrainMs + SHUTDOWN_TAIL_RESERVE_MS,
    ).toBeLessThanOrEqual(25_000);
  });

  test("a long budget goes to the job drain", () => {
    expect(shutdownBudgetsMs(290_000).jobDrainMs).toBe(
      290_000 - SERVER_STOP_GRACE_MS - SHUTDOWN_TAIL_RESERVE_MS,
    );
  });

  test("a small budget scales the HTTP grace and keeps the 1 s job floor", () => {
    expect(shutdownBudgetsMs(2_000)).toEqual({ serverGraceMs: 400, jobDrainMs: 1_000 });
  });
});

describe("installFatalErrorHandlers", () => {
  let uninstall: () => void = () => {};
  afterEach(() => uninstall());

  function install(stop: Stop, hardExitMs?: number) {
    const logged: { msg: string; data: Record<string, unknown> | undefined }[] = [];
    const recorder = exitRecorder();
    uninstall = installFatalErrorHandlers({
      logger: { error: (msg, data) => logged.push({ msg, data }) },
      stop,
      exit: recorder.exit,
      ...(hardExitMs !== undefined && { hardExitMs }),
    });
    return { ...recorder, logged };
  }

  const throwUncaught = (message: string) => process.emit("uncaughtException", new Error(message));
  const rejectUnhandled = (message: string) =>
    process.emit("unhandledRejection", new Error(message), Promise.resolve());

  test("logs the scrubbed fault, stops and exits 1", async () => {
    const stop = mock(async () => {});
    const { codes, exited, logged } = install(stop);
    throwUncaught("lookup failed for anna@example.com");
    await exited;
    expect(stop).toHaveBeenCalledTimes(1);
    expect(codes).toEqual([1]);
    expect(logged[0]?.data).toMatchObject({ fatal: true, source: "uncaughtException" });
    expect(JSON.stringify(logged[0])).not.toContain("anna@example.com");
  });

  test("a second fault while shutting down does not stop twice", async () => {
    const stop = mock(async () => {});
    const { exited, logged } = install(stop);
    throwUncaught("first");
    rejectUnhandled("second");
    await exited;
    expect(stop).toHaveBeenCalledTimes(1);
    expect(logged).toHaveLength(1);
  });

  test("uninstalling inside a running fatal stop still absorbs a second fault", async () => {
    const held = heldStop();
    const { codes, exited, logged } = install(() => {
      uninstall();
      return held.stop();
    });
    const listenersWhenInstalled = process.listenerCount("unhandledRejection");
    throwUncaught("first");
    const listenersDuringStop = process.listenerCount("unhandledRejection");
    rejectUnhandled("second");
    expect(codes).toEqual([]);
    held.release();
    await exited;
    expect(listenersDuringStop).toBe(listenersWhenInstalled);
    expect(codes).toEqual([1]);
    expect(logged).toHaveLength(1);
  });

  test("a hanging stop is cut off by the hard-exit timer", async () => {
    const { codes, exited } = install(hangingStop, 5);
    rejectUnhandled("boom");
    await exited;
    expect(codes).toEqual([1]);
  });

  test("a failing stop is logged and the process still exits 1", async () => {
    const { codes, exited, logged } = install(failingStop);
    throwUncaught("boom");
    await exited;
    expect(logged.map((entry) => entry.msg)).toContain("shutdown after fatal error failed");
    expect(codes).toEqual([1]);
  });

  test("uninstall removes the listeners", () => {
    const before = process.listenerCount("uncaughtException");
    install(async () => {});
    expect(process.listenerCount("uncaughtException")).toBe(before + 1);
    uninstall();
    expect(process.listenerCount("uncaughtException")).toBe(before);
  });
});
