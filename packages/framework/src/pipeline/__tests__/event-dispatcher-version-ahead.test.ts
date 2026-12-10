// A newer-schema event on a pod still running the old release is held, with or without
// skipApplyErrors; skipping it would lose the event until a rebuild. Unit-level: deliverEvents is pure.

import { beforeAll, describe, expect, test } from "bun:test";
import type { AppContext } from "../../engine/types/index.ts";
import { EventVersionAheadError } from "../../event-store/errors.ts";
import { ensureTemporalPolyfill } from "../../time/polyfill.ts";
import type { EventConsumer } from "../event-dispatcher.ts";
import {
  type ConsumerStateRow,
  deliverEvents,
  type StoredEventRow,
} from "../event-dispatcher-delivery.ts";

beforeAll(async () => {
  await ensureTemporalPolyfill();
});

function contextWithWarnings(warnings: string[]): AppContext {
  return {
    db: {} as unknown as AppContext["db"],
    redis: {} as unknown as AppContext["redis"],
    registry: {} as unknown as AppContext["registry"],
    log: { warn: (message: string) => warnings.push(message) },
  } as unknown as AppContext;
}

function stubEvent(id: bigint): StoredEventRow {
  return {
    id,
    aggregateId: "agg-1",
    aggregateType: "widget",
    tenantId: "tenant-1",
    version: 1,
    type: "widget.created",
    eventVersion: 2,
    payload: {},
    metadata: { userId: "system" },
    createdAt: Temporal.Now.instant(),
    createdBy: "system",
  };
}

function stubState(): ConsumerStateRow {
  return {
    name: "consumer",
    instanceId: "shared",
    lastProcessedEventId: 0n,
    status: "idle",
    attempts: 0,
    rearmCount: 0,
    pendingGaps: [],
    lastFailedEventId: null,
    lastError: null,
    updatedAt: Temporal.Now.instant(),
  };
}

function consumerRejectingAhead(skipApplyErrors: boolean): EventConsumer {
  return {
    name: "ahead-consumer",
    errorPolicy: skipApplyErrors ? { skipApplyErrors: true } : {},
    handler: async (event) => {
      throw new EventVersionAheadError("widget.created", String(event.id), 2, 1);
    },
  };
}

describe("deliverEvents: event newer than this release", () => {
  for (const skipApplyErrors of [false, true]) {
    test(`holds without burning an attempt (skipApplyErrors: ${skipApplyErrors})`, async () => {
      const warnings: string[] = [];
      const outcome = await deliverEvents(
        consumerRejectingAhead(skipApplyErrors),
        [stubEvent(1n), stubEvent(2n)],
        contextWithWarnings(warnings),
        10,
        stubState(),
      );

      expect(outcome.cursor).toBe(0n);
      expect(outcome.attempts).toBe(0);
      expect(outcome.deadLettered).toBe(false);
      expect(outcome.processed).toBe(0);
      expect(outcome.failed).toBe(1);
      expect(outcome.failedEventId).toBe(1n);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain("newer than this release knows");
    });
  }

  test("a skipping consumer still skips an ordinary apply error", async () => {
    const consumer: EventConsumer = {
      name: "skipper",
      errorPolicy: { skipApplyErrors: true },
      handler: async () => {
        throw new Error("bad payload");
      },
    };

    const outcome = await deliverEvents(
      consumer,
      [stubEvent(1n)],
      contextWithWarnings([]),
      10,
      stubState(),
    );

    expect(outcome.cursor).toBe(1n);
    expect(outcome.failedEventId).toBeNull();
  });
});
