import { describe, expect, test } from "bun:test";
import { sleep, waitFor, writtenAt } from "@cosmicdrift/kumiko-testing/helpers";
import { resetEventStore } from "@cosmicdrift/kumiko-testing/stack";
import { asRawClient, deleteMany, selectMany } from "../../db/query.ts";
import { eventConsumerStateTable } from "../event-consumer-state.ts";
import type { ConsumerRecoveryState } from "../event-dispatcher-admin.ts";
import { ConsumerLagError, pruneEvents } from "../event-retention.ts";
import { FORGOTTEN_KEYS_CONSUMER_NAME } from "../forgotten-keys-consumer.ts";
import { observer, pipelineStage, projectionObserver, whileRunning } from "./pipeline-stage.ts";

const LISTEN_GAUGE = "kumiko_event_dispatcher_listen_connected";

describe("a dispatcher that polls every 50 ms", () => {
  const consumer = projectionObserver("observer");
  const slow = projectionObserver("slow-observer");
  const stage = pipelineStage({ observers: [consumer, slow] });
  const running = (run: () => Promise<void>) => whileRunning(stage.dispatcher, run);
  const deliveries = (count: number) =>
    waitFor(() => consumer.events.length >= count, { delays: Array(40).fill(50) });
  const slowTurnsTake = (ms: number) => {
    slow.before = () => sleep(ms);
  };

  test("delivers once it is started, without an explicit pass", async () => {
    await running(async () => {
      await stage.appendWidget("started-delivery");
      await deliveries(1);
      expect(consumer.seen).toEqual(["started-delivery"]);
    });
  });

  test("a handler slower than the poll interval never overlaps with itself", async () => {
    const turns: { start: number; end: number }[] = [];
    slow.before = async () => {
      const start = Date.now();
      await sleep(250);
      turns.push({ start, end: Date.now() });
    };
    await running(async () => {
      await stage.appendWidgets("slow-1", "slow-2", "slow-3");
      await waitFor(() => turns.length >= 3, { delays: Array(50).fill(100) });

      turns.sort((a, b) => a.start - b.start);
      for (const [index, { end }] of turns.slice(0, -1).entries()) {
        expect(turns[index + 1]?.start).toBeGreaterThanOrEqual(end);
      }
    });
  });

  test("a pass reports each consumer's lag and pending gaps", async () => {
    await stage.appendWidget("lag-check");
    await stage.dispatcher.runOnce();

    const caughtUp = {
      [consumer.name]: 0,
      [slow.name]: 0,
      [FORGOTTEN_KEYS_CONSUMER_NAME]: 0,
    };
    expect(stage.lastPerConsumer("kumiko_event_consumer_lag_events")).toEqual(caughtUp);
    const gaps = stage.metric("kumiko_event_consumer_pending_gaps");
    expect(gaps).toHaveLength(stage.metric("kumiko_event_consumer_lag_events").length);
    expect(gaps.filter(({ type, value }) => type !== "gauge.set" || value !== 0)).toEqual([]);
  });

  describe("drain()", () => {
    test("waits for a pass that has not begun any consumer turn yet", async () => {
      await stage.appendWidget("drain-me");
      // Not awaited: the pass is still in its idle pre-check when drain() is called.
      const pass = stage.dispatcher.runOnce();
      await stage.dispatcher.drain();
      expect(consumer.events).toHaveLength(1);
      await pass;
    });

    test("waits for a slow turn and leaves the dispatcher running", async () => {
      slowTurnsTake(300);
      await running(async () => {
        await stage.appendWidget("in-flight");
        await deliveries(1);
        await stage.dispatcher.drain();
        expect(slow.events).toHaveLength(1);

        slowTurnsTake(0);
        await stage.appendWidget("after-drain");
        await deliveries(2);
        expect(consumer.seen[1]).toBe("after-drain");
      });
    });

    test("starts no pass of its own", async () => {
      await stage.appendWidget("not-delivered");
      await stage.dispatcher.drain();
      expect(consumer.events).toEqual([]);
    });
  });

  test("stop() waits for a pass that has not begun any consumer turn yet", async () => {
    const dispatcher = await stage.dispatcherFor([observer("stop-race")]);
    await dispatcher.start();
    let passSettled = false;
    const pass = dispatcher.runOnce().finally(() => {
      passSettled = true;
    });
    await dispatcher.stop();
    expect(passSettled).toBe(true);
    await pass;
  });

  test("neither timer nor NOTIFY starts a pass while background passes are paused", async () => {
    await running(async () => {
      await stage.dispatcher.withBackgroundPassesPaused(async () => {
        await stage.appendWidget("while-paused");
        // Several poll ticks plus the NOTIFY go by.
        await sleep(300);
        expect(consumer.events).toEqual([]);
      });
      await deliveries(1);
      expect(consumer.seen[0]).toBe("while-paused");
    });
  });

  test("resetEventStore on a running dispatcher leaves its consumers registered", async () => {
    await running(async () => {
      for (let cycle = 0; cycle < 5; cycle++) {
        await stage.appendWidget(`cycle-${cycle}`);
        await resetEventStore(stage.stack, ["read_widgets"]);
      }
      await stage.appendWidget("after-cycles");
      await stage.dispatcher.runOnce();
      expect(consumer.seen.at(-1)).toBe("after-cycles");
    });
  });

  describe("start() registers every consumer", () => {
    // Otherwise a prune right after a deploy deletes events a new consumer has not seen.
    test("at cursor 0, so that a prune refuses to delete events they have not seen", async () => {
      await writtenAt(Temporal.Now.instant().subtract({ hours: 240 }), () =>
        stage.append("widget.created"),
      );
      await deleteMany(stage.db, eventConsumerStateTable, { status: "idle" });

      const registered = async () => {
        const rows = await selectMany<ConsumerRecoveryState>(stage.db, eventConsumerStateTable);
        expect(new Set(rows.map(({ name }) => name))).toEqual(
          new Set([consumer.name, slow.name, FORGOTTEN_KEYS_CONSUMER_NAME]),
        );
        const fresh = { lastProcessedEventId: 0n, status: "idle" };
        expect(rows).toMatchObject([fresh, fresh, fresh]);

        await expect(
          pruneEvents(stage.db, { olderThanDays: 1, aggregateTypes: ["widget"] }),
        ).rejects.toBeInstanceOf(ConsumerLagError);
      };
      // A poll tick would deliver the event, after which the prune may rightly delete it.
      await stage.dispatcher.withBackgroundPassesPaused(() => running(registered));
    });

    test("and a second start keeps the cursor it finds", async () => {
      await running(async () => {});
      await stage.setState(consumer, { lastProcessedEventId: 42n });
      await running(async () => {
        expect((await stage.stateOf(consumer))?.lastProcessedEventId).toBe(42n);
      });
    });
  });

  describe("the LISTEN gauge", () => {
    const gauge = () => stage.metric(LISTEN_GAUGE).map(({ value }) => value);
    const connects = () => gauge().filter((value) => value === 1).length;

    test("goes from 0 to 1 on start and back to 0 on stop", async () => {
      await running(async () => {
        expect(gauge().length).toBeGreaterThanOrEqual(2);
        expect(gauge()[0]).toBe(0);
        expect(gauge().at(-1)).toBe(1);
      });
      expect(gauge().at(-1)).toBe(0);
    });

    test("stays 1 when the pre-check fails for another reason than the connection", async () => {
      const rename = (from: string, to: string) =>
        asRawClient(stage.db).unsafe(`ALTER TABLE "${from}" RENAME TO "${to}"`);
      await running(async () => {
        await rename("kumiko_event_consumers", "kumiko_event_consumers_x");
        try {
          await stage.dispatcher.runOnce().catch(() => {});
        } finally {
          await rename("kumiko_event_consumers_x", "kumiko_event_consumers");
        }
        expect(gauge().at(-1)).toBe(1);
      });
    });

    test("reports 1 again after a lost LISTEN connection is re-established", async () => {
      await running(async () => {
        await waitFor(() => connects() >= 1, { delays: Array(40).fill(50) });
        const initialConnects = connects();

        await asRawClient(stage.db).unsafe(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
           WHERE datname = current_database() AND query ILIKE 'listen%'
             AND state = 'idle' AND pid <> pg_backend_pid()`,
        );

        // The driver's reconnect loop includes a backoff.
        await waitFor(() => connects() > initialConnects, { delays: Array(50).fill(200) });
        expect(gauge().at(-1)).toBe(1);
      });
    });
  });
});

// The timer cannot rescue a test here: without NOTIFY nothing arrives within the 5 s waited.
describe("a dispatcher that polls once a minute is woken by NOTIFY", () => {
  const consumer = projectionObserver("observer");
  const stage = pipelineStage({
    observers: [consumer],
    eventDispatcherPollIntervalMs: 60_000,
  });
  const running = (run: () => Promise<void>) => whileRunning(stage.dispatcher, run);
  const within5s = (check: () => void) => waitFor(check, { delays: [100, 500, 1000, 3500] });
  const delivered = (...names: string[]) => within5s(() => expect(consumer.seen).toEqual(names));

  test("when an event is committed", async () => {
    await running(async () => {
      await stage.appendWidget("latency-test");
      await delivered("latency-test");
    });
  });

  test("also after it was started and stopped before", async () => {
    await running(async () => {});
    await running(async () => {});
    await running(async () => {
      await stage.appendWidget("restart-probe");
      await delivered("restart-probe");
    });
  });

  test("for an event committed during a turn", async () => {
    const entered = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    consumer.before = (event) => {
      if (event.payload["name"] !== "gated") return Promise.resolve();
      entered.resolve();
      return gate.promise;
    };
    await running(async () => {
      try {
        await stage.appendWidget("gated");
        await entered.promise;
        await stage.appendWidget("during-turn");
        // Lets the second NOTIFY arrive while the first turn still runs.
        await sleep(300);
      } finally {
        gate.resolve();
      }
      await delivered("gated", "during-turn");
    });
  });

  test("right after a pause of the background passes", async () => {
    await running(async () => {
      await stage.dispatcher.withBackgroundPassesPaused(async () => {
        await stage.appendWidget("during-pause");
        await sleep(300);
        expect(consumer.events).toEqual([]);
      });
      await delivered("during-pause");
    });
  });
});
