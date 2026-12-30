import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import { createInboundMailFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/inbound-mail-foundation";
import { createInboundProviderImapFeature } from "@cosmicdrift/kumiko-bundled-features/inbound-provider-imap";
import { createSecretsFeature } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createTenantLifecycleFeature } from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle";
import {
  collectTableMetas,
  generateMigration,
  runMigrationsFromDir,
  writeSnapshotJson,
} from "@cosmicdrift/kumiko-framework/db";
import { createArchivedStreamsTable } from "@cosmicdrift/kumiko-framework/event-store";
import {
  createEventConsumerStateTable,
  createProjectionStateTable,
} from "@cosmicdrift/kumiko-framework/pipeline";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { applicationRoleUrlOf, createTestDb, type TestDb } from "@cosmicdrift/kumiko-testing/stack";

let testDb: TestDb;
let appDir: string;

// What `kumiko schema generate` and `apply` do for the app before its first start.
beforeAll(async () => {
  // Production runs with row level security on, so the app connects without BYPASSRLS.
  testDb = await createTestDb({ applicationRole: true });
  appDir = await mkdtemp(join(tmpdir(), "inbound-worker-"));
  const dir = join(appDir, "kumiko/migrations");
  await mkdir(dir, { recursive: true });
  const migration = generateMigration({
    name: "init",
    sequenceNumber: 1,
    prevSnapshot: null,
    rowLevelSecurity: "on",
    metas: collectTableMetas(
      composeFeatures(
        [
          createComplianceProfilesFeature(),
          createTenantLifecycleFeature(),
          createSecretsFeature(),
          createInboundMailFoundationFeature(),
          createInboundProviderImapFeature(),
        ],
        { includeBundled: true },
      ),
    ),
  });
  await writeFile(join(dir, migration.filename), migration.sqlContent);
  await writeSnapshotJson(join(dir, ".snapshot.json"), migration.snapshot);
  await runMigrationsFromDir(testDb.db, dir);
  await createArchivedStreamsTable(testDb.db);
  await createProjectionStateTable(testDb.db);
  await createEventConsumerStateTable(testDb.db);
});

afterAll(async () => {
  await testDb.cleanup();
  await rm(appDir, { recursive: true, force: true });
});

test("worker.ts boots as it stands and starts the mail supervisor", async () => {
  const databaseUrl = applicationRoleUrlOf(process.env["TEST_DATABASE_URL"] ?? "", testDb.dbName);
  const key = () => randomBytes(32).toString("base64");
  const heartbeat = join(appDir, "heartbeat");
  const worker = Bun.spawn(["bun", join(import.meta.dir, "../worker.ts")], {
    cwd: appDir,
    env: {
      ...process.env,
      // Production settings with throwaway values.
      NODE_ENV: "production",
      KUMIKO_WORKER_HEARTBEAT_FILE: heartbeat,
      DATABASE_URL: databaseUrl,
      SUBJECT_KEYS_DATABASE_URL: databaseUrl,
      REDIS_URL: process.env["REDIS_URL"] ?? "redis://localhost:16379",
      JWT_SECRET: "inbound-sample-secret-32-chars-min!!",
      KUMIKO_SECRETS_MASTER_KEY_V1: key(),
      PLATFORM_KEK: key(),
      KUMIKO_BLIND_INDEX_KEY: key(),
    },
    stdout: "inherit",
    stderr: "inherit",
  });
  try {
    // The heartbeat starts only after wireComponents, so the supervisor's first poll has passed.
    await waitFor(async () => expect((await stat(heartbeat)).isFile()).toBe(true), {
      delays: Array(80).fill(100),
    });
  } finally {
    worker.kill();
    await worker.exited;
  }
});
