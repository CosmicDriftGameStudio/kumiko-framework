import { describe, expect, test } from "bun:test";
import {
  type AuditProcess,
  BunAuditUnavailableError,
  decodeBunAuditPayload,
  isGzipPayload,
  parseBunAuditStreams,
  type RawAuditReport,
  retryWhileUnavailable,
  runBunAuditOnce,
  stripAnsi,
} from "../_lib/security-audit";

const bytes = (text: string) => new TextEncoder().encode(text);
const gzip = (text: string) => Bun.gzipSync(bytes(text));
const rejectionOf = (run: Promise<unknown>) => run.catch((error: unknown) => error);

const LODASH = '{ "lodash": [] }';
const LEFT_PAD = '{ "left-pad": [{ "severity": "high" }] }';
const OK = '{ "ok": [] }';
const BANNER = "bun audit v1.4.0 (0d9b296a)";
// gzip magic + truncated body: gunzip throws.
const CORRUPT_GZIP = Uint8Array.from([0x1f, 0x8b, 0x08, 0x00, 0xff]);

describe("decodeBunAuditPayload", () => {
  test.each<[name: string, raw: Uint8Array, decoded: string]>([
    ["plain JSON", bytes(`${LODASH}\n`), LODASH],
    ["gzip on stdout (CI pipe quirk)", gzip(LEFT_PAD), LEFT_PAD],
    ["empty input", new Uint8Array(), ""],
    ["colored bun --json", bytes(`\u001b[32m${OK}\u001b[0m`), OK],
    ["a version banner before the JSON", bytes(`bun audit v1.4.0\n${LODASH}`), LODASH],
  ])("%s", (_name, raw, decoded) => {
    expect(decodeBunAuditPayload(raw)).toBe(decoded);
  });

  test("gzip is recognized by its magic bytes", () => {
    expect(isGzipPayload(gzip(LEFT_PAD))).toBe(true);
  });

  // A color-only regex leaves line-clear and cursor-hide codes and JSON.parse still fails.
  test.each([`\u001b[32m${OK}\u001b[0m`, `\u001b[2K\u001b[?25l${OK}`])("strips %j", (text) => {
    expect(stripAnsi(text)).toBe(OK);
  });
});

describe("parseBunAuditStreams", () => {
  const EMPTY = bytes("");

  // The JSON may arrive on either stream; `stdout || stderr` used to keep the wrong one.
  test.each<[name: string, stdout: Uint8Array, stderr: Uint8Array, report: RawAuditReport]>([
    ["banner and JSON on stdout", bytes(`${BANNER}\n${LODASH}`), EMPTY, { lodash: [] }],
    ["gzip on stdout", gzip(OK), EMPTY, { ok: [] }],
    [
      "text on stdout, gzip on stderr",
      bytes("warn: something non-json\n"),
      gzip(LEFT_PAD),
      { "left-pad": [{ severity: "high" }] },
    ],
    ["corrupt gzip on stdout, JSON on stderr", CORRUPT_GZIP, bytes(OK), { ok: [] }],
    ["a body-less stdout, JSON on stderr", bytes("null"), bytes(OK), { ok: [] }],
  ])("reads %s", (_name, stdout, stderr, report) => {
    expect(parseBunAuditStreams(stdout, stderr)).toEqual(report);
  });

  // No `{` on either stream is the advisory fetch having failed, not malformed data.
  test("streams without a body are unavailable, quoting both streams and the exit code", () => {
    const parse = () => parseBunAuditStreams(bytes(BANNER), bytes("connect ETIMEDOUT"), 1);
    expect(parse).toThrow(BunAuditUnavailableError);
    expect(parse).toThrow(/advisory fetch/);
    expect(parse).toThrow(/bun audit v1\.4\.0/);
    expect(parse).toThrow(/ETIMEDOUT/);
    expect(parse).toThrow(/\(exit 1\)/);
  });

  test("whitespace-only streams are unavailable too", () => {
    const blank = bytes("   \n\t  ");
    expect(() => parseBunAuditStreams(blank, blank)).toThrow(BunAuditUnavailableError);
  });

  test.each<[name: string, stdout: Uint8Array, message: RegExp]>([
    ["malformed JSON with a body", bytes('{ "lodash": ['), /tried 1 stream\(s\)/],
    ["truncated gzip alone", Uint8Array.from([0x1f, 0x8b, 0x00]), /non-JSON/],
    [
      "an error object, not zero advisories",
      bytes('{"error":"rate limited"}'),
      /not a plain object/,
    ],
    ["a numeric value", bytes('{"count":3}'), /not a plain object/],
  ])("throws on %s", (_name, stdout, message) => {
    expect(() => parseBunAuditStreams(stdout, EMPTY)).toThrow(message);
  });
});

