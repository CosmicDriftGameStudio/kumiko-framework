// The cleanup of the trash next to a retention duty: a deleted row a tenant must still keep stays,
// with its files, until the retention has run out as well.

import { describe, expect, test } from "bun:test";
import {
  createDateField,
  createEntity,
  createImageField,
  createSystemUser,
  defineEntityRestoreHandler,
  defineFeature,
  type EntityDefinition,
  type RetentionDef,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { createInMemoryFileProvider, fileRefEntity } from "@cosmicdrift/kumiko-framework/files";
import { colleagueOf, writtenAt } from "@cosmicdrift/kumiko-testing/helpers";
import { tenantRetentionOverrideEntity } from "../schema/tenant-retention-override.ts";
import { businessText, daysFromNow, retentionSuite } from "./retention-stage.ts";

const label = businessText();
const keptFor10Years = (reference?: string): RetentionDef => ({
  keepFor: "10y",
  strategy: "blockDelete",
  ...(reference && { reference }),
});

const invoiceEntity = createEntity({
  name: "trash-invoice",
  table: "read_trash_invoice",
  softDelete: true,
  fields: { label, documentDate: createDateField(), cover: createImageField() },
  retention: keptFor10Years("documentDate"),
});
const contractEntity = createEntity({
  name: "trash-contract",
  table: "read_trash_contract",
  softDelete: true,
  fields: { label },
  retention: keptFor10Years("deletedAt"),
});
const letterEntity = createEntity({
  name: "trash-letter",
  table: "read_trash_letter",
  softDelete: true,
  fields: { label },
});
const globalEntity = createEntity({
  name: "trash-global",
  table: "read_trash_global",
  tenancy: "global",
  systemStream: true,
  softDelete: true,
  fields: { label },
  retention: keptFor10Years(),
});

const provider = createInMemoryFileProvider();
const { stack, as } = retentionSuite({
  files: { storageProvider: provider },
  features: [
    defineFeature("trash-fixtures", (r) => {
      for (const entity of [invoiceEntity, contractEntity, letterEntity]) r.entity(entity);
      const access = { roles: ["Reader"] };
      r.writeHandler(defineEntityRestoreHandler(invoiceEntity.name, invoiceEntity, { access }));
    }),
    defineFeature("trash-global-fixtures", (r) => {
      r.systemScope();
      r.entity(globalEntity);
    }),
  ],
});

const YEAR = 365;
const dayBefore = (days: number) => daysFromNow(-days).toString().slice(0, 10);

function tenantWithTrash(...user: Parameters<typeof as>) {
  const tenant = as(...user);
  const { tenantId } = tenant.user;
  const deletedDaysAgo = (days: number, entity: EntityDefinition, id: string) =>
    writtenAt(daysFromNow(-days), () => tenant.remove(entity, id));

  return {
    ...tenant,
    /** A row created 20 days before it was deleted. */
    async trash(entity: EntityDefinition, name: string, deletedDays = 40) {
      const id = await tenant.seed(entity, { label: name }, deletedDays + 20);
      await deletedDaysAgo(deletedDays, entity, id);
      return id;
    },
    /** An invoice with a stored receipt, deleted 40 days ago. */
    async trashInvoice(name: string, documentDate: string | null) {
      const id = await tenant.seed(invoiceEntity, { label: name, documentDate });
      const key = `${tenantId}/${name}/receipt.jpg`;
      await provider.write(key, new Uint8Array([1, 2, 3]), "image/jpeg");
      const fileRefId = await tenant.seed(fileRefEntity, {
        storageKey: key,
        fileName: "receipt.jpg",
        mimeType: "image/jpeg",
        size: 3,
        entityType: invoiceEntity.name,
        entityId: id,
        fieldName: "cover",
      });
      await writtenAt(daysFromNow(-50), () =>
        tenant.update(invoiceEntity, id, { cover: fileRefId }),
      );
      await deletedDaysAgo(40, invoiceEntity, id);
      const fileLeft = async () => [
        await provider.exists(key),
        (await tenant.rows(fileRefEntity, { id: fileRefId })).length,
      ];
      return { id, fileLeft };
    },
    override: (entity: EntityDefinition, policy: Partial<RetentionDef> | string) =>
      tenant.seed(tenantRetentionOverrideEntity, {
        entityName: entity.name,
        config: typeof policy === "string" ? policy : JSON.stringify(policy),
        reason: "statutory duty",
      }),
    emptyTrash: () => tenant.runCleanupJob("soft-delete:job:cleanup"),
  };
}

describe("a deleted invoice with a receipt", () => {
  test("stays restorable while its retention runs, a letter without one goes", async () => {
    const { user, trash, trashInvoice, emptyTrash, labels } = tenantWithTrash();
    const { id, fileLeft } = await trashInvoice("last-year", dayBefore(YEAR));
    await trash(letterEntity, "letter");

    await emptyTrash();

    expect(await labels(letterEntity)).toEqual([]);
    expect(await labels(invoiceEntity, { isDeleted: true })).toEqual(["last-year"]);
    expect(await fileLeft()).toEqual([true, 1]);

    const reader = colleagueOf(user, ["Reader"]);
    await stack.http.writeOk("trash-fixtures:write:trash-invoice:restore", { id }, reader);
    expect(await labels(invoiceEntity, { isDeleted: false })).toEqual(["last-year"]);
  });

  test("goes with its receipt once the retention is over", async () => {
    const { trashInvoice, emptyTrash, labels } = tenantWithTrash();
    const { fileLeft } = await trashInvoice("eleven-years", dayBefore(11 * YEAR));

    await emptyTrash();

    expect(await labels(invoiceEntity)).toEqual([]);
    expect(await fileLeft()).toEqual([false, 0]);
  });

  test("without the date its retention counts from stays ten years from its deletion", async () => {
    const { trash, trashInvoice, emptyTrash, labels } = tenantWithTrash();
    const { fileLeft } = await trashInvoice("undated", null);
    await trash(invoiceEntity, "undated-long-ago", 11 * YEAR);
    await trash(letterEntity, "letter");

    await emptyTrash();

    expect(await labels(letterEntity)).toEqual([]);
    expect(await labels(invoiceEntity)).toEqual(["undated"]);
    expect(await fileLeft()).toEqual([true, 1]);
  });
});

test("a retention counted from the deletion ends ten years after it", async () => {
  const { trash, emptyTrash, labels } = tenantWithTrash();
  await trash(contractEntity, "deleted-lately");
  await trash(contractEntity, "deleted-long-ago", 11 * YEAR);

  await emptyTrash();

  expect(await labels(contractEntity)).toEqual(["deleted-lately"]);
});

describe("the override of a tenant", () => {
  test("holds its own rows, the neighbour's go", async () => {
    const [holding, neighbour] = [tenantWithTrash(), tenantWithTrash()];
    await holding.override(letterEntity, keptFor10Years());
    for (const { trash } of [holding, neighbour]) await trash(letterEntity, "letter");

    for (const { emptyTrash } of [holding, neighbour]) await emptyTrash();

    expect(await holding.labels(letterEntity)).toEqual(["letter"]);
    expect(await neighbour.labels(letterEntity)).toEqual([]);
  });

  test("shorter than the trash period does not shorten that", async () => {
    const { trash, override, emptyTrash, labels } = tenantWithTrash();
    await override(letterEntity, {
      keepFor: "10d",
      strategy: "blockDelete",
      reference: "deletedAt",
    });
    await trash(letterEntity, "in-both");
    await trash(letterEntity, "still-in-trash", 20);

    await emptyTrash();

    expect(await labels(letterEntity)).toEqual(["still-in-trash"]);
  });

  test.each<[string, Partial<RetentionDef> | string]>([
    ["naming a date the entity does not have", keptFor10Years("lastSeenAt")],
    ["without a duration", { strategy: "blockDelete" }],
    ["without a strategy", { keepFor: "10y" }],
    ["with a misspelled duration", { strategy: "blockDelete", keepFor: "10 years" }],
    ["that is not JSON", "ten years"],
  ])("%s keeps every row", async (_case, policy) => {
    const { trash, override, emptyTrash, labels } = tenantWithTrash();
    await override(letterEntity, policy);
    await trash(letterEntity, "letter", 11 * YEAR);

    await emptyTrash();

    expect(await labels(letterEntity)).toEqual(["letter"]);
  });
});

test("the system-wide run holds rows of a global entity the same way", async () => {
  const { trash, runCleanupJob, labels } = tenantWithTrash(createSystemUser(SYSTEM_TENANT_ID));
  await trash(globalEntity, "held");
  await trash(globalEntity, "over", 11 * YEAR);

  await runCleanupJob("soft-delete:job:cleanup-system");

  expect(await labels(globalEntity)).toEqual(["held"]);
});
