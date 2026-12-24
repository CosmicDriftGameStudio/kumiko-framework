import { afterAll, beforeAll, beforeEach } from "bun:test";
import { seedRows, storedEvents } from "@cosmicdrift/kumiko-testing/helpers";
import {
  type CreateTestDbOptions,
  createTestDb,
  type TestDb,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import type { DbConnection, DbRunner, DbTx } from "@cosmicdrift/kumiko-types/db-connection";
import type { UnmanagedTableInput } from "@cosmicdrift/kumiko-types/entity-table-meta-types";
import type { WriteResult } from "@cosmicdrift/kumiko-types/handlers";
import type { WhereObject } from "@cosmicdrift/kumiko-types/where-clause-types";
import {
  createTextField,
  type EntityDefinition,
  type SessionUser,
  SYSTEM_TENANT_ID,
} from "../../engine/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { ensureTemporalPolyfill } from "../../time/polyfill.ts";
import { defineUnmanagedTable, type EntityTableMeta } from "../entity-table-meta.ts";
import { createEventStoreExecutor } from "../event-store-executor.ts";
import { truncateTablesRestartIdentity } from "../queries/test-stack.ts";
import { asRawClient, selectMany, transaction } from "../query.ts";
import { systemScopedRunner, unscopedRunnerOf } from "../row-level-security-scope.ts";
import { buildEntityTable } from "../table-builder.ts";
import { tableToMeta } from "../table-push.ts";
import { createTenantDb, type TenantDb } from "../tenant-db.ts";

type PushableTable = Parameters<typeof unsafePushTables>[1][string];
type ExecutorOptions = Partial<Parameters<typeof createEventStoreExecutor>[2]>;
type StageOptions = CreateTestDbOptions & {
  readonly entities?: readonly EntityDefinition[];
  // Tables without an entity; emptied before every test like the others.
  readonly tables?: readonly PushableTable[];
};

const testFixture = { personal: false, reason: "test_fixture" } as const;
export const plainText = createTextField(testFixture);
export const requiredText = createTextField({ ...testFixture, required: true });
export const encryptedText = createTextField({ ...testFixture, encrypted: true });

/**
 * What keeps tenants apart. A superuser ignores the policies, so only there a hole in the filter
 * of the TenantDb shows; the application role is held by both, like an app.
 */
export const TENANT_LAYERS = [
  { layer: "TenantDb filter alone", applicationRole: false },
  { layer: "TenantDb filter plus row-level security", applicationRole: true },
];

const idColumn = {
  name: "id",
  pgType: "uuid",
  notNull: true,
  primaryKey: true,
  defaultSql: "gen_random_uuid()",
} as const;

type LabelTableOptions = Partial<UnmanagedTableInput> & { readonly tenantIdType?: "uuid" | "text" };

/** A table without an entity: id, tenant_id, label and `columns`; tenants also read system rows. */
export function labelTable(
  tableName: string,
  { columns = [], tenantIdType = "uuid", ...options }: LabelTableOptions = {},
) {
  return defineUnmanagedTable({
    tableName,
    systemRowsReadable: true,
    columns: [
      idColumn,
      { name: "tenant_id", pgType: tenantIdType, notNull: true },
      { name: "label", pgType: "text", notNull: false },
      ...columns,
    ],
    ...options,
  });
}

/** A table shared by all tenants: id and label, no tenant_id. */
export const globalLabelTable = (tableName: string) =>
  defineUnmanagedTable({
    tableName,
    tenancy: "global",
    columns: [idColumn, { name: "label", pgType: "text", notNull: true }],
  });

/** Rows "own" of TestUsers.admin, "foreign" of TestUsers.otherTenant and "system". */
export const seedRowPerTenant = (db: DbRunner, table: EntityTableMeta) =>
  seedRows(db, table, [
    { label: "own", tenantId: TestUsers.admin.tenantId },
    { label: "foreign", tenantId: TestUsers.otherTenant.tenantId },
    { label: "system", tenantId: SYSTEM_TENANT_ID },
  ]);

/** The labels in `table` a runner sees, without any filter of its own. */
export async function labelsOf(db: unknown, { tableName }: EntityTableMeta): Promise<string[]> {
  const rows = await asRawClient(db).unsafe<{ label: string }>(
    `SELECT label FROM "${tableName}" ORDER BY label`,
  );
  return rows.map(({ label }) => label);
}

/** The labels in `table` a TenantDb answers with. */
export async function labelsIn(db: TenantDb, table: EntityTableMeta, where?: WhereObject) {
  const rows = await db.selectMany<{ label: string }>(table, where);
  return rows.map(({ label }) => label).sort();
}

/**
 * One database for the enclosing file or describe; every test starts without rows and events. Like
 * an app it runs as the application role with row-level security on. `db` still sees every tenant's
 * rows, for fixtures and checks; a TenantDb built on it is held to its own tenant. `unscopedDb`
 * sees no tenant row without a scope and is the one for DDL. Same split as on a TestStack.
 */
export function dbStage({ entities = [], tables = [], ...options }: StageOptions = {}) {
  let created: (TestDb & { readonly unscopedDb: DbConnection }) | undefined;
  const allTables = [...entities.map((entity) => buildEntityTable(entity)), ...tables];
  const names = ["kumiko_events", ...allTables.map((table) => tableToMeta(table).tableName)];
  const ready = () => {
    if (!created) throw new Error("dbStage: the database exists only inside hooks and tests");
    return created;
  };
  beforeAll(async () => {
    await ensureTemporalPolyfill();
    const testDb = await createTestDb({ applicationRole: true, ...options });
    created = {
      ...testDb,
      db: systemScopedRunner(testDb.db, "test stage seeds and reads rows across tenants"),
      unscopedDb: testDb.db,
    };
    await unsafePushTables(testDb.db, Object.fromEntries(allTables.entries()));
  });
  afterAll(() => created?.cleanup());
  beforeEach(() => truncateTablesRestartIdentity(ready().unscopedDb, names));
  return {
    get testDb() {
      return ready();
    },
    get db() {
      return ready().db;
    },
    get unscopedDb() {
      return ready().unscopedDb;
    },
  };
}

export const tenantDbOf = (db: DbRunner, { tenantId }: Pick<SessionUser, "tenantId">): TenantDb =>
  createTenantDb({ db, tenantId });

/**
 * The executor of `entity` on a stage or test stack. Its verbs act as TestUsers.admin; `as` binds
 * them to another user or to another db than the user's own tenant.
 */
export function entityStore<TEntity extends EntityDefinition>(
  source: { readonly db: DbRunner },
  entity: TEntity,
  options: ExecutorOptions = {},
) {
  const table = buildEntityTable(entity);
  const entityName = String(entity.name);
  const executor = createEventStoreExecutor(table, entity, { entityName, ...options });
  function as(user: SessionUser, db?: TenantDb) {
    const bind =
      <TInput, TOptions, TResult>(
        verb: (input: TInput, user: SessionUser, db: TenantDb, options?: TOptions) => TResult,
      ) =>
      (input: TInput, verbOptions?: TOptions): TResult =>
        verb(input, user, db ?? tenantDbOf(source.db, user), verbOptions);
    return {
      create: bind(executor.create),
      createMany: bind(executor.createMany),
      update: bind(executor.update),
      updateMany: bind(executor.updateMany),
      delete: bind(executor.delete),
      forget: bind(executor.forget),
      restore: bind(executor.restore),
      list: bind(executor.list),
      detail: bind(executor.detail),
      history: bind(executor.history),
      listAsOf: bind(executor.listAsOf),
    };
  }
  return {
    ...as(TestUsers.admin),
    as,
    table,
    executor,
    /** Creates a row and answers with its id. */
    add: async (values: Record<string, unknown>, user: SessionUser = TestUsers.admin) =>
      (await written(as(user).create(values))).id,
    /** The rows as the table holds them, encrypted values still encrypted. */
    rows: (where: WhereObject = {}) => selectMany<Record<string, unknown>>(source.db, table, where),
    /** The stored events of this entity, oldest first. */
    events: (where: WhereObject = {}) =>
      storedEvents(source.db, { aggregateType: entityName, ...where }),
  };
}

/** What a write answers with; throws when it was refused. */
export async function written<T>(write: Promise<WriteResult<T>>): Promise<T> {
  const result = await write;
  if (!result.isSuccess) throw new Error(`write refused: ${Bun.inspect(result.error)}`);
  return result.data;
}

/** The error a write was refused with; throws when it went through. */
export async function refused(write: Promise<WriteResult<unknown>>) {
  const result = await write;
  if (result.isSuccess) throw new Error(`write went through: ${Bun.inspect(result.data)}`);
  return result.error;
}

/** Error codes of the writes that lost a race; throws unless exactly one of them won. */
export function loserCodes(results: readonly WriteResult<unknown>[]): readonly string[] {
  const codes = results.flatMap((result) => (result.isSuccess ? [] : [result.error.code]));
  if (codes.length !== results.length - 1) throw new Error(`winners: ${Bun.inspect(results)}`);
  return codes;
}

/** Runs `write` on a TenantDb of its own transaction. */
export const inTransaction = <T>(
  db: DbConnection,
  user: SessionUser,
  write: (tx: TenantDb) => Promise<T>,
): Promise<T> => transaction(unscopedRunnerOf(db), (tx) => write(tenantDbOf(tx, user)));

/** A transaction that ran `take` and stays open until `release`, which waits for its commit. */
export async function openTransaction(db: DbConnection, take: (tx: DbTx) => Promise<unknown>) {
  const taken = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  const committed = transaction(db, async (tx) => {
    await take(tx);
    taken.resolve();
    await released.promise;
  });
  await Promise.race([taken.promise, committed]);
  return {
    release: () => {
      released.resolve();
      return committed;
    },
  };
}