describe("runBunAuditOnce", () => {
  const TRUNCATED = '{"advisories": [{"id"';
  const streamOf = (text: string, until: Promise<void>) =>
    new ReadableStream<Uint8Array>({
      async start(controller) {
        if (text !== "") controller.enqueue(bytes(text));
        await until;
        controller.close();
      },
    });
  const processUntil = (output: string, done: Promise<void>, kill: () => void): AuditProcess => ({
    stdout: streamOf(output, done),
    stderr: streamOf("", done),
    exited: done.then(() => 0),
    kill,
  });

  // Only ends once kill() is called, like a hung `bun audit` the timeout has to terminate.
  test.each(["", TRUNCATED])("a self-kill after %j reports the timeout", async (output) => {
    const killed = Promise.withResolvers<void>();
    const hanging = () => processUntil(output, killed.promise, killed.resolve);
    const error = await rejectionOf(runBunAuditOnce("/root", 20, hanging));
    expect(error).toBeInstanceOf(BunAuditUnavailableError);
    expect(String(error)).toContain("exceeding its 20ms timeout");
  });

  test("broken JSON without a timeout stays a generic error", async () => {
    const finished = () => processUntil(TRUNCATED, Promise.resolve(), () => {});
    const error = await rejectionOf(runBunAuditOnce("/root", 5_000, finished));
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(BunAuditUnavailableError);
    expect(String(error)).toContain("non-JSON");
  });
});

describe("retryWhileUnavailable", () => {
  const unavailable = (stderr = "", timeoutMs?: number) =>
    new BunAuditUnavailableError(bytes(""), bytes(stderr), 1, timeoutMs);

  /** Every attempt costs `attemptMs(budget)` on a fake clock and ends with the next outcome. */
  function retry(options: {
    outcomes: (string | Error)[];
    timeoutMs?: number;
    attemptMs?: (budgetMs: number) => number;
  }) {
    const { outcomes, timeoutMs = 60_000, attemptMs = () => 0 } = options;
    const budgets: number[] = [];
    const clock = { now: 0, sleeps: 0 };
    const result = retryWhileUnavailable(
      async (budgetMs) => {
        const outcome = outcomes[budgets.length] ?? outcomes.at(-1) ?? "";
        budgets.push(budgetMs);
        clock.now += attemptMs(budgetMs);
        if (outcome instanceof Error) throw outcome;
        return outcome;
      },
      {
        attempts: 3,
        delayMs: 10,
        timeoutMs,
        now: () => clock.now,
        sleep: async () => {
          clock.sleeps++;
        },
      },
    );
    return { result, budgets, clock };
  }

  test("gives up after 3 failed attempts", async () => {
    const { result, budgets } = retry({ outcomes: [unavailable()] });
    await expect(result).rejects.toBeInstanceOf(BunAuditUnavailableError);
    expect(budgets).toHaveLength(3);
  });

  test("success on the 2nd attempt returns the result after exactly 1 sleep", async () => {
    const { result, budgets, clock } = retry({ outcomes: [unavailable(), "ok"] });
    expect(await result).toBe("ok");
    expect(budgets).toHaveLength(2);
    expect(clock.sleeps).toBe(1);
  });

  test("any other error is not retried", async () => {
    const { result, budgets } = retry({ outcomes: [new Error("real parse error")] });
    await expect(result).rejects.toThrow("real parse error");
    expect(budgets).toHaveLength(1);
  });

  test("a quick failure leaves the next attempt nearly the entire budget, not a third", async () => {
    const outcomes = [unavailable()];
    const { result, budgets } = retry({ outcomes, timeoutMs: 90_000, attemptMs: () => 1_000 });
    await expect(result).rejects.toBeInstanceOf(BunAuditUnavailableError);
    expect(budgets).toEqual([90_000, 89_000, 88_000]);
  });

  test("a hanging attempt consumes the entire budget, no further attempt", async () => {
    const outcomes = [unavailable()];
    const hanging = (budgetMs: number) => budgetMs;
    const { result, budgets, clock } = retry({ outcomes, timeoutMs: 90_000, attemptMs: hanging });
    await expect(result).rejects.toThrow(/timeout budget/);
    expect(budgets).toHaveLength(1);
    expect(clock.now).toBeLessThanOrEqual(90_000);
  });

  test("an exhausted budget keeps the stderr of the last unavailable error", async () => {
    const stderr = "error: POST https://registry.npmjs.org/-/npm/v1/security/advisories/bulk - 503";
    const outcomes = [unavailable(stderr)];
    const { result, budgets } = retry({ outcomes, timeoutMs: 50_000, attemptMs: () => 100_000 });
    const error = await rejectionOf(result);
    expect(String(error)).toMatch(/timeout budget/);
    expect(String(error)).toMatch(/503/);
    expect(budgets).toHaveLength(1);
  });

  test("a kill by timeout is shown as a timeout, not a network error", async () => {
    const error = await rejectionOf(retry({ outcomes: [unavailable("", 45_000)] }).result);
    expect(error).toBeInstanceOf(BunAuditUnavailableError);
    expect(String(error)).toMatch(/killed after exceeding its 45000ms timeout/);
    expect(String(error)).not.toMatch(/network\/registry/);
  });
});
