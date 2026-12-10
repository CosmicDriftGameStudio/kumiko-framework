// Backfill/GC job coverage: sweeps derivative-shaped storage keys
// with no owning fileRef row, for tenants forgotten/destroyed before binary cleanup
// was wired into forget/tenant-destroy. Manual job (not perTenant,
// not fanned-out) — called directly with a hand-built JobContext, same
// pattern as jobs/__tests__/reindex-entity-job.integration.test.ts, since
// setupTestStack's jobRunner has nothing extra to wire for a plain manual job.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  createEventStoreExecutor,
  selectMany,
  withEsMaintenance,
} from "@cosmicdrift/kumiko-framework/db";
import type { JobContext, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { bridgeStub } from "@cosmicdrift/kumiko-framework/engine";
import {
  buildStorageKey,
  createFilesFeature,
  createInMemoryFileProvider,
  fileRefEntity,
  fileRefsTable,
  type InMemoryFileProvider,
} from "@cosmicdrift/kumiko-framework/files";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher, resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantEntity, tenantTable } from "../../tenant/schema/tenant.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { sweepOrphanedDerivativesJob } from "../handlers/sweep-orphaned-derivatives.job.ts";

const fileRefCrud = createEventStoreExecutor(fileRefsTable, fileRefEntity, {
  entityName: "fileRef",
});

let stack: TestStack;
let provider: InMemoryFileProvider;

const noopLogger: JobContext["obs"]["log"] = {
  info() {},
  warn() {},
  error() {},
  debug() {},
  child() {
    return noopLogger;
  },
};

const tenantA = TestUsers.admin;
const tenantB = TestUsers.otherTenant;

function makeCtx(
  fileProviderResolver?: JobContext["services"]["_fileProviderResolver"],
  log: JobContext["obs"]["log"] = noopLogger,
): JobContext {
  return {
    db: createTenantDb({ db: stack.db, tenantId: tenantA.tenantId, mode: "tenant" }),
    registry: stack.registry,
    systemUser: tenantA,
    triggeredBy: null,
    attempt: 1,
    finalAttempt: true,
    defer: (delayMs) => ({ kind: "job-deferral", delayMs }),
    canDefer: false,
    ...bridgeStub({
      log,
      ...(fileProviderResolver && { services: { _fileProviderResolver: fileProviderResolver } }),
    }),
  };
}

function makeCapturingLogger(): { log: JobContext["obs"]["log"]; infoLines: string[] } {
  const infoLines: string[] = [];
  const log: JobContext["obs"]["log"] = {
    info(message: string) {
      infoLines.push(message);
    },
    warn() {},
    error() {},
    debug() {},
    child() {
      return log;
    },
  };
  return { log, infoLines };
}

async function seedFileRef(tenantId: TenantId, storageKey: string): Promise<void> {
  const user = TestUsers.systemAdmin;
  const tdb = createTenantDb({
    db: stack.db,
    tenantId,
    mode: "system",
    reason: "test seeds derivative rows for the sweep job across tenants",
  });
  const result = await fileRefCrud.create(
    { storageKey, fileName: "photo.jpg", mimeType: "image/jpeg", size: 10 },
    user,
    tdb,
    { streamTenantId: tenantId },
  );
  if (!result.isSuccess) throw new Error(`seed failed: ${result.error.message}`);
}

async function seedTenant(user: typeof tenantA): Promise<void> {
  await stack.http.writeOk(
    TenantHandlers.create,
    { id: user.tenantId, key: `t-${user.tenantId}`, name: "Tenant" },
    TestUsers.systemAdmin,
  );
}

function derivativeOf(originalKey: string): string {
  const lastDot = originalKey.lastIndexOf(".");
  return `${originalKey.slice(0, lastDot)}.thumb-0123456789abcdef${originalKey.slice(lastDot)}`;
}

