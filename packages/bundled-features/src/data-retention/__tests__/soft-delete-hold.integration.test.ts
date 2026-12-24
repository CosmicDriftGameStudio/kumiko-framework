// The cleanup of the trash next to a retention duty: a deleted row a tenant must still keep stays,
// with its files, until the retention has run out as well.

import { describe, expect, test } from "bun:test";
import {
  createDateField,
  createEntity,
  createImageField,
  createSystemUser,
  defineEntityListHandler,
  defineEntityRestoreHandler,
  defineFeature,
  type EntityDefinition,
  type RetentionDef,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createFilesFeature,
  createInMemoryFileProvider,
  fileRefEntity,
} from "@cosmicdrift/kumiko-framework/files";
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
const noteEntity = createEntity({
  name: "trash-note",
  table: "read_trash_note",
  softDelete: true,
  fields: { label },
  retention: { keepFor: "30d", strategy: "hardDelete" },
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
    // Registers fileRef, so the trash cleanup walks files deleted on their own.
    createFilesFeature(),
    defineFeature("trash-fixtures", (r) => {
      for (const entity of [invoiceEntity, contractEntity, letterEntity, noteEntity])
        r.entity(entity);
      const access = { roles: ["Reader"] };
      for (const entity of [invoiceEntity, letterEntity]) {
        r.queryHandler(defineEntityListHandler(entity.name, entity, { access }));
      }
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

  /** A stored receipt and its fileRef, not yet deleted. */
  async function receipt(name: string, binding: Readonly<Record<string, string>> = {}) {
    const key = `${tenantId}/${name}/receipt.jpg`;
    await provider.write(key, new Uint8Array([1, 2, 3]), "image/jpeg");
    const fileRefId = await tenant.seed(fileRefEntity, {
      storageKey: key,
      fileName: "receipt.jpg",
      mimeType: "image/jpeg",
      size: 3,
      ...binding,
    });
    const fileLeft = async () => [
      await provider.exists(key),
      (await tenant.rows(fileRefEntity, { id: fileRefId })).length,
    ];
    return { fileRefId, fileLeft };
  }

  return {
    ...tenant,
    receipt,
    /** Deletes the file alone, 40 days ago; its record stays. */
    deleteFile: (fileRefId: string) => deletedDaysAgo(40, fileRefEntity, fileRefId),
    /** A row created 20 days before it was deleted. */
    async trash(entity: EntityDefinition, name: string, deletedDays = 40) {
      const id = await tenant.seed(entity, { label: name }, deletedDays + 20);
      await deletedDaysAgo(deletedDays, entity, id);
      return id;
    },
    /** An invoice with a stored receipt, deleted 40 days ago. */
    async trashInvoice(name: string, documentDate: string | null) {
      const id = await tenant.seed(invoiceEntity, { label: name, documentDate });
      const { fileRefId, fileLeft } = await receipt(name, {
        entityType: invoiceEntity.name,
        entityId: id,
        fieldName: "cover",
      });
      await writtenAt(daysFromNow(-50), () =>
        tenant.update(invoiceEntity, id, { cover: fileRefId }),
      );
      await deletedDaysAgo(40, invoiceEntity, id);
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

describe("a receipt deleted on its own", () => {
  const KEPT = [true, 1];
  const GONE = [false, 0];
  const lastYear = { documentDate: dayBefore(YEAR) };
  const elevenYearsAgo = { documentDate: dayBefore(11 * YEAR) };

  test.each<
    [string, EntityDefinition, Readonly<Record<string, string | null>>, (number | boolean)[]]
  >([
    ["of an invoice under retention", invoiceEntity, lastYear, KEPT],
    ["of an invoice past its retention", invoiceEntity, elevenYearsAgo, GONE],
    ["of an invoice still without its date", invoiceEntity, { documentDate: null }, KEPT],
    ["of a live contract counted from its deletion", contractEntity, {}, KEPT],
    ["of a letter without a retention", letterEntity, {}, GONE],
  ])("bound %s", async (_case, entity, values, left) => {
    const { seed, receipt, deleteFile, emptyTrash } = tenantWithTrash();
    const id = await seed(entity, { label: "owner", ...values });
    const { fileRefId, fileLeft } = await receipt("bound", {
      entityType: entity.name,
      entityId: id,
      fieldName: "cover",
    });
    await deleteFile(fileRefId);

    await emptyTrash();

    expect(await fileLeft()).toEqual(left);
  });

  test.each([
    ["under retention", lastYear, KEPT],
    ["past its retention", elevenYearsAgo, GONE],
  ])("unbound, as cover of an invoice %s", async (_case, values, left) => {
    const { seed, receipt, deleteFile, emptyTrash } = tenantWithTrash();
    const { fileRefId, fileLeft } = await receipt("unbound");
    await seed(invoiceEntity, { label: "owner", ...values, cover: fileRefId });
    await deleteFile(fileRefId);

    await emptyTrash();

    expect(await fileLeft()).toEqual(left);
  });

  test("goes although an invoice of another tenant names it", async () => {
    const [owner, stranger] = [tenantWithTrash(), tenantWithTrash()];
    const { fileRefId, fileLeft } = await owner.receipt("foreign");
    await stranger.seed(invoiceEntity, { label: "foreign", ...lastYear, cover: fileRefId });
    await owner.deleteFile(fileRefId);

    await owner.emptyTrash();

    expect(await fileLeft()).toEqual(GONE);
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

test("an unreadable override also stops a deletion the entity declares itself", async () => {
  const { trash, seed, override, emptyTrash, runCleanupJob, labels } = tenantWithTrash();
  await override(noteEntity, { strategy: "blockDelete", keepFor: "10 years" });
  await seed(noteEntity, { label: "alive" }, 60);
  await trash(noteEntity, "deleted");

  await emptyTrash();
  await runCleanupJob();

  expect((await labels(noteEntity)).sort()).toEqual(["alive", "deleted"]);
});

test("an unreadable override also outlasts the shorter retention below it", async () => {
  const { trashInvoice, override, emptyTrash, labels } = tenantWithTrash();
  await override(invoiceEntity, { strategy: "blockDelete", keepFor: "15 years" });
  const { fileLeft } = await trashInvoice("eleven-years", dayBefore(11 * YEAR));

  await emptyTrash();

  expect(await labels(invoiceEntity)).toEqual(["eleven-years"]);
  expect(await fileLeft()).toEqual([true, 1]);
});

test("the trash names its period only for rows that really go after it", async () => {
  const [plain, holding] = [tenantWithTrash(), tenantWithTrash()];
  await holding.override(letterEntity, keptFor10Years());
  const shownDays = async (
    { user }: ReturnType<typeof tenantWithTrash>,
    entity: EntityDefinition,
  ) =>
    (
      await stack.http.queryOk<{ retentionDays?: number }>(
        `trash-fixtures:query:${entity.name}:list`,
        { onlyDeleted: true },
        colleagueOf(user, ["Reader"]),
      )
    ).retentionDays;

  expect(await shownDays(plain, letterEntity)).toBe(30);
  expect(await shownDays(plain, invoiceEntity)).toBeUndefined();
  expect(await shownDays(holding, letterEntity)).toBeUndefined();
});

test("the system-wide run holds rows of a global entity the same way", async () => {
  const { trash, runCleanupJob, labels } = tenantWithTrash(createSystemUser(SYSTEM_TENANT_ID));
  await trash(globalEntity, "held");
  await trash(globalEntity, "over", 11 * YEAR);

  await runCleanupJob("soft-delete:job:cleanup-system");

  expect(await labels(globalEntity)).toEqual(["held"]);
});

// Last: its live global row would show up in every other listing of the entity.
test("a receipt bound to a kept record of a global entity stays", async () => {
  const { seed, receipt, deleteFile, emptyTrash } = tenantWithTrash();
  const id = await seed(globalEntity, { label: "owner" });
  const { fileRefId, fileLeft } = await receipt("global", {
    entityType: globalEntity.name,
    entityId: id,
    fieldName: "cover",
  });
  await deleteFile(fileRefId);

  await emptyTrash();

  expect(await fileLeft()).toEqual([true, 1]);
});
