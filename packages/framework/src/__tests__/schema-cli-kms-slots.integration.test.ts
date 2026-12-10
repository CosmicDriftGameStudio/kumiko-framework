// `schema apply`'s KMS wiring resolves exactly the caller-declared slots
// (RunSchemaCliOptions["kmsSlots"]); `features` without `kmsSlots` is rejected
// before any side effect. Real PgKmsAdapter + real blind-index decode, only
// globalThis.fetch is mocked (the Key Manager decrypt call).

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withEnv } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestDb,
  type TestDb,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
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
import { createEventStoreExecutor } from "../db/event-store-executor.ts";
import { withEsMaintenance } from "../db/queries/es-maintenance.ts";
import { asRawClient } from "../db/query.ts";
import { writeRebuildMarker } from "../db/rebuild-marker.ts";
import { tableExists } from "../db/schema-inspection.ts";
import { buildEntityTable } from "../db/table-builder.ts";
import { createTenantDb } from "../db/tenant-db.ts";
import { createEntity, createTextField, defineFeature } from "../engine/index.ts";
import { createProjectionStateTable } from "../pipeline/index.ts";
import type { SchemaCliOut } from "../schema-cli/shared.ts";
import { runSchemaCli } from "../schema-cli.ts";

import { TestUsers } from "../seeding/seed-users.ts";
import { ensureTemporalPolyfill } from "../time/polyfill.ts";

const feature = defineFeature("kmsslotstest", () => {});

const GUARD_PROBE_TABLE = "kms_slots_guard_probe";
const KMS_PROBE_TABLE = "kms_slots_kms_probe";
const BIDX_TABLE = "read_kms_slots_persons";
const personEntity = createEntity({
  name: "person",
  table: BIDX_TABLE,
  fields: {
    email: createTextField({ required: true, personal: "self", find: "exact" }),
  },
});
const personFeature = defineFeature("kmsslotsbidx", (r) => {
  r.entity(personEntity);
});
const personExecutor = createEventStoreExecutor(buildEntityTable(personEntity), personEntity, {
  entityName: "person",
});

const PLATFORM_KEK_PLAINTEXT = Buffer.alloc(32, 1).toString("base64");
const BLIND_INDEX_PLAINTEXT = Buffer.alloc(32, 2).toString("base64");
const PLATFORM_KEK_CIPHERTEXT = "ct-platform-kek";
const BLIND_INDEX_CIPHERTEXT = "ct-blind-index";
const PLATFORM_KEK_PREVIOUS_CIPHERTEXT = "ct-platform-kek-previous";

function captureOut(): { out: SchemaCliOut; log: string[]; err: string[] } {
  const log: string[] = [];
  const err: string[] = [];
  return { out: { log: (l) => log.push(l), err: (l) => err.push(l) }, log, err };
}

