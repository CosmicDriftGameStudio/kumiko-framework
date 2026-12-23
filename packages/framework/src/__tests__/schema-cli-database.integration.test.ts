// `kumiko schema` against a database: apply, status, baseline, the live part of `validate`,
// projection rebuilds and the encryption keys `apply` resolves for them.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { ProjectionDefinition } from "@cosmicdrift/kumiko-types/projection";
import {
  computeBlindIndex,
  configureBlindIndexKey,
  configuredBlindIndexKey,
  decodeBlindIndexKey,
  resetBlindIndexKeyForTests,
} from "../crypto/blind-index.ts";
import {
  configuredPiiSubjectKms,
  resetPiiSubjectKmsForTests,
} from "../crypto/pii-field-encryption.ts";
import { dbStage, entityStore, requiredText } from "../db/__tests__/db-stage.ts";
import { integer, table as pgTable, uuid } from "../db/dialect.ts";
import { asRawClient, selectMany } from "../db/query.ts";
import { tableExists } from "../db/schema-inspection.ts";
import { createEntity, createTextField, defineApply, defineFeature } from "../engine/index.ts";
import type { RunSchemaCliOptions } from "../schema-cli/shared.ts";
import {
  databaseUrlOf,
  schemaApps,
  schemaFile,
  tableMeta,
  UNREACHABLE_DATABASE,
} from "./framework-stage.ts";

