// The pages of an extract carry the full text of invoices, IDs and contracts. They are encrypted
// under a key of the record itself: with the master key no way of erasing could ever reach them.

import { expect, test } from "bun:test";
import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-framework/crypto";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  storedEvents,
  subjectKeysForEachTest,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import {
  driveDestructionToCompletion,
  seedDestroyingTenant,
} from "../../tenant-lifecycle/testing.ts";
import { documentExtractExecutor, eraseDocumentExtractKey } from "../executor.ts";
import { readIngestPages, writeIngestPages } from "../pages.ts";
import { decrypted, eraseKey, ingestStage, PAGES } from "./ingest-stage.ts";

const { stack, dbOf, systemOf, createExtract, extractsOf, pagesInCreatedEvent } = ingestStage();
subjectKeysForEachTest();

const textInCreatedEvent = async (id: string) => decrypted(await pagesInCreatedEvent(id), "pages");

test("the text is stored under the key of the record and unreadable without it", async () => {
  const user = userOfNewTenant(["Admin"]);
  const id = await createExtract(user, "file");
  const pages = async () =>
    (await documentExtractExecutor.detail({ id }, systemOf(user), dbOf(user)))?.["pages"];

  const [stored] = await extractsOf("file");
  // "document-extract" is the entity name of the executor, not the registry's documentExtract.
  expect(stored?.pages).toStartWith(`kumiko-pii:v2:record:document-extract:${id}:`);
  expect(stored?.pages).not.toContain("Erika Mustermann");
  expect(readIngestPages(await pages())).toEqual(PAGES);

  await eraseKey({ kind: "record", entity: "document-extract", id });

  expect(await pages()).toBe(PII_ERASED_SENTINEL);
  expect(readIngestPages(await pages())).toEqual([]);
});

test("forgetting an extract and erasing its key leaves the created event unreadable", async () => {
  const user = userOfNewTenant(["Admin"]);
  const id = await createExtract(user, "forgotten-file");
  expect(await textInCreatedEvent(id)).toBe(writeIngestPages(PAGES));

  expect(await documentExtractExecutor.forget({ id }, systemOf(user), dbOf(user))).toMatchObject({
    isSuccess: true,
  });
  await eraseDocumentExtractKey(id, "t");

  expect(await textInCreatedEvent(id)).toBe(PII_ERASED_SENTINEL);
});

// Through the sweep of tenant-lifecycle: a direct call of the hook hides the shape of the database
// handle its "app-data" stage passes.
test("destroying a tenant purges its extracts and leaves those of another tenant", async () => {
  async function tenantWithExtract(fileRefId: string) {
    const user = userOfNewTenant(["Admin"]);
    const tenant = { id: user.tenantId, key: `t-${user.tenantId}`, name: "Tenant" };
    await stack.http.writeOk(TenantHandlers.create, tenant, TestUsers.systemAdmin);
    const profile = { profileKey: "eu-dsgvo" };
    await stack.http.writeOk("compliance-profiles:write:set-profile", profile, user);
    return { tenantId: user.tenantId, extractId: await createExtract(user, fileRefId) };
  }
  const destroyed = await tenantWithExtract("file-of-destroyed");
  const other = await tenantWithExtract("file-of-other");

  await seedDestroyingTenant(stack, destroyed.tenantId);
  expect(await driveDestructionToCompletion(stack, stack.db, destroyed.tenantId)).toBe("destroyed");

  expect(await extractsOf("file-of-destroyed")).toEqual([]);
  expect(await textInCreatedEvent(destroyed.extractId)).toBe(PII_ERASED_SENTINEL);
  expect(await extractsOf("file-of-other")).toMatchObject([{ id: other.extractId }]);
  expect(await textInCreatedEvent(other.extractId)).toBe(writeIngestPages(PAGES));
  // Forgotten through the executor, not deleted: a rebuild does not bring the row back.
  expect(
    (await storedEvents(stack.db, { aggregateId: destroyed.extractId })).map(({ type }) => type),
  ).toContain("document-extract.forgotten");
});
