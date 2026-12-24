import { beforeEach, describe, expect, test } from "bun:test";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { append } from "@cosmicdrift/kumiko-framework/event-store";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { emptyStackBeforeEachTest } from "../../helpers/suite-stage.ts";
import { setupTestStackForSuite } from "../../helpers/test-stack-for-suite.ts";
import { drainEventConsumers } from "../drain-event-consumers.ts";

const TRACKER = "drain-test:projection:tracker";
const POISON = "drain-test:projection:poison";

const FOLLOWED_BY_ANOTHER = "followed-by-another";
const WRITTEN_DURING_THE_DRAIN = "written-during-the-drain";
const REFUSED_BY_POISON = "refused-by-poison";

const observed: string[] = [];

function appendTick(db: Parameters<typeof append>[0], name: string) {
  return append(db, {
    aggregateId: crypto.randomUUID(),
    aggregateType: "drain-test-source",
    tenantId: TestUsers.admin.tenantId,
    expectedVersion: 0,
    type: "drain-test.tick",
    eventVersion: 1,
    payload: { name },
    metadata: { userId: TestUsers.admin.id },
  });
}

const drainTestFeature = defineFeature("drain-test", (r) => {
  r.multiStreamProjection({
    name: "tracker",
    apply: {
      "drain-test.tick": async (event, tx) => {
        const name = String(event.payload["name"]);
        // Stuck on this one for good: a drain that waited for it would run out of passes.
        if (name === WRITTEN_DURING_THE_DRAIN) throw new Error(`tracker must not need ${name}`);
        observed.push(name);
        if (name === FOLLOWED_BY_ANOTHER) await appendTick(tx, WRITTEN_DURING_THE_DRAIN);
      },
    },
  });
  r.multiStreamProjection({
    name: "poison",
    apply: {
      "drain-test.tick": async (event) => {
        const name = String(event.payload["name"]);
        if (name === REFUSED_BY_POISON) throw new Error(`boom: ${name}`);
      },
    },
  });
});

describe("drainEventConsumers", () => {
  const stack = setupTestStackForSuite(() => ({ features: [drainTestFeature], systemHooks: [] }));
  // Also puts the consumers back to their start: a stuck one would stay stuck.
  emptyStackBeforeEachTest(stack);
  beforeEach(() => {
    observed.length = 0;
  });

  test("a backlog larger than one dispatcher batch is processed completely", async () => {
    const names = Array.from({ length: 220 }, (_, index) => `evt-${index}`);
    for (const name of names) await appendTick(stack.db, name);

    await drainEventConsumers(stack, [TRACKER]);

    expect(observed.toSorted()).toEqual(names.toSorted());
  });

  test("an event written during the drain is not waited for", async () => {
    await appendTick(stack.db, FOLLOWED_BY_ANOTHER);

    await drainEventConsumers(stack, [TRACKER]);

    expect(observed).toEqual([FOLLOWED_BY_ANOTHER]);
  });

  test("a throwing consumer uses up the passes and is named with its last error", async () => {
    await appendTick(stack.db, REFUSED_BY_POISON);

    await expect(drainEventConsumers(stack, [POISON], { maxPasses: 2 })).rejects.toThrow(
      /budget of 2 passes.*drain-test:projection:poison.*lastError=boom: refused-by-poison/s,
    );
  });

  test.each([0, -1, 1.5, Number.NaN])("maxPasses %p is rejected", async (maxPasses) => {
    await expect(drainEventConsumers(stack, [TRACKER], { maxPasses })).rejects.toThrow(
      "maxPasses must be a positive integer",
    );
  });

  test("an unknown consumer and a stack without dispatcher are named in the error", async () => {
    await expect(drainEventConsumers(stack, ["drain-test:projection:missing"])).rejects.toThrow(
      'consumer "drain-test:projection:missing" not registered or per-instance',
    );
    await expect(
      drainEventConsumers({ db: stack.db, eventDispatcher: undefined }, [TRACKER]),
    ).rejects.toThrow("eventDispatcher is undefined");
  });
});
