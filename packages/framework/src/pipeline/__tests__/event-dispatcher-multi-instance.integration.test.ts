import { describe, expect, test } from "bun:test";
import { sleep } from "@cosmicdrift/kumiko-testing/helpers";
import { appendMany } from "../../event-store/append-many.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";
import {
  createEventConsumerStateTable,
  SHARED_INSTANCE_SENTINEL,
} from "../event-consumer-state.ts";
import type { EventConsumer, EventDispatcher } from "../event-dispatcher.ts";
import { observer, passes, pipelineStage } from "./pipeline-stage.ts";

const stage = pipelineStage({ dbPoolMax: 10 });

const numbered = (count: number, prefix: string): string[] =>
  Array.from({ length: count }, (_, index) => `${prefix}-${index}`);

async function racingPasses(dispatchers: readonly EventDispatcher[], rounds: number) {
  for (let round = 0; round < rounds; round++) {
    await Promise.all(dispatchers.map((dispatcher) => dispatcher.runOnce()));
  }
}

test("two processes creating the consumer table at once do not collide", async () => {
  const create = () => createEventConsumerStateTable(stage.db);
  await create();
  await expect(Promise.all([create(), create()])).resolves.toBeDefined();
});

describe("shared delivery", () => {
  test("two dispatchers racing for one consumer deliver every event exactly once", async () => {
    const consumer = observer("multi:consumer:echo");
    const racing = [
      await stage.dispatcherFor([consumer]),
      await stage.dispatcherFor([{ ...consumer }]),
    ];
    const names = numbered(30, "event");
    await stage.appendWidgets(...names);

    await racingPasses(racing, 5);

    expect([...consumer.seen].sort()).toEqual(names.sort());
    expect(await stage.stateOf(consumer)).toMatchObject({
      lastProcessedEventId: 30n,
      status: "idle",
    });
  });

  test("a slow consumer does not starve another consumer's dispatcher", async () => {
    const fast = observer("multi:consumer:fast");
    const slow = observer("multi:consumer:slow");
    slow.before = () => sleep(30);
    const dispatchers = [await stage.dispatcherFor([fast]), await stage.dispatcherFor([slow])];
    await stage.appendWidgets(...numbered(10, "concurrent"));

    await racingPasses(dispatchers, 1);

    for (const consumer of [fast, slow]) {
      expect(consumer.events).toHaveLength(10);
      expect((await stage.stateOf(consumer))?.lastProcessedEventId).toBe(10n);
    }
  });

  test("a consumer joining behind 500 events catches up in order over several passes", async () => {
    const consumer = observer("multi:consumer:late-joiner");
    const backlog = numbered(500, "backlog");
    await appendMany(
      stage.db,
      backlog.map((name) => ({
        aggregateId: generateId(),
        aggregateType: "widget",
        tenantId: TestUsers.admin.tenantId,
        expectedVersion: 0,
        type: "widget.created",
        payload: { name },
        metadata: { userId: TestUsers.admin.id },
      })),
    );
    expect(await stage.stateOf(consumer)).toBeNull();
    const dispatcher = await stage.dispatcherFor([consumer], { batchSize: 100 });
    expect((await stage.stateOf(consumer))?.lastProcessedEventId).toBe(0n);

    await passes(dispatcher, 8);

    expect(consumer.seen).toEqual(backlog);
    expect(await stage.stateOf(consumer)).toMatchObject({
      lastProcessedEventId: 500n,
      status: "idle",
    });
  });
});

describe("per-instance delivery", () => {
  const perInstance = () => observer("multi:consumer:echo", { delivery: "per-instance" });

  test("every instance gets every event and keeps a cursor of its own", async () => {
    const [atA, atB] = [perInstance(), perInstance()];
    const dispatchers = [
      await stage.dispatcherFor([atA], { instanceId: "instance-A" }),
      await stage.dispatcherFor([atB], { instanceId: "instance-B" }),
    ];
    await stage.appendWidgets(...numbered(20, "event"));

    await racingPasses(dispatchers, 1);

    expect(atA.events).toHaveLength(20);
    expect(atB.events).toHaveLength(20);
    for (const instanceId of ["instance-A", "instance-B"]) {
      expect(await stage.stateOf(atA, instanceId)).toMatchObject({
        instanceId,
        lastProcessedEventId: 20n,
      });
    }
    // A write to the shared row would collapse the instances' cursors into one.
    expect(await stage.stateOf(atA)).toBeNull();
  });

  test("next to it a shared consumer of the same dispatchers stays exactly-once", async () => {
    const shared = observer("multi:consumer:shared");
    const [atA, atB] = [perInstance(), perInstance()];
    const dispatchers = [
      await stage.dispatcherFor([shared, atA], { instanceId: "mixed-A" }),
      await stage.dispatcherFor([{ ...shared }, atB], { instanceId: "mixed-B" }),
    ];
    await stage.appendWidgets(...numbered(15, "event"));

    await racingPasses(dispatchers, 3);

    for (const { events } of [shared, atA, atB]) expect(events).toHaveLength(15);
  });

  const refused: [string, EventConsumer, string | undefined, RegExp][] = [
    ["no instanceId", perInstance(), undefined, /delivery="per-instance".+instanceId/],
    ["the reserved one", observer("x"), SHARED_INSTANCE_SENTINEL, /reserved sentinel/],
  ];
  test.each(refused)(
    "a dispatcher is refused with %s",
    async (_case, consumer, instanceId, why) => {
      await expect(stage.dispatcherFor([consumer], { instanceId })).rejects.toThrow(why);
    },
  );
});
