import { beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  asRawClient,
  collectTableMetas,
  type DbConnection,
  tableExists,
  writeSnapshotJson,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineEntityCreateHandler,
  defineFeature,
  type EntityDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createDatabase,
  createDbConnection,
  databaseExists,
  dropDatabaseIfExists,
  listDatabaseNamesWithPrefix,
} from "@cosmicdrift/kumiko-framework/internal/stack-support";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { Redis } from "ioredis";
import { noteFeature } from "../../__tests__/seeded-app.ts";
import { setupTestStackForSuite } from "../../helpers/test-stack-for-suite.ts";
import { withEnv } from "../../helpers/with-env.ts";
import { runWithAppSchema, runWithTestRun } from "../../integration-runner.ts";
import {
  adminUrlOf,
  buildTestDbTemplate,
  createTestDb,
  databaseUrlOf,
  dropTestDb,
  dropTestDbTemplates,
  ensureTestDbTemplate,
  requireEnv,
  TEST_DB_TEMPLATE_RUN_ENV,
  testDbTemplatePrefix,
} from "../db.ts";
import { pushEntityProjectionTables } from "../push-entity-projection-tables.ts";
import { createTestRedis } from "../redis.ts";
import {
  createTestRunId,
  ensureCurrentTestRunAlive,
  keepTestRunAlive,
  sweepFinishedTestRuns,
  TEST_RUN_ID_ENV,
  testRunAliveKey,
  testRunQueueNamePrefix,
} from "../test-run.ts";
import { setupTestStack } from "../test-stack.ts";
import { alphaFeature, betaFeature, widerAlphaFeature } from "./app-template-features.ts";

const databaseUrl = requireEnv("TEST_DATABASE_URL");
const redisUrl = requireEnv("REDIS_URL");
const newRunId = () => randomBytes(4).toString("hex");

async function asDatabaseAdmin<T>(run: (db: DbConnection) => Promise<T>): Promise<T> {
  const url = adminUrlOf(databaseUrl);
  const admin = createDbConnection({ url, maxConnections: 1, rowLevelSecurity: "off" });
  try {
    return await run(admin.db);
  } finally {
    await admin.close();
  }
}

const templatesOfRun = (runId: string) =>
  asDatabaseAdmin((db) => listDatabaseNamesWithPrefix(db, testDbTemplatePrefix(runId)));

test("dropTestDb removes a persistent test database that cleanup() keeps", async () => {
  const dbName = `kumiko_test_drop_${newRunId()}`;
  await (await createTestDb({ persistent: true, dbName })).cleanup();

  await asDatabaseAdmin(async (db) => {
    expect(await databaseExists(db, dbName)).toBe(true);
    await dropTestDb(databaseUrl, dbName);
    expect(await databaseExists(db, dbName)).toBe(false);
  });
});

test("createTestRedis returns a connection that is already ready", async () => {
  const testRedis = await createTestRedis();
  try {
    expect(testRedis.redis.status).toBe("ready");
  } finally {
    await testRedis.cleanup();
  }
});