const COUNTER_TABLE = "read_apply_items_per_group";
const itemEntity = createEntity({
  name: "apply-item",
  table: "read_apply_items",
  fields: { groupId: requiredText, name: requiredText },
  softDelete: true,
});
const counterTable = pgTable(COUNTER_TABLE, {
  groupId: uuid("group_id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  itemCount: integer("item_count").notNull().default(0),
});
const counterProjection: ProjectionDefinition = {
  name: "items-per-group",
  source: "apply-item",
  table: counterTable,
  apply: {
    "apply-item.created": defineApply<{ groupId: string }>(async (event, tx) => {
      await asRawClient(tx).unsafe(
        `INSERT INTO "${COUNTER_TABLE}" (group_id, tenant_id, item_count)
         VALUES ($1::uuid, $2::uuid, 1)
         ON CONFLICT (group_id) DO UPDATE SET item_count = ${COUNTER_TABLE}.item_count + 1`,
        [event.payload.groupId, event.tenantId],
      );
    }),
  },
};
const PERSON_TABLE = "read_kms_slots_persons";
const personEntity = createEntity({
  name: "person",
  table: PERSON_TABLE,
  fields: { email: createTextField({ required: true, personal: "self", find: "exact" }) },
});
const feature = defineFeature("applytest", (r) => {
  r.entity(itemEntity);
  r.entity(personEntity);
  r.projection(counterProjection);
});

// Whoever runs migrations owns the tables, so this suite does not run as the application role.
const stage = dbStage({
  applicationRole: false,
  entities: [itemEntity, personEntity],
  tables: [counterTable],
});
const items = entityStore(stage, itemEntity);
const persons = entityStore(stage, personEntity);
const databaseUrl = () => databaseUrlOf(stage.testDb);
const newApp = schemaApps(databaseUrl);
const sql = (statement: string) => asRawClient(stage.unscopedDb).unsafe(statement);
const exists = (table: string) => tableExists(stage.unscopedDb, table);

// The database is shared: no test may find migrations or queued rebuilds of another one.
beforeEach(async () => {
  await sql(`DROP TABLE IF EXISTS "_kumiko_migrations", "kumiko_pending_rebuilds", "cli_probe"`);
});

/** An app with one generated migration for `tableName`. */
async function generatedApp(tableName: string, textColumns?: readonly string[]) {
  const app = newApp({ "schema.ts": schemaFile(tableMeta(tableName, textColumns)) });
  expect((await app.run("generate init")).code).toBe(0);
  return app;
}

async function appliedApp(tableName: string, textColumns?: readonly string[]) {
  const app = await generatedApp(tableName, textColumns);
  expect((await app.run("apply")).code).toBe(0);
  return app;
}

type App = ReturnType<typeof newApp>;

/** What `status` says; it exits 1 as long as something is pending, so that CI can stop there. */
async function expectStatus(app: App, applied: number, pending: number) {
  const { code, log, err } = await app.run("status");
  expect({ code, err }).toEqual({ code: pending === 0 ? 0 : 1, err: "" });
  expect(log).toContain(`${applied} applied`);
  expect(log).toContain(`${pending} pending`);
}

describe("apply, status and baseline", () => {
  test("a pending migration is applied once; status only reports", async () => {
    const app = await generatedApp("tbl_apply_ok");
    await expectStatus(app, 0, 1);
    expect(await exists("_kumiko_migrations")).toBe(false);
    expect(await exists("tbl_apply_ok")).toBe(false);

    const first = await app.run("apply");
    expect(first).toMatchObject({ code: 0, err: "" });
    expect(first.log).toContain("Applied 1");
    expect(await exists("tbl_apply_ok")).toBe(true);
    await expectStatus(app, 1, 0);

    const second = await app.run("apply");
    expect(second).toMatchObject({ code: 0, err: "" });
    expect(second.log).toContain("already applied");
    await expectStatus(app, 1, 0);
  });

  // Without them the first event-store access of a new app fails on a missing kumiko_events.
  test("apply creates the framework tables on an empty database", async () => {
    const frameworkTables = [
      "kumiko_events",
      "kumiko_snapshots",
      "kumiko_archived_streams",
      "kumiko_event_consumers",
      "kumiko_projections",
    ];
    const present = () => Promise.all(frameworkTables.map((name) => exists(`public.${name}`)));
    await sql(`DROP TABLE IF EXISTS ${frameworkTables.join(", ")} CASCADE`);
    expect(await present()).toEqual(frameworkTables.map(() => false));
    await appliedApp("tbl_infra");
    expect(await present()).toEqual(frameworkTables.map(() => true));
  });

  test("baseline marks migrations as applied without running their SQL", async () => {
    const app = await generatedApp("tbl_baseline");
    const { code, log } = await app.run("baseline");
    expect(code).toBe(0);
    expect(log).toContain("Marked 1 migration(s) as applied");
    expect(await exists("tbl_baseline")).toBe(false);
    await expectStatus(app, 1, 0);
  });

  test("status without kumiko/migrations has nothing to report and exits 0", async () => {
    const { code, log } = await newApp({}).run("status");
    expect(code).toBe(0);
    expect(log).toContain("No kumiko/migrations/");
  });

  // Never "0 applied": that would read as a fresh database.
  test("an unreachable database fails status and validate without naming the login", async () => {
    const app = await generatedApp("tbl_unreachable");
    const env = { DATABASE_URL: UNREACHABLE_DATABASE };
    const status = await app.run("status", undefined, env);
    expect(status.code).toBe(1);
    expect(status.err).toContain("  ✗ schema status failed:");
    expect(status.log + status.err).not.toContain("applied");

    const validate = await app.run("validate", undefined, env);
    expect(validate.code).toBe(1);
    expect(validate.err).toContain("✗ row-level security");
    for (const { log, err } of [status, validate]) {
      expect(log + err).not.toContain("nobody:nope@");
    }
  });
});

// A dropped framework table used to stay forever behind a commented-out DROP.
test("a retired framework table is reported by status, dropped by generate and apply", async () => {
  const app = await generatedApp("tbl_retired_keep");
  app.write(
    "migrations/0002_legacy_job_runs.sql",
    `CREATE TABLE IF NOT EXISTS "read_job_runs" ("id" uuid PRIMARY KEY);
-- DESTRUCTIVE: DROP TABLE IF EXISTS "read_job_runs";  -- uncomment + ensure backup
`,
  );
  expect((await app.run("apply")).code).toBe(0);
  expect(await exists("read_job_runs")).toBe(true);
  const before = await app.run("status");
  expect(before.log).toContain("read_job_runs");
  expect(before.log).toContain("retired framework table");

  expect((await app.run("generate retire_job_runs")).code).toBe(0);
  expect(app.migrations()?.["migrations/0003_retire_job_runs.sql"]).toMatch(
    /^DROP TABLE IF EXISTS "read_job_runs";$/m,
  );
  expect(await exists("read_job_runs")).toBe(true);
  expect((await app.run("apply")).code).toBe(0);
  expect(await exists("read_job_runs")).toBe(false);
  expect(await exists("tbl_retired_keep")).toBe(true);

  const after = await app.run("status");
  expect(after.code).toBe(0);
  expect(after.log).not.toContain("retired framework table");
  expect((await app.run("generate again")).log).toContain("No schema changes detected");
  expect((await app.run("validate")).code).toBe(0);
});

describe("validate checks row-level security in the live database", () => {
  test("a table of the app without it is reported", async () => {
    const app = await appliedApp("tbl_validate_live", ["tenant_id"]);
    const { code, log } = await app.run("validate");
    expect(code).toBe(0);
    expect(log).toContain("row-level security: live database matches");

    await sql(
      `ALTER TABLE "tbl_validate_live" NO FORCE ROW LEVEL SECURITY, DISABLE ROW LEVEL SECURITY`,
    );
    const gap = await app.run("validate");
    expect(gap.code).toBe(1);
    expect(gap.err).toContain("✗ row-level security");
    expect(gap.err).toContain("tbl_validate_live (ENABLE ROW LEVEL SECURITY");
  });

  test("an unprotected table of another app in the same database is not", async () => {
    const app = await appliedApp("tbl_validate_shared", ["tenant_id"]);
    await sql(`CREATE TABLE "tbl_other_app" ("id" uuid PRIMARY KEY, "tenant_id" uuid NOT NULL)`);
    const { code, log, err } = await app.run("validate");
    expect(code).toBe(0);
    expect(log).toContain("tables of other apps sharing the database are not checked");
    expect(err).not.toContain("tbl_other_app");
  });
});

/** An app whose only migration changes nothing but asks for a rebuild of `tables`. */
const appWithRebuildOf = (tables: readonly string[]) =>
  newApp({
    "migrations/0001_touch.sql": "SELECT 1;\n",
    "migrations/0001_touch.rebuild.json": JSON.stringify({ version: 1, tables }),
  });

describe("apply rebuilds the projections a migration touched", () => {
  const groupId = "00000000-0000-4000-8000-0000000000a1";
  const withFeatures: RunSchemaCliOptions = { features: [feature], kmsSlots: [] };
  const counters = async () =>
    (await selectMany<{ itemCount: number }>(stage.db, counterTable, { groupId })).map(
      ({ itemCount }) => itemCount,
    );

  test.each([
    { given: "features and a marker", app: () => appWithRebuildOf([COUNTER_TABLE]), rebuilt: [1] },
    {
      given: "no features",
      app: () => appWithRebuildOf([COUNTER_TABLE]),
      options: {},
      rebuilt: [],
    },
    {
      given: "no marker",
      app: () => newApp({ "migrations/0001_touch.sql": "SELECT 1;\n" }),
      rebuilt: [],
    },
    {
      given: "a marker for a table no projection fills",
      app: () => appWithRebuildOf(["read_nonexistent_table"]),
      rebuilt: [],
    },
  ])("$given: counters $rebuilt", async ({ app, options = withFeatures, rebuilt }) => {
    // No pipeline runs on this append, so only a rebuild can fill the projection.
    await items.add({ groupId, name: "x" });
    expect(await counters()).toEqual([]);
    const { code, log } = await app().run("apply", options);
    expect(code).toBe(0);
    expect(await counters()).toEqual([...rebuilt]);
    const reported = ["Rebuild 1 Projection", "(1 events"].filter((part) => log.includes(part));
    expect(reported).toHaveLength(rebuilt.length * 2);
    expect(log.includes("Rebuild")).toBe(rebuilt.length > 0);
  });
});

describe("apply resolves the encryption keys the app declares", () => {
  const KEK = Buffer.alloc(32, 1).toString("base64");
  const BLIND_INDEX_KEY = Buffer.alloc(32, 2).toString("base64");
  const bothSlots = ["PLATFORM_KEK", "KUMIKO_BLIND_INDEX_KEY"] as const;
  const noKeys = {
    SUBJECT_KEYS_DATABASE_URL: undefined,
    PLATFORM_KEK: undefined,
    PLATFORM_KEK_CIPHERTEXT: undefined,
    PLATFORM_KEK_PREVIOUS: undefined,
    PLATFORM_KEK_PREVIOUS_CIPHERTEXT: undefined,
    PLATFORM_KEK_PREVIOUS_VERSION: undefined,
    PLATFORM_KEK_KMS_KEY_ID: undefined,
    PLATFORM_KEK_KMS_TOKEN: undefined,
    PLATFORM_KEK_KMS_REGION: undefined,
    KUMIKO_BLIND_INDEX_KEY: undefined,
    KUMIKO_BLIND_INDEX_KEY_CIPHERTEXT: undefined,
  };
  const keyManager = {
    PLATFORM_KEK_CIPHERTEXT: "ct-platform-kek",
    PLATFORM_KEK_KMS_KEY_ID: "key-1",
    PLATFORM_KEK_KMS_TOKEN: "token-1",
  };
  const plainKeys = { PLATFORM_KEK: KEK, KUMIKO_BLIND_INDEX_KEY: BLIND_INDEX_KEY };

  const realFetch = globalThis.fetch;
  let decrypted: string[] = [];
  /** The Key Manager is outside; everything behind its answer runs for real. */
  function answerDecrypt(plaintexts: Readonly<Record<string, string>>): void {
    decrypted = [];
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      const { ciphertext } = JSON.parse(String(init?.body));
      decrypted.push(ciphertext);
      const plaintext = plaintexts[ciphertext];
      return plaintext === undefined
        ? Response.json({ message: "not found" }, { status: 404 })
        : Response.json({ plaintext });
    }) as typeof fetch;
  }
  const resetKeys = () => {
    resetBlindIndexKeyForTests();
    resetPiiSubjectKmsForTests();
  };
  afterEach(() => {
    globalThis.fetch = realFetch;
    resetKeys();
  });

  const probeApp = () =>
    newApp({ "migrations/0001_probe.sql": "CREATE TABLE cli_probe (id integer);\n" });
  function expectNoSecretIn({ log, err }: { readonly log: string; readonly err: string }): void {
    for (const secret of [KEK, BLIND_INDEX_KEY, "token-1", databaseUrl()]) {
      expect(log + err).not.toContain(secret);
    }
  }

  // The keys have to reach the singletons a rebuild reads.
  const blindIndexKey = decodeBlindIndexKey(BLIND_INDEX_KEY);
  test.each([
    {
      given: "every declared slot from its ciphertext",
      env: { ...keyManager, KUMIKO_BLIND_INDEX_KEY_CIPHERTEXT: "ct-blind-index" },
      ownKeyDatabase: true,
      options: { kmsSlots: bothSlots },
      messages: ["PLATFORM_KEK source=key-manager", "KUMIKO_BLIND_INDEX_KEY source=key-manager"],
      asked: ["ct-blind-index", "ct-platform-kek"],
      wired: { blindIndexKey, kms: true },
    },
    {
      given: "no slot declared: the ciphertexts stay untouched, nothing is wired",
      env: { ...keyManager, KUMIKO_BLIND_INDEX_KEY_CIPHERTEXT: "ct-blind-index" },
      ownKeyDatabase: false,
      options: { kmsSlots: [] },
      messages: [],
      asked: [],
      wired: { blindIndexKey: undefined, kms: false },
    },
    {
      given: "one slot declared: the ciphertext of the previous key stays untouched",
      env: {
        ...keyManager,
        PLATFORM_KEK_PREVIOUS_CIPHERTEXT: "ct-platform-kek-previous",
        KUMIKO_BLIND_INDEX_KEY: BLIND_INDEX_KEY,
      },
      ownKeyDatabase: true,
      options: { kmsSlots: ["PLATFORM_KEK"] as const },
      messages: [],
      asked: ["ct-platform-kek"],
      wired: { blindIndexKey, kms: true },
    },
    {
      given: "plaintext mode: the reason is logged and nothing wired, even with keys at hand",
      env: plainKeys,
      ownKeyDatabase: true,
      options: {
        kmsSlots: bothSlots,
        kmsMode: { plaintextReason: "demo without customer data" },
      },
      messages: ["demo without customer data"],
      asked: [],
      wired: { blindIndexKey: undefined, kms: false },
    },
  ])("$given", async ({ env, ownKeyDatabase, options, messages, asked, wired }) => {
    answerDecrypt({ "ct-platform-kek": KEK, "ct-blind-index": BLIND_INDEX_KEY });
    const result = await probeApp().run(
      "apply",
      { features: [feature], ...options },
      {
        ...noKeys,
        ...env,
        SUBJECT_KEYS_DATABASE_URL: ownKeyDatabase ? databaseUrl() : undefined,
      },
    );
    expect(result).toMatchObject({ code: 0, err: "" });
    for (const message of messages) expect(result.log).toContain(message);
    expectNoSecretIn(result);
    expect(decrypted.sort()).toEqual([...asked]);
    expect({
      blindIndexKey: configuredBlindIndexKey(),
      kms: configuredPiiSubjectKms() !== undefined,
    }).toEqual(wired);
    expect(await exists("cli_probe")).toBe(true);
  });

  test.each([
    {
      given: "features without kmsSlots",
      env: keyManager,
      options: {},
      message: "kmsSlots",
      asked: [],
    },
    {
      given: "a Key Manager that refuses",
      env: keyManager,
      options: { kmsSlots: ["PLATFORM_KEK"] },
      message: "PLATFORM_KEK_CIPHERTEXT: Key Manager decrypt failed for key key-1",
      asked: ["ct-platform-kek"],
    },
    {
      given: 'kmsMode "required" without keys',
      env: {},
      options: { kmsSlots: [], kmsMode: "required" },
      message: "PLATFORM_KEK",
      asked: [],
    },
    {
      given: "plaintext mode with a blank reason",
      env: {},
      options: { kmsSlots: [], kmsMode: { plaintextReason: " " } },
      message: "kmsMode.plaintextReason must name a reason",
      asked: [],
    },
  ])("$given exits 1 before any migration", async ({ env, options, message, asked }) => {
    answerDecrypt({});
    const app = probeApp();
    // Reflect.apply is untyped, like a caller in JavaScript: the options type forbids one of these.
    const result = await Reflect.apply(app.run, undefined, [
      "apply",
      { features: [feature], ...options },
      { ...noKeys, ...env },
    ]);
    expect(result.code).toBe(1);
    expect(result.err).toContain(message);
    expectNoSecretIn(result);
    expect(decrypted).toEqual([...asked]);
    expect(await exists("cli_probe")).toBe(false);
    await expectStatus(app, 0, 1);
  });

  test("a rebuild computes the blind index with the key from the environment", async () => {
    configureBlindIndexKey(BLIND_INDEX_KEY);
    const id = await persons.add({ email: "marc@example.com" });
    resetKeys();
    const stored = [{ id, email_bidx: computeBlindIndex(blindIndexKey, "marc@example.com") }];
    const indexes = async () => [...(await sql(`SELECT id, email_bidx FROM ${PERSON_TABLE}`))];
    const app = appWithRebuildOf([PERSON_TABLE]);
    const applyWith = (KUMIKO_BLIND_INDEX_KEY: string) =>
      app.run(
        "apply",
        { features: [feature], kmsSlots: bothSlots },
        {
          ...noKeys,
          PLATFORM_KEK: KEK,
          KUMIKO_BLIND_INDEX_KEY,
          SUBJECT_KEYS_DATABASE_URL: databaseUrl(),
        },
      );

    // Another key gives another index, which must not reach the table: nobody could log in.
    const refused = await applyWith(Buffer.alloc(32, 3).toString("base64"));
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("blind-index value differs");
    expectNoSecretIn(refused);
    expect(await indexes()).toEqual(stored);
    resetKeys();

    // The rebuild stayed queued, so the next apply catches up on it.
    const caughtUp = await applyWith(BLIND_INDEX_KEY);
    expect(caughtUp).toMatchObject({ code: 0, err: "" });
    expect(caughtUp.log).toContain("Rebuild 1 Projection");
    expectNoSecretIn(caughtUp);
    expect(await indexes()).toEqual(stored);
  });
});