function writeAppWithTrivialMigration(migrationId: string): string {
  const appCwd = join(
    tmpdir(),
    `kumiko-kms-slots-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );
  const migrationsDir = join(appCwd, "kumiko/migrations");
  mkdirSync(migrationsDir, { recursive: true });
  writeFileSync(join(migrationsDir, `${migrationId}.sql`), "SELECT 1;\n");
  return appCwd;
}

function mockDecryptFetch(
  ciphertextToPlaintext: Readonly<Record<string, string>>,
  requestedCiphertexts?: string[],
): typeof fetch {
  return (async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { ciphertext: string };
    requestedCiphertexts?.push(body.ciphertext);
    const plaintext = ciphertextToPlaintext[body.ciphertext];
    if (plaintext === undefined) {
      return new Response(JSON.stringify({ message: "not found" }), { status: 404 });
    }
    return new Response(JSON.stringify({ plaintext }), { status: 200 });
  }) as typeof fetch;
}

const KMS_ENV_KEYS = [
  "DATABASE_URL",
  "SUBJECT_KEYS_DATABASE_URL",
  "PLATFORM_KEK",
  "PLATFORM_KEK_CIPHERTEXT",
  "PLATFORM_KEK_PREVIOUS",
  "PLATFORM_KEK_PREVIOUS_CIPHERTEXT",
  "PLATFORM_KEK_PREVIOUS_VERSION",
  "PLATFORM_KEK_KMS_KEY_ID",
  "PLATFORM_KEK_KMS_TOKEN",
  "PLATFORM_KEK_KMS_REGION",
  "KUMIKO_BLIND_INDEX_KEY",
  "KUMIKO_BLIND_INDEX_KEY_CIPHERTEXT",
] as const;

let testDb: TestDb;
let testDbUrl: string;
let prevEnv: Record<string, string | undefined>;
let prevFetch: typeof fetch;

beforeAll(async () => {
  await ensureTemporalPolyfill();
  testDb = await createTestDb();
  const baseUrl =
    process.env["TEST_DATABASE_URL"] ??
    process.env["DATABASE_URL"] ??
    "postgresql://kumiko:kumiko@localhost:15432/kumiko_test";
  testDbUrl = baseUrl.replace(/\/[^/]+$/, `/${testDb.dbName}`);
  await unsafeCreateEntityTable(testDb.db, personEntity, "person");
  await createProjectionStateTable(testDb.db);
});

afterAll(async () => {
  await testDb?.cleanup();
});

beforeEach(() => {
  prevEnv = {};
  for (const key of KMS_ENV_KEYS) prevEnv[key] = process.env[key];
  for (const key of KMS_ENV_KEYS) delete process.env[key];
  process.env["DATABASE_URL"] = testDbUrl;
  prevFetch = globalThis.fetch;
});

afterEach(() => {
  for (const key of KMS_ENV_KEYS) {
    if (prevEnv[key] === undefined) delete process.env[key];
    else process.env[key] = prevEnv[key];
  }
  globalThis.fetch = prevFetch;
  resetBlindIndexKeyForTests();
  resetPiiSubjectKmsForTests();
});

describe("runSchemaCli apply — kmsSlots", () => {
  test("resolves every declared slot from its Key Manager ciphertext", async () => {
    process.env["SUBJECT_KEYS_DATABASE_URL"] = testDbUrl;
    process.env["PLATFORM_KEK_CIPHERTEXT"] = PLATFORM_KEK_CIPHERTEXT;
    process.env["KUMIKO_BLIND_INDEX_KEY_CIPHERTEXT"] = BLIND_INDEX_CIPHERTEXT;
    process.env["PLATFORM_KEK_KMS_KEY_ID"] = "key-1";
    process.env["PLATFORM_KEK_KMS_TOKEN"] = "token-1";
    globalThis.fetch = mockDecryptFetch({
      [PLATFORM_KEK_CIPHERTEXT]: PLATFORM_KEK_PLAINTEXT,
      [BLIND_INDEX_CIPHERTEXT]: BLIND_INDEX_PLAINTEXT,
    });

    const appCwd = writeAppWithTrivialMigration("0001_init");
    const cap = captureOut();
    const code = await runSchemaCli(["apply"], appCwd, cap.out, {
      features: [feature],
      kmsSlots: ["PLATFORM_KEK", "KUMIKO_BLIND_INDEX_KEY"],
    });

    expect(code).toBe(0);
    expect(cap.log.join("\n")).toContain("PLATFORM_KEK source=key-manager");
    expect(cap.log.join("\n")).toContain("KUMIKO_BLIND_INDEX_KEY source=key-manager");
    // The resolved values must reach the boot-injected singletons a rebuild reads.
    expect(configuredBlindIndexKey()).toEqual(decodeBlindIndexKey(BLIND_INDEX_PLAINTEXT));
    expect(configuredPiiSubjectKms()).toBeDefined();
  });

  test("with an empty kmsSlots list, no ciphertext is resolved and nothing is wired", async () => {
    process.env["PLATFORM_KEK_CIPHERTEXT"] = PLATFORM_KEK_CIPHERTEXT;
    process.env["KUMIKO_BLIND_INDEX_KEY_CIPHERTEXT"] = BLIND_INDEX_CIPHERTEXT;
    process.env["PLATFORM_KEK_KMS_KEY_ID"] = "key-1";
    process.env["PLATFORM_KEK_KMS_TOKEN"] = "token-1";
    const fetchCalls: string[] = [];
    globalThis.fetch = mockDecryptFetch({}, fetchCalls);

    const appCwd = writeAppWithTrivialMigration("0001_init");
    const cap = captureOut();
    const code = await runSchemaCli(["apply"], appCwd, cap.out, {
      features: [feature],
      kmsSlots: [],
    });

    expect(code).toBe(0);
    expect(fetchCalls).toEqual([]);
    expect(configuredBlindIndexKey()).toBeUndefined();
    expect(configuredPiiSubjectKms()).toBeUndefined();
  });

  test("only resolves the declared slots — an undeclared _PREVIOUS ciphertext is left untouched", async () => {
    process.env["SUBJECT_KEYS_DATABASE_URL"] = testDbUrl;
    process.env["PLATFORM_KEK_CIPHERTEXT"] = PLATFORM_KEK_CIPHERTEXT;
    process.env["PLATFORM_KEK_PREVIOUS_CIPHERTEXT"] = PLATFORM_KEK_PREVIOUS_CIPHERTEXT;
    process.env["PLATFORM_KEK_KMS_KEY_ID"] = "key-1";
    process.env["PLATFORM_KEK_KMS_TOKEN"] = "token-1";
    process.env["KUMIKO_BLIND_INDEX_KEY"] = BLIND_INDEX_PLAINTEXT;
    const fetchCalls: string[] = [];
    globalThis.fetch = mockDecryptFetch(
      { [PLATFORM_KEK_CIPHERTEXT]: PLATFORM_KEK_PLAINTEXT },
      fetchCalls,
    );

    const appCwd = writeAppWithTrivialMigration("0001_init");
    const cap = captureOut();
    const code = await runSchemaCli(["apply"], appCwd, cap.out, {
      features: [feature],
      kmsSlots: ["PLATFORM_KEK"],
    });

    expect(code).toBe(0);
    expect(fetchCalls).toEqual([PLATFORM_KEK_CIPHERTEXT]);
  });

  test("features without kmsSlots exits 1 before applying any migration or calling the Key Manager", async () => {
    process.env["PLATFORM_KEK_CIPHERTEXT"] = PLATFORM_KEK_CIPHERTEXT;
    process.env["PLATFORM_KEK_KMS_KEY_ID"] = "key-1";
    process.env["PLATFORM_KEK_KMS_TOKEN"] = "token-1";
    const fetchCalls: string[] = [];
    globalThis.fetch = mockDecryptFetch({}, fetchCalls);

    const appCwd = writeAppWithTrivialMigration("0002_guard_probe");
    writeFileSync(
      join(appCwd, "kumiko/migrations/0002_guard_probe.sql"),
      `CREATE TABLE ${GUARD_PROBE_TABLE} (id integer);\n`,
    );
    const cap = captureOut();
    // Reflect.apply is untyped: simulates a JS/legacy caller that the
    // RunSchemaCliOptions union rejects at compile time.
    const code: number = await Reflect.apply(runSchemaCli, undefined, [
      ["apply"],
      appCwd,
      cap.out,
      { features: [feature] },
    ]);

    expect(code).toBe(1);
    expect(cap.err.join("\n")).toContain("kmsSlots");
    expect(fetchCalls).toEqual([]);
    expect(await tableExists(testDb.db, GUARD_PROBE_TABLE)).toBe(false);
  });

  test("a Key Manager failure exits 1 before applying any migration", async () => {
    process.env["PLATFORM_KEK_CIPHERTEXT"] = PLATFORM_KEK_CIPHERTEXT;
    process.env["PLATFORM_KEK_KMS_KEY_ID"] = "key-1";
    process.env["PLATFORM_KEK_KMS_TOKEN"] = "token-1";
    const fetchCalls: string[] = [];
    globalThis.fetch = mockDecryptFetch({}, fetchCalls);

    const appCwd = writeAppWithTrivialMigration("0003_kms_probe");
    writeFileSync(
      join(appCwd, "kumiko/migrations/0003_kms_probe.sql"),
      `CREATE TABLE ${KMS_PROBE_TABLE} (id integer);\n`,
    );
    const cap = captureOut();
    const code = await runSchemaCli(["apply"], appCwd, cap.out, {
      features: [feature],
      kmsSlots: ["PLATFORM_KEK"],
    });

    expect(code).toBe(1);
    expect(fetchCalls).toEqual([PLATFORM_KEK_CIPHERTEXT]);
    expect(await tableExists(testDb.db, KMS_PROBE_TABLE)).toBe(false);
  });

  test('kmsMode "required" without the KMS env exits 1 before applying any migration', async () => {
    const appCwd = writeAppWithTrivialMigration("0004_kms_required_probe");
    writeFileSync(
      join(appCwd, "kumiko/migrations/0004_kms_required_probe.sql"),
      `CREATE TABLE ${KMS_PROBE_TABLE} (id integer);\n`,
    );
    const cap = captureOut();
    const code = await runSchemaCli(["apply"], appCwd, cap.out, {
      features: [feature],
      kmsSlots: [],
      kmsMode: "required",
    });

    expect(code).toBe(1);
    expect(cap.err.length).toBeGreaterThan(0);
    expect(await tableExists(testDb.db, KMS_PROBE_TABLE)).toBe(false);
  });

  test("a plaintext kmsMode wires no KMS even with the KMS env set, like the boot", async () => {
    const appCwd = writeAppWithTrivialMigration("0005_plaintext");
    const cap = captureOut();
    const code = await withEnv(
      {
        SUBJECT_KEYS_DATABASE_URL: testDbUrl,
        PLATFORM_KEK: PLATFORM_KEK_PLAINTEXT,
        KUMIKO_BLIND_INDEX_KEY: BLIND_INDEX_PLAINTEXT,
      },
      () =>
        runSchemaCli(["apply"], appCwd, cap.out, {
          features: [feature],
          kmsSlots: ["PLATFORM_KEK", "KUMIKO_BLIND_INDEX_KEY"],
          kmsMode: { plaintextReason: "demo without customer data" },
        }),
    );

    expect(cap.err).toEqual([]);
    expect(code).toBe(0);
    expect(cap.log.join("\n")).toContain("demo without customer data");
    expect(configuredBlindIndexKey()).toBeUndefined();
    expect(configuredPiiSubjectKms()).toBeUndefined();
  });

  test("a plaintext kmsMode without a reason exits 1 before applying any migration", async () => {
    const appCwd = writeAppWithTrivialMigration("0006_empty_reason_probe");
    writeFileSync(
      join(appCwd, "kumiko/migrations/0006_empty_reason_probe.sql"),
      `CREATE TABLE ${KMS_PROBE_TABLE} (id integer);\n`,
    );
    const cap = captureOut();
    const code = await runSchemaCli(["apply"], appCwd, cap.out, {
      features: [feature],
      kmsSlots: [],
      kmsMode: { plaintextReason: " " },
    });

    expect(code).toBe(1);
    expect(cap.err.join("\n")).toContain("kmsMode.plaintextReason must name a reason");
    expect(await tableExists(testDb.db, KMS_PROBE_TABLE)).toBe(false);
  });
});

describe("runSchemaCli apply — rebuild uses the wired blind-index key", () => {
  test("a queued rebuild recomputes email_bidx with the env-provided key and exits 0", async () => {
    const admin = TestUsers.admin;
    const raw = asRawClient(testDb.db);
    await withEsMaintenance(testDb.db, (tx) =>
      asRawClient(tx).unsafe(
        `TRUNCATE kumiko_events, ${BIDX_TABLE}, kumiko_projections RESTART IDENTITY CASCADE`,
      ),
    );

    configureBlindIndexKey(BLIND_INDEX_PLAINTEXT);
    const created = await personExecutor.create(
      { email: "marc@example.com" },
      admin,
      createTenantDb({ db: testDb.db, tenantId: admin.tenantId }),
    );
    if (!created.isSuccess) throw new Error("create failed");
    resetBlindIndexKeyForTests();
    const expectedBidx = computeBlindIndex(
      decodeBlindIndexKey(BLIND_INDEX_PLAINTEXT),
      "marc@example.com",
    );

    process.env["SUBJECT_KEYS_DATABASE_URL"] = testDbUrl;
    process.env["PLATFORM_KEK"] = PLATFORM_KEK_PLAINTEXT;
    process.env["KUMIKO_BLIND_INDEX_KEY"] = BLIND_INDEX_PLAINTEXT;

    const appCwd = writeAppWithTrivialMigration("0001_bidx");
    writeRebuildMarker(join(appCwd, "kumiko/migrations"), "0001_bidx.sql", [BIDX_TABLE]);
    const cap = captureOut();
    const code = await runSchemaCli(["apply"], appCwd, cap.out, {
      features: [personFeature],
      kmsSlots: ["PLATFORM_KEK", "KUMIKO_BLIND_INDEX_KEY"],
    });

    expect(cap.err).toEqual([]);
    expect(code).toBe(0);
    const rows = await raw.unsafe<{ email_bidx: string | null }>(
      `SELECT email_bidx FROM ${BIDX_TABLE} WHERE id = $1`,
      [String(created.data.id)],
    );
    expect(rows[0]?.email_bidx).toBe(expectedBidx);
  });
});