describe("test database templates", () => {
  const NOTES_TABLE = "public.read_testing_notes";

  async function databaseOf(db: DbConnection): Promise<string | undefined> {
    const [row] = await asRawClient(db).unsafe<{ name: string }>(
      "SELECT current_database() AS name",
    );
    return row?.name;
  }

  test("parallel stacks of one run clone one template, each into its own database", async () => {
    let runId: string | undefined;
    let templates: readonly string[] = [];
    const exitCode = await runWithTestRun(async () => {
      runId = process.env[TEST_DB_TEMPLATE_RUN_ENV];
      if (runId === undefined) throw new Error("the run did not set its id");
      const stacks = await Promise.all([
        setupTestStack({ features: [noteFeature] }),
        setupTestStack({ features: [noteFeature] }),
      ]);
      try {
        templates = await templatesOfRun(runId);
        const databases = await Promise.all(stacks.map(({ db }) => databaseOf(db)));
        expect(new Set([...databases, ...templates]).size).toBe(3);
        for (const { db } of stacks) expect(await tableExists(db, NOTES_TABLE)).toBe(true);
      } finally {
        for (const stack of stacks) await stack.cleanup();
      }
      return 0;
    });

    expect(exitCode).toBe(0);
    expect(templates).toHaveLength(1);
    expect(await templatesOfRun(runId ?? "")).toEqual([]);
  });

  test("a stack outside a run builds its schema in place", async () => {
    const stack = await withEnv({ [TEST_DB_TEMPLATE_RUN_ENV]: undefined }, () =>
      setupTestStack({ features: [noteFeature] }),
    );
    try {
      expect(await tableExists(stack.db, NOTES_TABLE)).toBe(true);
    } finally {
      await stack.cleanup();
    }
  });

  test("two builds of one template across the lock build the schema once", async () => {
    const runId = newRunId();
    const template = `${testDbTemplatePrefix(runId)}shared`;
    let schemaBuilds = 0;
    const buildSchema = async (): Promise<void> => {
      schemaBuilds++;
      await new Promise((resolve) => setTimeout(resolve, 50));
    };
    try {
      await Promise.all([
        buildTestDbTemplate(template, buildSchema),
        buildTestDbTemplate(template, buildSchema),
      ]);
      expect(schemaBuilds).toBe(1);
      expect(await templatesOfRun(runId)).toEqual([template]);
    } finally {
      await dropTestDbTemplates(databaseUrl, runId);
    }
  });

  test("a failed build is retried and leaves no build database behind", async () => {
    const runId = newRunId();
    const template = `${testDbTemplatePrefix(runId)}retry`;
    try {
      await expect(
        ensureTestDbTemplate(template, async () => {
          throw new Error("schema build failed");
        }),
      ).rejects.toThrow("schema build failed");
      // The cache entry is cleared by a microtask-chained catch; yield once before retrying.
      await new Promise((resolve) => setTimeout(resolve, 0));
      await ensureTestDbTemplate(template, async () => undefined);
      expect(await templatesOfRun(runId)).toEqual([template]);
    } finally {
      await dropTestDbTemplates(databaseUrl, runId);
    }
  });
});

