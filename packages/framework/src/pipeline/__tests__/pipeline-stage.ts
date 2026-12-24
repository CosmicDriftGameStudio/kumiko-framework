import { beforeAll, beforeEach } from "bun:test";
import {
  clearTables,
  createRecordingProvider,
  emptyStackBeforeEachTest,
  setupTestStackForSuite,
  sharedWidgetEntity,
  sharedWidgetTable,
} from "@cosmicdrift/kumiko-testing/helpers";
import { type TestStackOptions, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import type { MspErrorMode } from "@cosmicdrift/kumiko-types/projection";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import type { WhereObject } from "@cosmicdrift/kumiko-types/where-clause-types";
import * as z from "zod";
import type { DbConnection, DbTx } from "../../db/connection.ts";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { asRawClient, selectMany, updateMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { createTenantDb, type TenantDb } from "../../db/tenant-db.ts";
import {
  createTextField,
  defineFeature,
  type EntityDefinition,
  type FeatureRegistrar,
  type HandlerContext,
  type SessionUser,
  type WriteResult,
} from "../../engine/index.ts";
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
import { rebuildMultiStreamProjection } from "../msp-rebuild.ts";
import { type RebuildResult, rebuildProjection } from "../projection-rebuild.ts";

type EventInput = Parameters<typeof append>[1];
type StageOptions = Partial<Omit<TestStackOptions, "observability">> & {
  // Each becomes a multi-stream projection of the stage's own feature.
  observers?: readonly Observer[];
  // Events of the stage's own feature, which its handlers may append.
  events?: Readonly<Record<string, z.ZodObject>>;
  // Tables that no feature registers; emptied before every test like the registered ones.
  extraTables?: readonly Parameters<typeof selectMany>[1][];
};

/** What a handler of the stage does for one call. Its answer is the response's data; a write
 * handler may also answer with a WriteResult, e.g. to pass on a refusal. */
type HandlerScript = (ctx: HandlerContext, user: SessionUser) => Promise<unknown>;

const isWriteResult = (answer: unknown): answer is WriteResult =>
  isPlainObject(answer) && typeof answer["isSuccess"] === "boolean";
/** What a write handler answers with for a script. */
export const asWriteResult = (answer: unknown): WriteResult =>
  isWriteResult(answer) ? answer : { isSuccess: true, data: answer ?? {} };

type RebuildOptions = Partial<
  Parameters<typeof rebuildProjection>[1] & Parameters<typeof rebuildMultiStreamProjection>[1]
>;

export const plainText = createTextField({
  personal: false,
  reason: "test_fixture",
  required: true,
});

/** Writes `entity` through its executor (event and row), in the tenant of the given user. */
export function entityWriter(stack: { readonly db: DbConnection }, entity: EntityDefinition) {
  const entityName = String(entity.name);
  const table = buildEntityTable(entity);
  const executor = createEventStoreExecutor(table, entity, { entityName });
  const { admin } = TestUsers;
  const tenantDbOf = ({ tenantId }: SessionUser) => createTenantDb({ db: stack.db, tenantId });
  async function written<T>(result: Promise<WriteResult<T>>): Promise<T> {
    const outcome = await result;
    if (!outcome.isSuccess) throw new Error(`${entityName}: ${outcome.error.message}`);
    return outcome.data;
  }
  return {
    table,
    /** Answers with the new row's id. */
    create: async (values: Record<string, unknown>, user: SessionUser = admin): Promise<string> =>
      (await written(executor.create(values, user, tenantDbOf(user)))).id,
    update: (id: string, changes: Record<string, unknown>, user: SessionUser = admin) =>
      written(
        executor.update({ id, changes }, user, tenantDbOf(user), { skipOptimisticLock: true }),
      ),
    delete: (id: string, user: SessionUser = admin) =>
      written(executor.delete({ id }, user, tenantDbOf(user))),
    restore: (id: string, user: SessionUser = admin) =>
      written(executor.restore({ id }, user, tenantDbOf(user))),
  };
}

export const widgetExecutor = createEventStoreExecutor(sharedWidgetTable, sharedWidgetEntity, {
  entityName: "widget",
});

/** For handlers under test: creates a widget through the given db and answers with its id. */
export async function saveWidget(name: string, user: SessionUser, db: TenantDb): Promise<string> {
  const saved = await widgetExecutor.create({ name }, user, db);
  if (!saved.isSuccess) throw new Error(`widget: ${saved.error.message}`);
  return saved.data.id;
}

/** The rows of a table in an order that only depends on their content. */
export async function rowsOf<TRow = Record<string, unknown>>(
  db: DbConnection,
  table: Parameters<typeof selectMany>[1],
  where: WhereObject = {},
): Promise<readonly TRow[]> {
  const rows = await selectMany<TRow>(db, table, where);
  return rows.toSorted((a, b) => (Bun.inspect(a) < Bun.inspect(b) ? -1 : 1));
}

export type Observer = EventConsumer & {
  // How the projection made of it treats a throwing delivery.
  readonly errorMode?: MspErrorMode;
  // Delivered without an error, in delivery order.
  readonly events: StoredEvent[];
  readonly seen: readonly string[];
  // Widget names whose delivery throws.
  readonly poison: Set<string>;
  // Runs before the event counts as delivered.
  before: ((event: StoredEvent) => Promise<unknown>) | undefined;
};

type ObserverOptions = Partial<EventConsumer> & Pick<Observer, "errorMode">;

/** An event consumer that records what it gets; also usable as a projection via `observers`. */
export function observer(name: string, extra: ObserverOptions = {}): Observer {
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
export const projectionObserver = (name: string, extra?: ObserverOptions): Observer =>
  observer(`stage:projection:${name}`, extra);

/** One stack for the enclosing file or describe block; every test starts with an empty store. */
export function pipelineStage({
  observers = [],
  events = {},
  extraTables = [],
  features = [],
  ...options
}: StageOptions = {}) {
  const metrics = createRecordingProvider();
  const scripts = new Map<string, HandlerScript>();
  /** A write and a query handler `run` for scripts, and how a test calls them over HTTP. */
  function scriptHandlers(feature: string) {
    const access = { roles: ["Admin", "SystemAdmin", "TenantAdmin", "User"] };
    const schema = z.object({ key: z.string() });
    const payloadOf = (script: HandlerScript) => {
      const key = generateId();
      scripts.set(key, script);
      return { key };
    };
    /** The command that runs `script` in a write handler, e.g. for a batch. */
    const commandOf = (script: HandlerScript) => ({
      type: `${feature}:write:run`,
      payload: payloadOf(script),
    });
    const register = (r: FeatureRegistrar) => {
      r.writeHandler({
        name: "run",
        schema,
        access,
        // Scripts may delete for good, which the framework only allows at high risk.
        agent: { risk: "high" },
        handler: async ({ payload, user }, ctx) =>
          asWriteResult(await scripts.get(payload.key)?.(ctx, user)),
      });
      r.queryHandler({
        name: "run",
        schema,
        access,
        handler: async ({ payload, user }, ctx) => scripts.get(payload.key)?.(ctx, user),
      });
    };
    const calls = {
      commandOf,
      /** Runs `script` in a write handler and answers with what it returns. */
      inHandler<T = unknown>(
        script: HandlerScript,
        user: SessionUser = TestUsers.admin,
      ): Promise<T> {
        const { type, payload } = commandOf(script);
        return stack.http.writeOk<T>(type, payload, user);
      },
      /** The same for a script that may be refused. */
      attempt(script: HandlerScript, user: SessionUser = TestUsers.admin): Promise<Response> {
        const { type, payload } = commandOf(script);
        return stack.http.write(type, payload, user);
      },
      inQuery<T = unknown>(script: HandlerScript, user: SessionUser = TestUsers.admin): Promise<T> {
        return stack.http.queryOk<T>(`${feature}:query:run`, payloadOf(script), user);
      },
    };
    return { register, calls };
  }
  const tenantScripts = scriptHandlers("stage");
  const systemScripts = scriptHandlers("stage-system");
  const systemFeature = defineFeature("stage-system", (r) => {
    r.systemScope();
    systemScripts.register(r);
  });
  const widgetFeature = defineFeature("stage", (r) => {
    r.entity(sharedWidgetEntity);
    for (const [name, schema] of Object.entries(events)) {
      r.defineEvent(name, schema, { piiFields: "none" });
    }
    tenantScripts.register(r);
    for (const { name, handler, errorMode } of observers) {
      r.multiStreamProjection({
        name: name.slice(name.lastIndexOf(":") + 1),
        apply: { "widget.created": (event) => handler(event, {}) },
        ...(errorMode && { errorMode }),
      });
    }
  });
  const stack = setupTestStackForSuite(() => ({
    features: [widgetFeature, systemFeature, ...features],
    systemHooks: [],
    ...options,
    observability: metrics,
  }));

  beforeAll(() => unsafePushTables(stack.db, Object.fromEntries(extraTables.entries())));
  emptyStackBeforeEachTest(stack);
  beforeEach(async () => {
    await clearTables(stack.db, extraTables);
    for (const registered of observers) {
      registered.events.length = 0;
      registered.poison.clear();
      registered.before = undefined;
    }
    metrics.reset();
  });

  const widgets = entityWriter(stack, sharedWidgetEntity);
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

    ...tenantScripts.calls,
    /** The same calls into a feature that declares r.systemScope(). */
    system: systemScripts.calls,

    appendWidget: (name: string, user?: SessionUser): Promise<string> =>
      widgets.create({ name }, user),
    async appendWidgets(...names: readonly string[]): Promise<void> {
      for (const name of names) await stage.appendWidget(name);
    },
    // The aggregateType defaults to the first part of the type ("widget.created" → "widget").
    append(
      type: string,
      { db, ...event }: Partial<EventInput> & { db?: DbConnection | DbTx } = {},
    ): Promise<StoredEvent> {
      return append(db ?? stack.db, {
        aggregateId: generateId(),
        aggregateType: type.replace(/[.:].*/, ""),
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

    rows: <TRow = Record<string, unknown>>(
      table: Parameters<typeof selectMany>[1],
      where?: WhereObject,
    ) => rowsOf<TRow>(stack.db, table, where),
    async widgetNames(where?: WhereObject): Promise<readonly string[]> {
      const widgetRows = await rowsOf<{ name: string }>(stack.db, sharedWidgetTable, where);
      return widgetRows.map(({ name }) => name).toSorted();
    },
    // Single- and multi-stream projections alike.
    rebuild(name: string, options: RebuildOptions = {}): Promise<RebuildResult> {
      const rebuildOf = stack.registry.getAllMultiStreamProjections().has(name)
        ? rebuildMultiStreamProjection
        : rebuildProjection;
      const { db, registry } = stack;
      return rebuildOf(name, { db, registry, meter: metrics.meter, ...options });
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
  const commit = async (): Promise<void> => {
    release.resolve();
    await committed;
  };
  return { commit, [Symbol.asyncDispose]: commit };
}