beforeAll(async () => {
  provider = createInMemoryFileProvider();
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const resolver = createConfigResolver({ cipher: encryption });

  stack = await setupTestStack({
    features: [createConfigFeature(), createTenantFeature(), createFilesFeature()],
    extraContext: { configResolver: resolver, configEncryption: encryption },
    files: { storageProvider: provider },
  });
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, fileRefEntity);
  await unsafePushTables(stack.db, { configValuesTable });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  provider.clear();
  await resetTestTables(stack.db, [tenantTable]);
  await withEsMaintenance(
    stack.db,
    async (tx) => await tx.unsafe?.(`TRUNCATE kumiko_events, file_refs RESTART IDENTITY CASCADE`),
  );
});

describe("sweepOrphanedDerivativesJob", () => {
  test("deletes a derivative with no owning fileRef row (orphan)", async () => {
    await seedTenant(tenantA);
    const original = buildStorageKey(tenantA.tenantId, "fileRef", 1, "attachment", "a.jpg", "u1");
    const orphan = derivativeOf(original);
    await provider.write(orphan, new Uint8Array([1]));
    // No fileRef row seeded for `original` — the derivative has no owner.

    await sweepOrphanedDerivativesJob(
      {},
      makeCtx(async () => provider),
      stack.db,
    );

    expect(await provider.exists(orphan)).toBe(false);
  });

  test("keeps a derivative whose original fileRef row still exists", async () => {
    await seedTenant(tenantA);
    const original = buildStorageKey(tenantA.tenantId, "fileRef", 1, "attachment", "a.jpg", "u1");
    const derivative = derivativeOf(original);
    await seedFileRef(tenantA.tenantId, original);
    await provider.write(original, new Uint8Array([1]));
    await provider.write(derivative, new Uint8Array([2]));

    await sweepOrphanedDerivativesJob(
      {},
      makeCtx(async () => provider),
      stack.db,
    );

    expect(await provider.exists(derivative)).toBe(true);
    expect(await provider.exists(original)).toBe(true);
  });

  test("keeps a derivative whose original still exists in storage without a fileRef row", async () => {
    await seedTenant(tenantA);
    const original = buildStorageKey(tenantA.tenantId, "fileRef", 1, "attachment", "a.jpg", "u1");
    const derivative = derivativeOf(original);
    await provider.write(original, new Uint8Array([1]));
    await provider.write(derivative, new Uint8Array([2]));

    await sweepOrphanedDerivativesJob(
      {},
      makeCtx(async () => provider),
      stack.db,
    );

    expect(await provider.exists(derivative)).toBe(true);
    expect(await provider.exists(original)).toBe(true);
  });

  test("keeps a derivative whose original fileRef row is soft-deleted (trashed, not forgotten)", async () => {
    await seedTenant(tenantA);
    const original = buildStorageKey(tenantA.tenantId, "fileRef", 1, "attachment", "a.jpg", "u1");
    const derivative = derivativeOf(original);
    await seedFileRef(tenantA.tenantId, original);
    await provider.write(derivative, new Uint8Array([2]));

    const rows = await selectMany<{ id: string }>(
      stack.db,
      fileRefsTable,
      { tenantId: tenantA.tenantId },
      { limit: 1 },
    );
    const rowId = rows[0]?.id;
    expect(rowId).toBeDefined();
    const tdb = createTenantDb({
      db: stack.db,
      tenantId: tenantA.tenantId,
      mode: "system",
      reason: "test seeds derivative rows for the sweep job across tenants",
    });
    if (rowId) {
      const deleteResult = await fileRefCrud.delete({ id: rowId }, TestUsers.systemAdmin, tdb);
      expect(deleteResult.isSuccess).toBe(true);
    }

    await sweepOrphanedDerivativesJob(
      {},
      makeCtx(async () => provider),
      stack.db,
    );

    // A trashed (soft-deleted) row still legitimately backs its derivatives —
    // only an ABSENT row makes a derivative orphaned.
    expect(await provider.exists(derivative)).toBe(true);
  });

  test("dryRun: true reports without deleting anything", async () => {
    await seedTenant(tenantA);
    const original = buildStorageKey(tenantA.tenantId, "fileRef", 1, "attachment", "a.jpg", "u1");
    const orphan = derivativeOf(original);
    await provider.write(orphan, new Uint8Array([1]));
    const { log, infoLines } = makeCapturingLogger();

    await sweepOrphanedDerivativesJob(
      { dryRun: true },
      makeCtx(async () => provider, log),
      stack.db,
    );

    // Existence alone can't distinguish "correctly found and would delete the
    // orphan" from "found nothing" — both leave the key in place. Assert the
    // sweep actually counted the candidate.
    expect(infoLines.some((line) => line.includes("wouldDelete=1"))).toBe(true);
    expect(await provider.exists(orphan)).toBe(true);
  });

  test("pages across multiple tenants and only sweeps each tenant's own orphans", async () => {
    await seedTenant(tenantA);
    await seedTenant(tenantB);

    const originalA = buildStorageKey(tenantA.tenantId, "fileRef", 1, "attachment", "a.jpg", "u1");
    const orphanA = derivativeOf(originalA);
    await provider.write(orphanA, new Uint8Array([1]));

    const originalB = buildStorageKey(tenantB.tenantId, "fileRef", 1, "attachment", "b.jpg", "u2");
    const derivativeB = derivativeOf(originalB);
    await seedFileRef(tenantB.tenantId, originalB);
    await provider.write(originalB, new Uint8Array([2]));
    await provider.write(derivativeB, new Uint8Array([3]));

    await sweepOrphanedDerivativesJob(
      {},
      makeCtx(async () => provider),
      stack.db,
    );

    expect(await provider.exists(orphanA)).toBe(false);
    expect(await provider.exists(derivativeB)).toBe(true);
    expect(await provider.exists(originalB)).toBe(true);
  });

  test("no _fileProviderResolver wired: skips the run entirely, no throw", async () => {
    await seedTenant(tenantA);
    const original = buildStorageKey(tenantA.tenantId, "fileRef", 1, "attachment", "a.jpg", "u1");
    const orphan = derivativeOf(original);
    await provider.write(orphan, new Uint8Array([1]));

    await expect(sweepOrphanedDerivativesJob({}, makeCtx(), stack.db)).resolves.toBeUndefined();

    expect(await provider.exists(orphan)).toBe(true);
  });

  test("a non-derivative-shaped key (the original itself) is never touched", async () => {
    await seedTenant(tenantA);
    const original = buildStorageKey(tenantA.tenantId, "fileRef", 1, "attachment", "a.jpg", "u1");
    await provider.write(original, new Uint8Array([1]));
    // No fileRef row seeded — if parseDerivativeKey ever mis-parsed a plain
    // original as derivative-shaped, this would wrongly delete it.

    await sweepOrphanedDerivativesJob(
      {},
      makeCtx(async () => provider),
      stack.db,
    );

    expect(await provider.exists(original)).toBe(true);
  });

  test("a tenant whose resolver or provider.list() throws is skipped; other tenants are still swept", async () => {
    await seedTenant(tenantA);
    await seedTenant(tenantB);
    const original = (tenantId: TenantId) =>
      buildStorageKey(tenantId, "fileRef", 1, "attachment", "x.jpg", "u1");
    const orphanA = derivativeOf(original(tenantA.tenantId));
    const orphanB = derivativeOf(original(tenantB.tenantId));
    await provider.write(orphanA, new Uint8Array([1]));
    await provider.write(orphanB, new Uint8Array([2]));

    const failingList = new Proxy(provider, {
      get(target, prop) {
        if (prop === "list") {
          return async () => {
            throw new Error("list boom");
          };
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    // Resolver throws for A, B is healthy.
    await expect(
      sweepOrphanedDerivativesJob(
        {},
        makeCtx(async (tenantId) => {
          if (tenantId === tenantA.tenantId) throw new Error("no provider config");
          return provider;
        }),
        stack.db,
      ),
    ).resolves.toBeUndefined();
    expect(await provider.exists(orphanA)).toBe(true);
    expect(await provider.exists(orphanB)).toBe(false);

    // provider.list() throws for A, B is healthy again.
    await provider.write(orphanB, new Uint8Array([2]));
    await expect(
      sweepOrphanedDerivativesJob(
        {},
        makeCtx(async (tenantId) => (tenantId === tenantA.tenantId ? failingList : provider)),
        stack.db,
      ),
    ).resolves.toBeUndefined();
    expect(await provider.exists(orphanA)).toBe(true);
    expect(await provider.exists(orphanB)).toBe(false);
  });
});