describe("the app template of a large run", () => {
  /** A run of `fileCount` test files in an app whose migration snapshot lists alpha and beta. */
  async function inAppRun(fileCount: number, run: (runId: string) => Promise<void>) {
    const cwd = mkdtempSync(join(tmpdir(), "kumiko-app-config-"));
    const migrations = join(cwd, "kumiko", "migrations");
    mkdirSync(migrations, { recursive: true });
    writeSnapshotJson(join(migrations, ".snapshot.json"), {
      version: 1,
      generatedAt: "2026-01-01T00:00:00.000Z",
      tables: collectTableMetas([alphaFeature, betaFeature]),
    });
    const files = Array.from({ length: fileCount }, (_, i) => `${i}.integration.test.ts`);
    try {
      await runWithTestRun(() =>
        runWithAppSchema(cwd, files, async () => {
          await run(process.env[TEST_DB_TEMPLATE_RUN_ENV] ?? "");
          return 0;
        }),
      );
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  }

  async function tablesOfStack(options: Parameters<typeof setupTestStack>[0]) {
    const stack = await setupTestStack(options);
    try {
      return {
        alpha: await tableExists(stack.db, "public.read_apptpl_alphas"),
        beta: await tableExists(stack.db, "public.read_apptpl_betas"),
      };
    } finally {
      await stack.cleanup();
    }
  }

  test("stacks with different parts of the app clone one template with the whole schema", async () => {
    await inAppRun(20, async (runId) => {
      const whole = { alpha: true, beta: true };
      expect(await tablesOfStack({ features: [alphaFeature] })).toEqual(whole);
      expect(await tablesOfStack({ features: [betaFeature] })).toEqual(whole);
      expect(await templatesOfRun(runId)).toHaveLength(1);
    });
  });

  test("a table that differs from the app or is missing there gets its own template", async () => {
    await inAppRun(20, async (runId) => {
      await tablesOfStack({ features: [alphaFeature] });
      const wider = await tablesOfStack({ features: [widerAlphaFeature] });
      expect(wider).toEqual({ alpha: true, beta: false });
      const foreign = await tablesOfStack({ features: [noteFeature] });
      expect(foreign).toEqual({ alpha: false, beta: false });
      expect(await templatesOfRun(runId)).toHaveLength(3);
    });
  });

  test("entityTables: false stays without the app's entity tables", async () => {
    await inAppRun(20, async () => {
      const tables = await tablesOfStack({ features: [alphaFeature], entityTables: false });
      expect(tables).toEqual({ alpha: false, beta: false });
    });
  });

  test("a run below the file threshold builds one template per table list", async () => {
    await inAppRun(19, async (runId) => {
      const tables = await tablesOfStack({ features: [alphaFeature] });
      expect(tables).toEqual({ alpha: true, beta: false });
      await tablesOfStack({ features: [betaFeature] });
      expect(await templatesOfRun(runId)).toHaveLength(2);
    });
  });
});

describe("pushEntityProjectionTables on a database that outlives the first boot", () => {
  const dbName = `kumiko_test_colsync_${newRunId()}`;
  const requiredText = createTextField({ personal: false, reason: "test_fixture", required: true });
  const optionalText = createTextField({ personal: false, reason: "test_fixture" });

  const widget = (
    kind: string,
    addedFields: EntityDefinition["fields"] = {},
    indexes: EntityDefinition["indexes"] = [],
  ) =>
    createEntity({
      name: `${kind}-widget`,
      table: `colsync_${kind}_widgets`,
      fields: { name: requiredText, ...addedFields },
      indexes,
    });
  const widgets = (...entities: readonly EntityDefinition[]) =>
    defineFeature("colsync", (r) => {
      for (const entity of entities) {
        r.entity(entity);
        r.writeHandler(
          defineEntityCreateHandler(entity.name, entity, { access: { roles: ["Admin"] } }),
        );
      }
    });

  // Drops the database at the end.
  const firstBoot = setupTestStackForSuite(() => ({
    features: [
      widgets(
        widget("nullable"),
        widget("required"),
        widget("unique"),
        widget("indexed", { code: optionalText }),
      ),
    ],
    dbName,
  }));
  beforeAll(() => pushEntityProjectionTables(firstBoot, firstBoot.registry));

  async function onSecondBoot(
    changed: EntityDefinition,
    run: (stack: Awaited<ReturnType<typeof setupTestStack>>) => Promise<void>,
  ): Promise<void> {
    const stack = await setupTestStack({
      features: [widgets(changed)],
      dbName,
      persistentDb: true,
    });
    try {
      await run(stack);
    } finally {
      await stack.cleanup();
    }
  }

  test("a new nullable field gets its column", async () => {
    await onSecondBoot(widget("nullable", { note: optionalText }), async (stack) => {
      await pushEntityProjectionTables(stack, stack.registry);
      const created = await stack.http.writeOk(
        "colsync:write:nullable-widget:create",
        { name: "a widget", note: "stored in the new column" },
        TestUsers.admin,
      );
      expect(created).toMatchObject({ data: { note: "stored in the new column" } });
    });
  });

  test("a new required field without default is refused, naming the migration before dropdb", async () => {
    await onSecondBoot(widget("required", { serial: requiredText }), async (stack) => {
      const push = pushEntityProjectionTables(stack, stack.registry);
      await expect(push).rejects.toThrow(/serial.*no default/i);
      await expect(push).rejects.toThrow(/default.*eventMigrations.*schema apply.*dropdb/s);
    });
  });

  test.each([
    ["together with its column", "unique"],
    ["on a column the table already has", "indexed"],
  ])("a new unique index is created %s", async (_name, kind) => {
    const changed = widget(kind, { code: optionalText }, [{ columns: ["code"], unique: true }]);
    await onSecondBoot(changed, async (stack) => {
      await pushEntityProjectionTables(stack, stack.registry);
      const create = `colsync:write:${kind}-widget:create`;
      await stack.http.writeOk(create, { name: "first", code: "dup" }, TestUsers.admin);
      const refusal = await stack.http.writeErr(
        create,
        { name: "second", code: "dup" },
        TestUsers.admin,
      );
      expect(refusal.code).toBe("unique_violation");
    });
  });
});

describe("test runs", () => {
  async function withRedis<T>(run: (redis: Redis) => Promise<T>): Promise<T> {
    const redis = new Redis(redisUrl);
    try {
      return await run(redis);
    } finally {
      redis.disconnect();
    }
  }

  test("outside a runner, building a queue prefix marks the run of the process alive", async () => {
    await withEnv({ [TEST_RUN_ID_ENV]: undefined }, async () => {
      const prefix = testRunQueueNamePrefix("alive");
      const runId = await ensureCurrentTestRunAlive(redisUrl);
      expect(prefix).toStartWith(`kt-${runId}-alive-`);
      expect(await withRedis((redis) => redis.exists(testRunAliveKey(runId)))).toBe(1);
    });
  });

  test("a failing first mark is reported on the keeper instead of thrown", async () => {
    const keeper = await keepTestRunAlive("redis://127.0.0.1:1", "0123456789ab");
    try {
      expect(keeper.initialMarkError).toBeInstanceOf(Error);
    } finally {
      keeper.stop();
    }
  });

  test("a sweep removes own and dead runs, keeps live runs, legacy and foreign data", async () => {
    const [ownRun, deadRun, liveRun] = [createTestRunId(), createTestRunId(), createTestRunId()];
    const removedKeys = [
      `kt:${ownRun}:stack1:rate`,
      `bull:kt-${ownRun}-stack1-api:meta`,
      `kt:${deadRun}:stack2:rate`,
      `bull:kt-${deadRun}-chat-1a2b3c4d-worker:id`,
    ];
    const keptKeys = [
      testRunAliveKey(liveRun),
      `kt:${liveRun}:stack3:rate`,
      `bull:kt-${liveRun}-stack3-api:meta`,
      `kt:${generateId().slice(-8)}:legacy`,
      `foreign-${generateId()}:key`,
    ];
    const deadDb = `kumiko_test_${deadRun}_${generateId().slice(-8)}`;
    const deadDbInUse = `kumiko_test_${deadRun}_${generateId().slice(-8)}`;
    const ownTemplateDb = `${testDbTemplatePrefix(ownRun)}fingerprint`;
    const liveDb = `kumiko_test_${liveRun}_${generateId().slice(-8)}`;
    const databases = [deadDb, ownTemplateDb, deadDbInUse, liveDb];

    await withRedis((redis) =>
      asDatabaseAdmin(async (db) => {
        let inUse: ReturnType<typeof createDbConnection> | undefined;
        try {
          for (const key of [...removedKeys, ...keptKeys]) await redis.set(key, "1", "EX", 600);
          for (const name of databases) await createDatabase(db, name);
          inUse = createDbConnection({
            url: databaseUrlOf(databaseUrl, deadDbInUse),
            maxConnections: 1,
            rowLevelSecurity: "off",
          });
          // Any query holds the pool connection open, which is what blocks DROP DATABASE.
          await databaseExists(inUse.db, deadDbInUse);

          const adminDatabaseUrl = adminUrlOf(databaseUrl);
          await sweepFinishedTestRuns({ runId: ownRun, redisUrl, adminDatabaseUrl });

          expect(await redis.exists(...removedKeys)).toBe(0);
          expect(await redis.exists(...keptKeys)).toBe(keptKeys.length);
          const existing = await Promise.all(databases.map((name) => databaseExists(db, name)));
          expect(existing).toEqual([false, false, true, true]);
        } finally {
          await inUse?.close();
          for (const name of databases) await dropDatabaseIfExists(db, name);
          await redis.del(...removedKeys, ...keptKeys);
        }
      }),
    );
  });
});
