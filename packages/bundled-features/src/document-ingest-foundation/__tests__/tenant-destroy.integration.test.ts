// Drives the real tenant-lifecycle destruction sweep: a direct hook call with a raw DbRunner
// hides the TenantDb shape the "app-data" stage actually passes.

import { beforeEach, describe, expect, test } from "bun:test";
import {
  configurePiiSubjectKms,
  decryptPiiValueForSubject,
  InMemoryKmsAdapter,
  PII_ERASED_SENTINEL,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  asRawClient,
  createEventStoreExecutor,
  createTenantDb,
  selectMany,
  withEsMaintenance,
} from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable, loadAggregate } from "@cosmicdrift/kumiko-framework/event-store";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  resetPiiSubjectKmsForTests,
  resetTestTables,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
import { tenantComplianceProfileTable } from "../../compliance-profiles/index.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import {
  driveDestructionToCompletion,
  seedDestroyingTenant,
} from "../../tenant-lifecycle/testing.ts";
import { documentExtractEntity, documentExtractsTable } from "../entity.ts";
import { createDocumentIngestFoundationFeature } from "../feature.ts";
import { writeIngestPages } from "../pages.ts";

const SET_PROFILE = "compliance-profiles:write:set-profile";

const documentExtractCrud = createEventStoreExecutor(documentExtractsTable, documentExtractEntity, {
  entityName: "document-extract",
});
const tenantA = TestUsers.admin;
const tenantB = TestUsers.otherTenant;

const stack = setupTestStackForSuite(() => ({
  features: [...tenantLifecycleFeatures(), createDocumentIngestFoundationFeature()],
}));
beforeEach(async () => {
  stack.events.reset();
  await resetTestTables(stack.db, [tenantTable, tenantComplianceProfileTable]);
  await withEsMaintenance(stack.db, (tx) =>
    asRawClient(tx).unsafe(
      `TRUNCATE kumiko_events, read_document_extracts RESTART IDENTITY CASCADE`,
    ),
  );
});

async function seedTenant(user: typeof tenantA): Promise<void> {
  await stack.http.writeOk(
    TenantHandlers.create,
    { id: user.tenantId, key: `t-${user.tenantId}`, name: "Tenant" },
    TestUsers.systemAdmin,
  );
  await stack.http.writeOk(SET_PROFILE, { profileKey: "eu-dsgvo" }, user);
}

async function seedDocumentExtract(tenantId: TenantId, fileRefId: string): Promise<string> {
  const user = createSystemUser(tenantId);
  const tdb = createTenantDb({ db: stack.db, tenantId });
  const result = await documentExtractCrud.create(
    {
      fileRefId,
      storageKey: `s3://bucket/${fileRefId}`,
      pages: writeIngestPages([{ pageNumber: 1, text: "invoice text" }]),
      meta: { provider: "test", ms: 1, needsOcr: false, pagesParsed: 1, totalPages: 1 },
    },
    user,
    tdb,
  );
  if (!result.isSuccess) throw new Error(`seed failed: ${result.error.message}`);
  return String(result.data.id);
}

describe("document-ingest-foundation :: tenant destruction", () => {
  test("purges documentExtract rows for the destroyed tenant, leaving another tenant's row untouched", async () => {
    const kms = new InMemoryKmsAdapter();
    configurePiiSubjectKms(kms);
    try {
      await seedTenant(tenantA);
      await seedTenant(tenantB);

      const idA = await seedDocumentExtract(tenantA.tenantId, "file-a");
      const idB = await seedDocumentExtract(tenantB.tenantId, "file-b");

      await seedDestroyingTenant(stack, tenantA.tenantId);

      const finalStatus = await driveDestructionToCompletion(stack, stack.db, tenantA.tenantId);
      expect(finalStatus).toBe("destroyed");

      const decryptCreatedPages = async (aggregateId: string): Promise<string> => {
        const events = await selectMany<{
          type: string;
          payload: Record<string, unknown> | null;
        }>(stack.db, eventsTable, { aggregateId });
        const created = events.find((event) => event.type === "document-extract.created");
        return decryptPiiValueForSubject(
          kms,
          String(created?.payload?.["pages"]),
          { requestId: "t" },
          "pages",
        );
      };
      expect(await decryptCreatedPages(idA)).toBe(PII_ERASED_SENTINEL);
      expect(await decryptCreatedPages(idB)).not.toBe(PII_ERASED_SENTINEL);

      const rowsA = await selectMany(stack.db, documentExtractsTable, {
        tenantId: tenantA.tenantId,
      });
      expect(rowsA).toHaveLength(0);

      const rowsB = await selectMany(stack.db, documentExtractsTable, {
        tenantId: tenantB.tenantId,
      });
      expect(rowsB).toHaveLength(1);

      // Proves this went through the executor (rebuild-safe forget), not a raw
      // deleteMany — the forgotten row's aggregate carries a `.forgotten` event.
      const events = await loadAggregate(stack.db, idA, tenantA.tenantId);
      expect(events.some((e) => e.type === "document-extract.forgotten")).toBe(true);
    } finally {
      resetPiiSubjectKmsForTests();
    }
  });
});
