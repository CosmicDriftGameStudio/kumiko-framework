// Integration test for `runConsumerCli`.
//
// Recovery semantics themselves are already covered by
// event-dispatcher-recovery — this only exercises the CLI layer: argv
// parsing, DB-connection handling, exit codes, output formatting.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { runConsumerCli } from "../consumer-cli.ts";
import type { ConsumerCliOut } from "../consumer-cli-internals.ts";

import { type BunTestDb, createTestDb } from "../db/__tests__/query/bun-test-db.ts";
import { insertConsumerIfAbsent, markConsumerRebuildFailed } from "../db/queries/event-consumer.ts";
import { asRawClient } from "../db/query.ts";
import { createEventConsumerStateTable } from "../pipeline/index.ts";
import { ensureTemporalPolyfill } from "../time/polyfill.ts";

const SHARED = "__shared__";

let testDb: BunTestDb;
let testUrl: string;
let prevDbUrl: string | undefined;

beforeAll(async () => {
  await ensureTemporalPolyfill();
  testDb = await createTestDb();
  const baseUrl = process.env["TEST_DATABASE_URL"];
  if (!baseUrl) throw new Error("TEST_DATABASE_URL not set — required for this test file");
  testUrl = baseUrl.replace(/\/[^/]+$/, `/${testDb.dbName}`);
  await createEventConsumerStateTable(testDb.db);
});

afterAll(async () => {
  await testDb.cleanup();
});

beforeEach(() => {
  prevDbUrl = process.env["DATABASE_URL"];
});

afterEach(async () => {
  await asRawClient(testDb.db).unsafe(`TRUNCATE TABLE "kumiko_event_consumers"`);
  if (prevDbUrl === undefined) delete process.env["DATABASE_URL"];
  else process.env["DATABASE_URL"] = prevDbUrl;
});

async function run(argv: string[]) {
  const lines: string[] = [];
  const out: ConsumerCliOut = {
    log: (l: string) => lines.push(l),
    err: (l: string) => lines.push(`ERR ${l}`),
  };
  const code = await runConsumerCli(argv, out);
  return { code, output: lines.join("\n") };
}

const useTestDb = () => {
  process.env["DATABASE_URL"] = testUrl;
};

describe("runConsumerCli status", () => {
  beforeEach(useTestDb);

  test("known consumer → exit 0, reports status/cursor/attempts", async () => {
    await insertConsumerIfAbsent(testDb.db, "test:consumer:foo", SHARED);
    const { code, output } = await run(["status", "test:consumer:foo"]);
    expect(code).toBe(0);
    expect(output).toContain("test:consumer:foo");
    expect(output).toContain("status:      idle");
  });

  // A missing --instance-id value must error instead of silently falling back to shared.
  test.each<[string, string[], string]>([
    ["unknown consumer", ["status", "no-such-consumer"], "not found"],
    ["missing <name>", ["status"], "Usage:"],
    [
      "--instance-id with a missing value",
      ["status", "test:consumer:foo", "--instance-id"],
      "--instance-id braucht einen Wert",
    ],
  ])("%s → exit 1", async (_name, argv, message) => {
    const { code, output } = await run(argv);
    expect(code).toBe(1);
    expect(output).toContain(message);
  });

  test("missing DATABASE_URL → exit 1", async () => {
    delete process.env["DATABASE_URL"];
    const { code, output } = await run(["status", "whatever"]);
    expect(code).toBe(1);
    expect(output).toContain("DATABASE_URL not set");
  });

  // The per-instance consumer is looked up, not the shared one.
  test.each<[string, string, string, string[]]>([
    [
      "--instance-id <id>",
      "test:consumer:inst",
      "inst-1",
      ["status", "test:consumer:inst", "--instance-id", "inst-1"],
    ],
    [
      "--instance-id=<id>",
      "test:consumer:eq",
      "inst-2",
      ["status", "test:consumer:eq", "--instance-id=inst-2"],
    ],
    [
      "--instance-id before the name",
      "test:consumer:order",
      "inst-3",
      ["status", "--instance-id", "inst-3", "test:consumer:order"],
    ],
  ])("%s is recognised", async (_name, consumer, instanceId, argv) => {
    await insertConsumerIfAbsent(testDb.db, consumer, instanceId);
    const { code, output } = await run(argv);
    expect(code).toBe(0);
    expect(output).toContain(`instance_id="${instanceId}"`);
  });
});

describe("runConsumerCli — unknown/empty subcommand exit codes", () => {
  // No subcommand is usage, not an error.
  test.each<[string, string[], number]>([
    ["no subcommand at all", [], 0],
    ["an unrecognized subcommand", ["bogus"], 1],
  ])("%s → exit code and usage", async (_name, argv, exitCode) => {
    const { code, output } = await run(argv);
    expect(code).toBe(exitCode);
    expect(output).toContain("Subcommands:");
  });
});

describe("runConsumerCli restart", () => {
  beforeEach(useTestDb);

  test("dead consumer → idle, exit 0", async () => {
    await insertConsumerIfAbsent(testDb.db, "test:consumer:bar", SHARED);
    await markConsumerRebuildFailed(testDb.db, "test:consumer:bar", SHARED, "boom");
    const { code, output } = await run(["restart", "test:consumer:bar"]);
    expect(code).toBe(0);
    expect(output).toContain("→ idle");
  });

  test("non-dead consumer → propagated error, exit 1", async () => {
    await insertConsumerIfAbsent(testDb.db, "test:consumer:baz", SHARED);
    const { code, output } = await run(["restart", "test:consumer:baz"]);
    expect(code).toBe(1);
    expect(output).toContain("not dead");
  });
});
