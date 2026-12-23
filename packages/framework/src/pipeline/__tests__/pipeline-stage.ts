import { beforeEach } from "bun:test";
import {
  createRecordingProvider,
  setupTestStackForSuite,
  sharedWidgetEntity,
  sharedWidgetTable,
} from "@cosmicdrift/kumiko-testing/helpers";
import { resetEventStore, type TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import type { DbConnection, DbTx } from "../../db/connection.ts";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { asRawClient, updateMany } from "../../db/query.ts";
import { createTenantDb } from "../../db/tenant-db.ts";
import { defineFeature } from "../../engine/index.ts";
import { append, type StoredEvent } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";
import { eventConsumerStateTable, SHARED_INSTANCE_SENTINEL } from "../event-consumer-state.ts";
import {
  createEventDispatcher,
  type EventConsumer,
  type EventDispatcher,
  type EventDispatcherOptions,
} from "../event-dispatcher.ts";
import { getConsumerState } from "../event-dispatcher-admin.ts";

type EventInput = Parameters<typeof append>[1];
type StageOptions = Partial<Omit<TestStackOptions, "observability">> & {
  // Each becomes a multi-stream projection of the stage's own feature.
  observers?: readonly Observer[];
};

const widgets = createEventStoreExecutor(sharedWidgetTable, sharedWidgetEntity, {
  entityName: "widget",
});

export type Observer = EventConsumer & {
  // Delivered without an error, in delivery order.
  readonly events: StoredEvent[];
  readonly seen: readonly string[];
  // Widget names whose delivery throws.
  readonly poison: Set<string>;
  // Runs before the event counts as delivered.
  before: ((event: StoredEvent) => Promise<unknown>) | undefined;
};

/** An event consumer that records what it gets; also usable as a projection via `observers`. */
export function observer(name: string, extra: Partial<EventConsumer> = {}): Observer {
  const events: StoredEvent[] = [];
  const poison = new Set<string>();
  const self: Observer = {
    name,
    events,
    poison,
    before: undefined,
    get seen() {
      return events.map((event) => String(event.payload["name"]));
    },
    async handler(event) {
      await self.before?.(event);
      const widget = String(event.payload["name"]);
      if (poison.has(widget)) throw new Error(`event ${event.id} poisoned: ${widget}`);
      events.push(event);
    },
    ...extra,
  };
  return self;
}

/** An observer registered as a projection, named like the consumer the engine derives from it. */
export const projectionObserver = (name: string): Observer => observer(`stage:projection:${name}`);

/** One stack for the enclosing file or describe block; every test starts with an empty store. */
export function pipelineStage({ observers = [], ...options }: StageOptions = {}) {
  const metrics = createRecordingProvider();
  const widgetFeature = defineFeature("stage", (r) => {
    r.entity(sharedWidgetEntity);
    for (const { name, handler } of observers) {
      r.multiStreamProjection({
        name: name.slice(name.lastIndexOf(":") + 1),
        apply: { "widget.created": (event) => handler(event, {}) },
      });
    }
  });
  const stack = setupTestStackForSuite(() => ({
    features: [widgetFeature],
    systemHooks: [],
    ...options,
    observability: metrics,
  }));

  beforeEach(async () => {
    await resetEventStore(stack, options.features ? [] : ["read_widgets"]);
    for (const registered of observers) {
      registered.events.length = 0;
      registered.poison.clear();
      registered.before = undefined;
    }
    metrics.reset();
  });

  const stage = {
    stack,
    get db() {
      return stack.db;
    },
    // The stack's own dispatcher, which runs the registered projections.
    get dispatcher(): EventDispatcher {
      if (!stack.eventDispatcher) throw new Error("the stack has no event consumers");
      return stack.eventDispatcher;
    },

    async appendWidget(name: string, user = TestUsers.admin): Promise<string> {
      const tenantDb = createTenantDb({ db: stack.db, tenantId: user.tenantId });
      const created = await widgets.create({ name }, user, tenantDb);
      if (!created.isSuccess) throw new Error(`widget "${name}" was not created`);
      return String(created.data.id);
    },
    async appendWidgets(...names: readonly string[]): Promise<void> {
      for (const name of names) await stage.appendWidget(name);
    },
    // The aggregateType defaults to the event type's prefix ("widget.created" → "widget").
    append(
      type: string,
      { db, ...event }: Partial<EventInput> & { db?: DbConnection | DbTx } = {},
    ): Promise<StoredEvent> {
      return append(db ?? stack.db, {
        aggregateId: generateId(),
        aggregateType: type.slice(0, type.indexOf(".")),
        tenantId: TestUsers.admin.tenantId,
        expectedVersion: 0,
        type,
        payload: {},
        metadata: { userId: TestUsers.admin.id },
        ...event,
      });
    },

    // A dispatcher of its own, driven by runOnce(): the timer never fires within a test.
    async dispatcherFor(
      consumers: readonly EventConsumer[],
      overrides: Partial<EventDispatcherOptions> = {},
    ): Promise<EventDispatcher> {
      const dispatcher = createEventDispatcher({
        db: stack.db,
        consumers,
        context: { db: stack.db, redis: stack.redis.redis, registry: stack.registry },
        pollIntervalMs: 60_000,
        meter: metrics.meter,
        ...overrides,
      });
      await dispatcher.ensureRegistered();
      return dispatcher;
    },

    stateOf: ({ name }: { name: string }, instanceId?: string) =>
      getConsumerState(stack.db, name, instanceId),
    setState: ({ name }: { name: string }, state: Record<string, unknown>) =>
      updateMany(stack.db, eventConsumerStateTable, state, { name }),
    async pendingGapsOf({ name }: { name: string }) {
      type Row = { gaps: readonly { from: string; to: string }[]; kind: string };
      const [row] = await asRawClient(stack.db).unsafe<Row>(
        `SELECT pending_gaps AS gaps, jsonb_typeof(pending_gaps) AS kind
         FROM kumiko_event_consumers WHERE name = $1 AND instance_id = $2`,
        [name, SHARED_INSTANCE_SENTINEL],
      );
      // A double-encoded write lands as a jsonb string scalar, not an array.
      if (row?.kind !== "array") throw new Error(`pending_gaps of ${name} is jsonb ${row?.kind}`);
      return row.gaps;
    },

    metric: (name: string) => metrics.metricEvents.filter((event) => event.name === name),
    lastPerConsumer: (name: string): Record<string, number> =>
      Object.fromEntries(
        stage.metric(name).map(({ labels, value }) => [String(labels?.["consumer"]), value]),
      ),
  };
  return stage;
}

export async function passes(dispatcher: EventDispatcher, count: number): Promise<void> {
  for (let pass = 0; pass < count; pass++) await dispatcher.runOnce();
}

export async function whileRunning(
  dispatcher: EventDispatcher,
  run: () => Promise<void>,
): Promise<void> {
  await dispatcher.start();
  try {
    await run();
  } finally {
    await dispatcher.stop();
  }
}

/** Runs `write` in a transaction held open until `commit()`: ids taken, rows not visible. */
export async function heldOpen(db: DbConnection, write: (tx: DbTx) => Promise<unknown>) {
  const written = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const committed = db.begin(async (tx: DbTx) => {
    await write(tx);
    written.resolve();
    await release.promise;
  });
  await Promise.race([written.promise, committed]);
  return {
    async commit(): Promise<void> {
      release.resolve();
      await committed;
    },
  };
}
