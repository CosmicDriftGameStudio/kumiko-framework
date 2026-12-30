import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import { createConnectorsFeature } from "@cosmicdrift/kumiko-bundled-features/connectors";
import { createFileFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/file-foundation";
import { createSessionsFeature } from "@cosmicdrift/kumiko-bundled-features/sessions";
import { createTenantLifecycleFeature } from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle";
import {
  collectTableMetas,
  generateMigration,
  runMigrationsFromDir,
  writeSnapshotJson,
} from "@cosmicdrift/kumiko-framework/db";
import { createArchivedStreamsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createFilesFeature } from "@cosmicdrift/kumiko-framework/files";
import {
  createEventConsumerStateTable,
  createProjectionStateTable,
} from "@cosmicdrift/kumiko-framework/pipeline";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime";
import { freeLoopbackPort, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { applicationRoleUrlOf, createTestDb, type TestDb } from "@cosmicdrift/kumiko-testing/stack";

let testDb: TestDb;
let appDir: string;

// What `kumiko schema generate` and `apply` do for the app before its first start.
beforeAll(async () => {
  // Production runs with row level security on, so the app connects without BYPASSRLS.
  testDb = await createTestDb({ applicationRole: true });
  appDir = await mkdtemp(join(tmpdir(), "satellite-server-"));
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
          createAuthFoundationFeature(),
          createSessionsFeature(),
          createTenantLifecycleFeature(),
          createFileFoundationFeature(),
          createFilesFeature(),
          createConnectorsFeature(),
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

test("server.ts boots as it stands and answers the satellite's pairing request", async () => {
  const port = await freeLoopbackPort();
  const databaseUrl = applicationRoleUrlOf(process.env["TEST_DATABASE_URL"] ?? "", testDb.dbName);
  const key = () => randomBytes(32).toString("base64");
  const server = Bun.spawn(["bun", join(import.meta.dir, "../server.ts")], {
    cwd: appDir,
    env: {
      ...process.env,
      // Production settings with throwaway values; nothing is uploaded, so S3 is never called.
      NODE_ENV: "production",
      KUMIKO_TRUSTED_PROXY_HOPS: "0",
      S3_BUCKET: "sample",
      S3_REGION: "eu-central-1",
      S3_ACCESS_KEY: "sample",
      S3_SECRET_KEY: "sample",
      PORT: String(port),
      DATABASE_URL: databaseUrl,
      SUBJECT_KEYS_DATABASE_URL: databaseUrl,
      REDIS_URL: process.env["REDIS_URL"] ?? "redis://localhost:16379",
      JWT_SECRET: "satellite-sample-secret-32-chars-min!!",
      KUMIKO_SECRETS_MASTER_KEY_V1: key(),
      PLATFORM_KEK: key(),
      KUMIKO_BLIND_INDEX_KEY: key(),
    },
    stdout: "inherit",
    stderr: "inherit",
  });
  try {
    await waitFor(
      async () => {
        const res = await fetch(`http://127.0.0.1:${port}/connectors/v1/device_authorization`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: "client_id=kumiko-satellite",
        });
        expect(await res.json()).toMatchObject({ user_code: expect.any(String) });
      },
      { delays: Array(80).fill(100) },
    );
  } finally {
    server.kill();
    await server.exited;
  }
});
