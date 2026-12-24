// The command line of `kumiko consumer`: arguments, exit codes and output. What a recovery does is
// covered by event-dispatcher-recovery.

import { beforeAll, beforeEach, expect, test } from "bun:test";
import { runConsumerCli } from "../consumer-cli.ts";
import { dbStage } from "../db/__tests__/db-stage.ts";
import { insertConsumerIfAbsent, markConsumerRebuildFailed } from "../db/queries/event-consumer.ts";
import { asRawClient } from "../db/query.ts";
import { createEventConsumerStateTable } from "../pipeline/index.ts";
import { commandResult, databaseUrlOf } from "./framework-stage.ts";

const SHARED = "__shared__";
const CONSUMER = "test:consumer:foo";
const stage = dbStage({ applicationRole: false });

const run = (command: string) =>
  commandResult({ DATABASE_URL: databaseUrlOf(stage.testDb) }, (out) =>
    runConsumerCli(command.split(" ").filter(Boolean), out),
  );
const consumers = async () => [
  ...(await asRawClient(stage.unscopedDb).unsafe(
    "SELECT name, instance_id, status FROM kumiko_event_consumers ORDER BY instance_id",
  )),
];

beforeAll(() => createEventConsumerStateTable(stage.unscopedDb));
beforeEach(async () => {
  await asRawClient(stage.unscopedDb).unsafe("DELETE FROM kumiko_event_consumers");
  await insertConsumerIfAbsent(stage.unscopedDb, CONSUMER, SHARED);
});

test("status reports a known consumer", async () => {
  const { code, log, err } = await run(`status ${CONSUMER}`);
  expect({ code, err }).toEqual({ code: 0, err: "" });
  expect(log).toContain(CONSUMER);
  expect(log).toContain("status:      idle");
});

test.each([
  ["an unknown consumer", "status no-such-consumer", "not found"],
  ["no name", "status", "Usage:"],
  // Falling back to the shared consumer would report the wrong one.
  ["no instance id", `status ${CONSUMER} --instance-id`, "--instance-id braucht einen Wert"],
  ["restart of a consumer that is not dead", `restart ${CONSUMER}`, "not dead"],
  ["an unknown subcommand", "bogus", "Subcommands:"],
])("%s exits 1 and changes nothing", async (_what, command, message) => {
  const before = await consumers();
  const { code, log, err } = await run(command);
  expect(code).toBe(1);
  expect(`${log}\n${err}`).toContain(message);
  expect(await consumers()).toEqual(before);
});

test("without DATABASE_URL it exits 1 and says so", async () => {
  const { code, err } = await commandResult({ DATABASE_URL: undefined }, (out) =>
    runConsumerCli(["status", "whatever"], out),
  );
  expect(code).toBe(1);
  expect(err).toContain("DATABASE_URL not set");
});

test("without a subcommand it prints usage and exits 0", async () => {
  const { code, log, err } = await run("");
  expect({ code, err }).toEqual({ code: 0, err: "" });
  expect(log).toContain("Subcommands:");
});

test.each([
  `status ${CONSUMER} --instance-id inst-1`,
  `status ${CONSUMER} --instance-id=inst-1`,
  `status --instance-id inst-1 ${CONSUMER}`,
])("`%s` finds the consumer of that instance, not the shared one", async (command) => {
  await insertConsumerIfAbsent(stage.unscopedDb, CONSUMER, "inst-1");
  const { code, log } = await run(command);
  expect(code).toBe(0);
  expect(log).toContain('instance_id="inst-1"');
});

test("restart sets a dead consumer back to idle", async () => {
  await markConsumerRebuildFailed(stage.unscopedDb, CONSUMER, SHARED, "boom");
  expect(await consumers()).toMatchObject([{ status: "dead" }]);
  const { code, log } = await run(`restart ${CONSUMER}`);
  expect(code).toBe(0);
  expect(log).toContain("→ idle");
  expect(await consumers()).toMatchObject([{ status: "idle" }]);
});
