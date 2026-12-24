// Shared stage of the documents tests: records that own or link documents, jobs that file them,
// and what a test does as one of the people of a tenant of its own. The clock stands at 2026-06-15.

import { expect } from "bun:test";
import {
  createEntity,
  createEntityExecutor,
  createFileField,
  createTextField,
  defineEntityCreateHandler,
  defineEntityDeleteHandler,
  defineEntityDetailHandler,
  defineEntityListHandler,
  defineEntityUpdateHandler,
  defineFeature,
  defineQueryHandler,
  type FeatureDefinition,
  from,
  type JobContext,
  type SessionUser,
  SYSTEM_ROLE,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  bindPendingFileRef,
  createFileRefFromBytes,
  createFilesFeature,
  createInMemoryFileProvider,
} from "@cosmicdrift/kumiko-framework/files";
import {
  buildMultipartBody,
  colleagueOf,
  patchFileInstanceofForBunTest,
  runJob,
  setupTestStackForSuite,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { WhereRule } from "@cosmicdrift/kumiko-types/ownership";
import * as z from "zod";
import { documentIdForFile } from "../aggregate-id.ts";
import { createDocumentsFeature, type DocumentsFeatureOptions } from "../feature.ts";

const openToAll = { openToAll: { reason: "test handler callable by any signed-in test user" } };
const text = (maxLength: number) =>
  createTextField({ required: true, maxLength, personal: false, reason: "test_fixture" });

const propertyEntity = createEntity({
  name: "property",
  table: "doc_t_properties",
  fields: { name: text(64) },
  access: { read: { PropertyReader: "all", NoContracts: "all", TenantAdmin: "all" } },
});
const leaseEntity = createEntity({
  name: "lease",
  table: "doc_t_leases",
  fields: {
    name: text(64),
    propertyId: text(64),
    file: createFileField(),
    secret: createFileField({ access: { read: { SecretReader: "all", TenantAdmin: "all" } } }),
  },
  access: { read: { LeaseReader: "all", TenantAdmin: "all" } },
});
// Readable by role, but no query handler is registered for it: the handler gate must hide its files.
const memoEntity = createEntity({
  name: "memo",
  table: "doc_t_memos",
  fields: { name: text(64), propertyId: text(64), file: createFileField() },
  access: { read: { MemoReader: "all", TenantAdmin: "all" } },
});

// Its detail query is TenantAdmin-only, while an open query names it in liveEntities: only the
// detail query decides who may open a vault record, and with it the documents it owns.
const vaultEntity = createEntity({
  name: "vault",
  table: "doc_t_vaults",
  fields: { name: text(64), propertyId: text(64), file: createFileField() },
});

// Link targets without an update handler: ledger declares who writes it, crate declares nothing.
const ledgerEntity = createEntity({
  name: "ledger",
  table: "doc_t_ledgers",
  fields: { name: text(64) },
  access: {
    read: { LedgerReader: "all", LedgerEditor: "all", TenantAdmin: "all" },
    write: { LedgerEditor: "all" },
  },
});
const crateEntity = createEntity({
  name: "crate",
  table: "doc_t_crates",
  fields: { name: text(64) },
  access: { read: { LedgerReader: "all", TenantAdmin: "all" } },
});

// Write rule bound to the row: a LedgerEditor may only link documents to the shelves they own.
const shelfEntity = createEntity({
  name: "shelf",
  table: "doc_t_shelves",
  fields: { name: text(64), ownerId: text(64) },
  access: {
    read: { LedgerReader: "all", LedgerEditor: "all", TenantAdmin: "all" },
    write: { LedgerEditor: from("user:id", "ownerId") },
  },
});

const PDF = new TextEncoder().encode("%PDF-1.4 fixture");

/** A file made by a job, attached the way a rendered or migrated PDF is. */
async function storedPdf(
  ctx: JobContext,
  attachTo: Parameters<typeof createFileRefFromBytes>[1]["attachTo"],
): Promise<string> {
  const stored = await createFileRefFromBytes(
    { ...ctx, user: ctx.systemUser },
    { fileName: "generated.pdf", mimeType: "application/pdf", data: PDF, attachTo },
  );
  if (!stored.isSuccess) throw new Error(stored.error.message);
  return stored.data.id;
}

async function writeInJob(ctx: JobContext, handler: string, payload: object): Promise<void> {
  const written = await ctx.dispatch.write(handler, payload);
  if (!written.isSuccess) throw new Error(written.error.message);
}

const hostFeature = defineFeature("doc-fixtures", (r) => {
  r.entity(memoEntity);
  r.entity(vaultEntity);
  for (const [name, entity] of [
    ["property", propertyEntity],
    ["lease", leaseEntity],
    ["ledger", ledgerEntity],
    ["crate", crateEntity],
    ["shelf", shelfEntity],
  ] as const) {
    r.entity(entity);
    r.writeHandler(defineEntityCreateHandler(name, entity, { access: openToAll }));
    r.queryHandler(defineEntityListHandler(name, entity, { access: openToAll }));
    r.queryHandler(defineEntityDetailHandler(name, entity, { access: openToAll }));
  }
  r.writeHandler(defineEntityCreateHandler("memo", memoEntity, { access: openToAll }));
  r.writeHandler(defineEntityCreateHandler("vault", vaultEntity, { access: openToAll }));
  r.queryHandler(
    defineEntityDetailHandler("vault", vaultEntity, { access: { roles: ["TenantAdmin"] } }),
  );
  r.queryHandler(
    defineQueryHandler({
      name: "vault-signal",
      schema: z.object({}),
      access: openToAll,
      liveEntities: ["vault"],
      unfilteredResult: {
        reason: "returns an empty object, only names the vault entity for live signals",
      },
      description: "Test query that names the vault entity in liveEntities without reading it.",
      handler: async () => ({}),
    }),
  );
  r.writeHandler(
    defineEntityUpdateHandler("property", propertyEntity, {
      access: { roles: ["PropertyEditor", "NoContracts", "TenantAdmin"] },
    }),
  );
  r.writeHandler(defineEntityUpdateHandler("lease", leaseEntity, { access: openToAll }));
  r.writeHandler(defineEntityDeleteHandler("lease", leaseEntity, { access: openToAll }));

  // The file a job generates (a rendered PDF) is bound to the record through a normal save.
  r.writeHandler({
    name: "lease:set-file",
    schema: z.object({ id: z.uuid(), version: z.number(), file: z.uuid() }),
    access: { roles: [SYSTEM_ROLE] },
    handler: async (event, ctx) =>
      createEntityExecutor(leaseEntity).executor.update(
        {
          id: event.payload.id,
          version: event.payload.version,
          changes: { file: event.payload.file },
        },
        event.user,
        ctx.db,
      ),
  });
  r.writeHandler({
    name: "lease:archive-document",
    schema: z.object({ id: z.uuid() }),
    access: { roles: [SYSTEM_ROLE] },
    escapeHatch: {
      reason: "test fixture archives a filed document stream",
      grants: ["streamArchive"],
    },
    handler: async (event, ctx) => {
      await ctx.events.archive(event.payload.id, {
        aggregateType: "filed-document",
        blindArchiveReason: "test fixture archives regardless of concurrent appends",
      });
      return { isSuccess: true as const, data: {} };
    },
  });
  const manualJob = { trigger: { manual: true }, retries: 0 } as const;
  r.job({
    ...manualJob,
    name: "archive-document",
    handler: (payload, ctx) =>
      writeInJob(ctx, "doc-fixtures:write:lease:archive-document", { id: payload["id"] }),
  });
  // The migration path: a system job creates the file bound to the document and imports it.
  r.job({
    ...manualJob,
    name: "import-document",
    handler: async ({ propertyId, ...payload }, ctx) => {
      const id = z.uuid().parse(payload["id"]);
      const attachTo = { entityType: "filed-document", entityId: id, fieldName: "file" };
      await writeInJob(ctx, "documents:write:import", {
        title: "Imported",
        category: "contract",
        ...payload,
        fileRefId: await storedPdf(ctx, attachTo),
        links: [{ entityType: "property", entityId: propertyId }],
      });
    },
  });
  // A generated file bound to a record without any save: the lease field never names it, so only
  // the explicit import brings it in as a document.
  r.job({
    ...manualJob,
    name: "bind-and-import",
    handler: async (payload, ctx) => {
      const leaseId = z.uuid().parse(payload["leaseId"]);
      const fileRefId = await storedPdf(ctx, { entityType: "lease", fieldName: "file" });
      const outcome = await bindPendingFileRef({
        fileRefId,
        entityName: "lease",
        fieldName: "file",
        entityId: leaseId,
        user: ctx.systemUser,
        db: ctx.db,
      });
      if (outcome !== "bound") throw new Error(`bind outcome: ${outcome}`);
      await writeInJob(ctx, "documents:write:import", {
        id: documentIdForFile(ctx.systemUser.tenantId, fileRefId),
        title: "Bound",
        category: "contract",
        fileRefId,
        links: [{ entityType: "lease", entityId: leaseId }],
      });
    },
  });
  r.job({
    ...manualJob,
    name: "render-lease-pdf",
    handler: async (payload, ctx) => {
      const id = z.uuid().parse(payload["leaseId"]);
      const file = await storedPdf(ctx, { entityType: "lease", entityId: id, fieldName: "file" });
      const version = payload["version"];
      await writeInJob(ctx, "doc-fixtures:write:lease:set-file", { id, version, file });
    },
  });
});

const hidesContracts: WhereRule = {
  kind: "where",
  where: (_user, ctx) => ({
    sqlText: `${ctx.tableName}.category <> $${ctx.paramStart}`,
    params: ["contract"],
  }),
};

const toProperty = (row: Record<string, unknown>) => [
  { entityType: "property", entityId: String(row["propertyId"]) },
];

const documentsFeature = (linkReadMode: DocumentsFeatureOptions["linkReadMode"]) =>
  createDocumentsFeature({
    ...(linkReadMode !== undefined && { linkReadMode }),
    categories: ["contract", "id"],
    linkTargets: ["property", "lease", "ledger", "crate", "shelf"],
    access: openToAll,
    // Every test role reads all the gate allows; the system role is left out on purpose, so
    // capture and import must work without it.
    readAccess: {
      TenantAdmin: "all",
      PropertyReader: "all",
      LeaseReader: "all",
      PropertyEditor: "all",
      Nobody: "all",
      MemoReader: "all",
      SecretReader: "all",
      LedgerReader: "all",
      LedgerEditor: "all",
      NoContracts: hidesContracts,
    },
    capture: [
      {
        entity: "lease",
        field: "file",
        category: "contract",
        title: (row) => `Lease ${String(row["name"])}`,
        links: toProperty,
      },
      { entity: "lease", field: "secret", category: "id", title: () => "Secret" },
      {
        entity: "vault",
        field: "file",
        category: "contract",
        title: () => "Vault",
        links: toProperty,
      },
      {
        entity: "memo",
        field: "file",
        category: "contract",
        title: () => "Memo",
        links: toProperty,
      },
    ],
  });

export const FIRST_VERSION = 1;

type Payload = Record<string, unknown>;
type DocumentRow = { readonly id: string; readonly title: string };
type DocumentPage = { readonly rows: readonly DocumentRow[]; readonly total?: number };

export type DocumentsStage = ReturnType<typeof documentsStage>;

export function documentsStage(
  linkReadMode?: DocumentsFeatureOptions["linkReadMode"],
  extraFeatures: readonly FeatureDefinition[] = [],
) {
  patchFileInstanceofForBunTest();
  const stack = setupTestStackForSuite(() => ({
    features: [createFilesFeature(), hostFeature, documentsFeature(linkReadMode), ...extraFeatures],
    files: { storageProvider: createInMemoryFileProvider() },
    jobs: { consumerLane: "worker" },
    extraContext: { clock: { now: () => Temporal.Instant.from("2026-06-15T10:00:00Z") } },
  }));

  async function upload(user: SessionUser, entityType: string, fieldName = "file") {
    const form = new FormData();
    form.append("entityType", entityType);
    form.append("fieldName", fieldName);
    form.append("file", new File([Buffer.from(PDF)], "doc.pdf", { type: "application/pdf" }));
    const { body, contentType } = await buildMultipartBody(form);
    const response = await stack.app.request("/api/files", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${await stack.jwt.sign(user)}`,
        "Content-Type": contentType,
      },
      body,
    });
    expect(response.status).toBe(201);
    return z.object({ id: z.string() }).parse(await response.json()).id;
  }

  /** The id of a new `entity` record. */
  const create = async (user: SessionUser, entity: string, values: Payload) =>
    (await stack.http.writeOk<{ id: string }>(`doc-fixtures:write:${entity}:create`, values, user))
      .id;
  /** The status the documents handler answers with. */
  const write = async (user: SessionUser, handler: string, payload: Payload) =>
    (await stack.http.write(`documents:write:${handler}`, payload, user)).status;

  /** The titles of a list. Its total must not count a document the list leaves out. */
  async function titlesIn(user: SessionUser, query: string, payload: Payload): Promise<string[]> {
    const page = await stack.http.queryOk<DocumentPage>(
      `documents:query:${query}`,
      { limit: 100, totalCount: true, ...payload },
      user,
    );
    expect(page.total).toBe(page.rows.length);
    return page.rows.map(({ title }) => title).sort();
  }

  return {
    stack,
    upload,
    create,
    write,

    /** A tenant of its own with one property; `as` is a colleague of the admin. */
    async office() {
      const admin = userOfNewTenant();
      const propertyId = await create(admin, "property", { name: "Main street 1" });
      return {
        admin,
        propertyId,
        as: (...roles: string[]) => colleagueOf(admin, roles),
        /** A lease of the property with an uploaded file, captured as "Lease <name>". */
        lease: async (name: string, values: Payload = {}) =>
          create(admin, "lease", {
            name,
            propertyId,
            file: await upload(admin, "lease"),
            ...values,
          }),
        runJob: (name: string, payload: Payload) =>
          runJob(stack, `doc-fixtures:job:${name}`, {
            tenantId: admin.tenantId,
            propertyId,
            ...payload,
          }),
      };
    },

    /** Files an uploaded document that no record is linked to yet. */
    async fileDocument(user: SessionUser, title: string): Promise<string> {
      const file = await upload(user, "filed-document");
      const created = await stack.http.writeOk<{ id: string }>(
        "documents:write:filed-document:create",
        { title, category: "id", file },
        user,
      );
      return created.id;
    },

    link: (user: SessionUser, documentId: string, entityType: string, entityId: string) =>
      write(user, "link", { documentId, entityType, entityId }),
    unlink: (user: SessionUser, documentId: string, entityType: string, entityId: string) =>
      write(user, "unlink", { documentId, entityType, entityId }),
    links: async (user: SessionUser, documentId: string) =>
      (
        await stack.http.queryOk<{ rows: readonly { readonly id: string }[] }>(
          "documents:query:filed-document-link:list",
          { limit: 50, filters: [{ field: "documentId", op: "eq", value: documentId }] },
          user,
        )
      ).rows,

    leaseDetail: (user: SessionUser, id: string) =>
      stack.http.queryOk<{ version: number; file: string }>(
        "doc-fixtures:query:lease:detail",
        { id },
        user,
      ),
    documentDetail: (user: SessionUser, id: string) =>
      stack.http.queryOk<{ version: number }>(
        "documents:query:filed-document:detail",
        { id },
        user,
      ),

    visibleTo: (user: SessionUser, payload: Payload = {}) =>
      titlesIn(user, "filed-document:list", payload),
    documentIds: async (user: SessionUser, payload: Payload = {}) =>
      (
        await stack.http.queryOk<DocumentPage>(
          "documents:query:filed-document:list",
          { limit: 100, ...payload },
          user,
        )
      ).rows.map(({ id }) => id),
    documentsOf: (user: SessionUser, entityType: string, entityId: string) =>
      titlesIn(user, "for-record", { entityType, entityId }),
  };
}
