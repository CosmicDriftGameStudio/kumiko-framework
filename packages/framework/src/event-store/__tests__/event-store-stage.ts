import { afterAll, afterEach, beforeAll, beforeEach } from "bun:test";
import {
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestDb,
  type TestDb,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import {
  configurePiiSubjectKms,
  decryptPiiValueForSubject,
  encryptPiiValueForSubject,
  InMemoryKmsAdapter,
  PII_CIPHERTEXT_PREFIX,
} from "../../crypto/index.ts";
import type { DbConnection, DbRunner } from "../../db/index.ts";
import { backfillEventPiiEncryption } from "../../db/queries/backfill-pii.ts";
import { withEsMaintenance } from "../../db/queries/es-maintenance.ts";
import { asRawClient } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { createRegistry, defineFeature } from "../../engine/index.ts";
import type { FeatureDefinition, TenantId } from "../../engine/types/index.ts";
import { generateId as uuid } from "../../utils/index.ts";
import { append, loadAggregate } from "../event-store.ts";

export const tenantA: TenantId = uuid();
export const tenantB: TenantId = uuid();
export const userA = uuid();

type EventInput = Parameters<typeof append>[1];
type LoadOptions = Parameters<typeof loadAggregate>[3];
type AddOptions = Partial<Omit<EventInput, "metadata">> & {
  metadata?: Partial<EventInput["metadata"]>;
  db?: DbRunner;
};
type StageOptions = {
  applicationRole?: boolean;
  create?: (db: DbConnection) => Promise<void>;
  // Emptied before each test, together with the event store's own tables.
  tables?: readonly string[];
};

// One database for the enclosing file or describe block; every test starts with an empty store.
export function eventStoreStage({ applicationRole, create, tables = [] }: StageOptions = {}) {
  let testDb: TestDb;
  const emptied = ["kumiko_events", "kumiko_snapshots", "kumiko_archived_streams", ...tables];

  beforeAll(async () => {
    testDb = await createTestDb({ applicationRole });
    await create?.(testDb.db);
  });
  afterAll(() => testDb.cleanup());
  beforeEach(async () => {
    await withEsMaintenance(testDb.db, (tx) =>
      asRawClient(tx).unsafe(`TRUNCATE ${emptied.join(", ")} RESTART IDENTITY CASCADE`),
    );
  });

  const sql = <TRow>(query: string, params: readonly unknown[] = [], db: DbRunner = testDb.db) =>
    asRawClient(db).unsafe<TRow>(query, params);

  // The aggregateType is the event type's prefix ("cart.itemAdded" → "cart").
  const add = (
    aggregateId: string,
    expectedVersion: number,
    type: string,
    { metadata, db = testDb.db, ...event }: AddOptions = {},
  ) =>
    append(db, {
      aggregateId,
      aggregateType: type.slice(0, type.indexOf(".")),
      tenantId: tenantA,
      expectedVersion,
      type,
      payload: {},
      metadata: { userId: userA, ...metadata },
      ...event,
    });

  const load = (aggregateId: string, tenantId = tenantA, options?: LoadOptions) =>
    loadAggregate(testDb.db, aggregateId, tenantId, options);

  return {
    get testDb() {
      return testDb;
    },
    get db() {
      return testDb.db;
    },
    sql,
    add,
    load,
    async addAll(aggregateId: string, types: readonly string[], options?: AddOptions) {
      for (const [version, type] of types.entries()) {
        await add(aggregateId, version, type, options);
      }
    },
    async countEvents(): Promise<number | undefined> {
      return (await sql<{ n: number }>("SELECT count(*)::int AS n FROM kumiko_events"))[0]?.n;
    },
  };
}

export const caught = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => undefined,
    (error: unknown) => error,
  );

export type Fields = Record<string, unknown>;
type Subject = Parameters<typeof encryptPiiValueForSubject>[1];

export const REKEY = {
  resolveOwnerFromProjection: true,
  rekeyTenantKeyedOwnerFields: true,
} as const;

export const keyedUnder = {
  user: (id: string) => `${PII_CIPHERTEXT_PREFIX}user:${id}:`,
  tenant: (id: string) => `${PII_CIPHERTEXT_PREFIX}tenant:${id}:`,
  record: (entity: string, id: string) => `${PII_CIPHERTEXT_PREFIX}record:${entity}:${id}:`,
};

// Legacy events are appended in the plaintext era, so the KMS stays off until armKms().
export function piiBackfillStage(
  entities: readonly EntityDefinition[],
  features: readonly FeatureDefinition[] = [],
) {
  const entityFeature = defineFeature("backfilled", (r) => {
    for (const entity of entities) r.entity(entity);
  });
  const registry = createRegistry([entityFeature, ...features]);
  let kms: InMemoryKmsAdapter;
  const kmsContext = { requestId: "test" };

  const stage = eventStoreStage({
    tables: entities.map((entity) => buildEntityTable(entity).tableName),
    create: async (db) => {
      for (const entity of entities) await unsafeCreateEntityTable(db, entity, entity.name);
    },
  });
  const resetKeys = () => {
    resetPiiSubjectKmsForTests();
    resetBlindIndexKeyForTests();
  };
  beforeEach(resetKeys);
  afterEach(resetKeys);

  const payloadOf = async (id: string, index = 0): Promise<Fields> =>
    (await stage.load(id))[index]?.payload ?? {};

  return {
    stage,
    payloadOf,
    get kms() {
      return kms;
    },
    armKms() {
      kms = new InMemoryKmsAdapter();
      configurePiiSubjectKms(kms);
    },
    backfill: (options?: Parameters<typeof backfillEventPiiEncryption>[2]) =>
      backfillEventPiiEncryption(stage.db, registry, options),
    async created(entity: string, fields: Fields, id: string = uuid()): Promise<string> {
      await stage.add(id, 0, `${entity}.created`, { payload: { id, ...fields } });
      return id;
    },
    updated: (id: string, entity: string, changes: Fields, previous: Fields, version = 1) =>
      stage.add(id, version, `${entity}.updated`, { payload: { changes, previous } }),
    async fieldOf(id: string, field: string, index = 0, section?: "changes" | "previous") {
      const payload = await payloadOf(id, index);
      const holder = section === undefined ? payload : Object(payload[section]);
      return String(holder[field]);
    },
    forgotten: (id: string, entity: string, previous: Fields) =>
      stage.add(id, 1, `${entity}.forgotten`, { payload: { previous: { id, ...previous } } }),
    erase: (subject: Parameters<InMemoryKmsAdapter["eraseKey"]>[0]) => kms.eraseKey(subject),
    encrypt: (subject: Subject, value: string, field: string) =>
      encryptPiiValueForSubject(kms, subject, value, kmsContext, field),
    decrypt: (value: string, field: string) =>
      decryptPiiValueForSubject(kms, value, kmsContext, field),
  };
}
