// An upload waits for its record: custom handlers bind it with bindPendingFileRef, the system
// handler bind-referenced-files repairs records that already name it, and
// copyPendingFileRefsToTenant hands it to a record of another tenant.

import { describe, expect, test } from "bun:test";
import {
  bindPendingFileRef,
  loadPendingFileRef,
  type PendingFileRef,
} from "@cosmicdrift/kumiko-framework/files";
import {
  colleagueOf,
  probeWriteHandler,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { createEventStoreExecutor, createTenantDb } from "../../db/index.ts";
import {
  createEntity,
  createFileField,
  createFilesField,
  createSystemUser,
  defineFeature,
  type SessionUser,
} from "../../engine/index.ts";
import { ANONYMOUS_ROLE } from "../../engine/system-user.ts";
import { copyPendingFileRefsToTenant } from "../copy-pending-file-refs-to-tenant.ts";
import { getFileRefExecutor } from "../create-file-ref.ts";
import { createTenantFileContext } from "../file-handle.ts";
import { findImplicitEntityTable } from "../record-write-check.ts";
import {
  filesStage,
  NONEXISTENT_ID,
  NOTHING_STORED,
  PDF_TEXT,
  pdfFile,
  plainText,
  requiredText,
  textBytes,
} from "./files-stage.ts";

const dossierEntity = createEntity({
  name: "dossier",
  table: "pending_binding_dossiers",
  fields: { title: requiredText, scan: createFileField(), cover: createFileField() },
});

const bindingFeature = defineFeature("binding", (r) => {
  const access = { roles: ["User"] };
  r.crud(dossierEntity, { write: { access }, read: { access } });
  r.entity(
    createEntity({ name: "plain", table: "pending_binding_plain", fields: { title: plainText } }),
  );

  const lookup = z.object({
    fileRefId: z.string(),
    fieldName: z.string(),
    asVisitor: z.boolean(),
  });
  // A visitor keeps the uploader's id here: only the role tells that the session is anonymous.
  const callerOf = (user: SessionUser, asVisitor: boolean) =>
    asVisitor ? { ...user, roles: [ANONYMOUS_ROLE] } : user;
  r.writeHandler(
    probeWriteHandler(
      "load",
      lookup,
      async ({ db }, { asVisitor, ...file }, user) => ({
        pending:
          (await loadPendingFileRef({
            ...file,
            entityName: "dossier",
            user: callerOf(user, asVisitor),
            db,
          })) ?? null,
      }),
      ["User"],
    ),
  );
  r.writeHandler(
    probeWriteHandler(
      "bind",
      lookup.extend({ entityId: z.string() }),
      async ({ db }, { asVisitor, ...file }, user) => ({
        outcome: await bindPendingFileRef({
          ...file,
          entityName: "dossier",
          user: callerOf(user, asVisitor),
          db,
        }),
      }),
      ["User"],
    ),
  );
});

const REPORT_FORM = "copying:screen:report-form";
const copyingFeature = defineFeature("copying", (r) => {
  r.systemScope();
  r.entity(
    createEntity({
      name: "ticket",
      table: "pending_binding_tickets",
      fields: { title: plainText, attachments: createFilesField({ accept: ["pdf"], maxCount: 3 }) },
    }),
  );
  r.writeHandler(probeWriteHandler("submit", z.object({}), async () => ({}), ["User"]));
  r.screen({
    id: "report-form",
    type: "actionForm",
    dormant: true,
    handler: "copying:write:submit",
    fields: { docs: createFilesField({ accept: ["pdf"], maxCount: 3 }) },
    layout: { sections: [{ fields: ["docs"] }] },
  });
  r.writeHandler({
    name: "copy",
    schema: z.object({
      fileIds: z.array(z.string()),
      ticketId: z.string(),
      targetTenantId: z.string(),
    }),
    access: { roles: ["User"] },
    handler: async ({ payload: { fileIds, ticketId, targetTenantId }, user }, ctx) => {
      const resolver = ctx.services._fileProviderResolver;
      if (!ctx.systemDb || !resolver) throw new Error("copying needs systemDb and a file resolver");
      const db = ctx.systemDb.acknowledgeCrossTenant("test copies across tenants");
      const copied = await copyPendingFileRefsToTenant({
        source: {
          db,
          user,
          files: ctx.services.files,
          entityType: REPORT_FORM,
          fieldName: "docs",
        },
        target: {
          db,
          user: targetTenantId === user.tenantId ? user : createSystemUser(targetTenantId),
          registry: ctx.registry,
          files: createTenantFileContext(resolver, targetTenantId),
          attachTo: { entityType: "ticket", fieldName: "attachments", entityId: ticketId },
        },
        fileIds,
      });
      return copied.isSuccess ? { isSuccess: true, data: { ids: copied.data } } : copied;
    },
  });
});

const files = filesStage({ features: [bindingFeature, copyingFeature] });

type BindOutcome = Awaited<ReturnType<typeof bindPendingFileRef>>;
const SCAN = { entityType: "dossier", fieldName: "scan" };
const COVER = { entityType: "dossier", fieldName: "cover" };
const newUser = () => userOfNewTenant(["User"]);
const boundTo = async (id: string) => (await files.fileRow(id))?.entityId;

describe("a custom handler", () => {
  async function load(user: SessionUser, fileRefId: string, options = {}) {
    const payload = { fileRefId, fieldName: "scan", asVisitor: false, ...options };
    const answer = await files.stack.http.writeOk<{ pending: PendingFileRef | null }>(
      "binding:write:load",
      payload,
      user,
    );
    return answer.pending;
  }
  async function bind(user: SessionUser, fileRefId: string, entityId: string, asVisitor = false) {
    const answer = await files.stack.http.writeOk<{ outcome: BindOutcome }>(
      "binding:write:bind",
      { fileRefId, entityId, fieldName: "scan", asVisitor },
      user,
    );
    return answer.outcome;
  }

  test("loads the technical fields of the caller's own upload, not its name", async () => {
    const user = newUser();
    const { id, storageKey } = await files.uploaded(user, pdfFile(), SCAN);

    expect(await load(user, id)).toEqual({
      id,
      storageKey,
      mimeType: "application/pdf",
      size: PDF_TEXT.length,
      version: 1,
    });
  });

  test("gets nothing for other users, another field or a malformed id", async () => {
    const user = newUser();
    const id = await files.upload(user, pdfFile(), SCAN);

    expect(await load(colleagueOf(user, ["User"]), id)).toBeNull();
    expect(await load(newUser(), id)).toBeNull();
    expect(await load(user, id, { fieldName: "cover" })).toBeNull();
    expect(await load(user, "not-a-uuid")).toBeNull();
  });

  test("binds an upload once: afterwards it is neither loaded nor bound again", async () => {
    const user = newUser();
    const id = await files.upload(user, pdfFile(), SCAN);
    const entityId = crypto.randomUUID();

    expect(await bind(user, id, entityId)).toBe("bound");
    expect(await boundTo(id)).toBe(entityId);

    expect(await load(user, id)).toBeNull();
    expect(await bind(user, id, crypto.randomUUID())).toBe("not-pending");
    expect(await boundTo(id)).toBe(entityId);
  });

  test("does not bind a colleague's upload or one meant for another field", async () => {
    const user = newUser();
    const scan = await files.upload(user, pdfFile(), SCAN);
    const cover = await files.upload(user, pdfFile(), COVER);

    expect(await bind(colleagueOf(user, ["User"]), scan, crypto.randomUUID())).toBe("not-pending");
    expect(await bind(user, cover, crypto.randomUUID())).toBe("not-pending");
    expect([await boundTo(scan), await boundTo(cover)]).toStrictEqual([null, null]);
  });

  test("an anonymous session owns no upload, even with the uploader's id", async () => {
    const user = newUser();
    const id = await files.upload(user, pdfFile(), SCAN);

    expect(await load(user, id, { asVisitor: true })).toBeNull();
    expect(await bind(user, id, crypto.randomUUID(), true)).toBe("not-pending");
    expect(await boundTo(id)).toBeNull();
    expect(await load(user, id)).toMatchObject({ id });
  });

  test("of two parallel binds one wins and the file points at the winner", async () => {
    const user = newUser();
    const id = await files.upload(user, pdfFile(), SCAN);
    const entityIds = [crypto.randomUUID(), crypto.randomUUID()];

    const outcomes = await Promise.all(entityIds.map((entityId) => bind(user, id, entityId)));

    const losers = outcomes.filter((outcome) => outcome !== "bound");
    expect(losers).toHaveLength(1);
    expect(losers[0]).toMatch(/^(not-pending|version-conflict)$/);
    expect(await boundTo(id)).toBe(entityIds[outcomes.indexOf("bound")] ?? "no winner");
  });
});

describe("files:write:bind-referenced-files", () => {
  const BIND = "files:write:bind-referenced-files";

  // Past the save lifecycle, as a custom handler or an import writes records: no file is checked
  // or bound. `creator` counts as the record's author.
  async function writtenDossier(creator: SessionUser, values: Record<string, unknown>) {
    const table = findImplicitEntityTable(files.stack.registry, "dossier");
    if (!table) throw new Error("the dossier table is not registered");
    const db = createTenantDb({ db: files.stack.db, tenantId: creator.tenantId });
    const executor = createEventStoreExecutor(table, dossierEntity, { entityName: "dossier" });
    const created = await executor.create({ title: "Dossier", ...values }, creator, db);
    if (!created.isSuccess) throw new Error(created.error.message);
    return String(created.data.id);
  }

  async function generatedBySystem(
    { tenantId }: SessionUser,
    field: { entityType?: string; fieldName?: string },
  ): Promise<string> {
    const id = crypto.randomUUID();
    const storageKey = `${tenantId}/generated/${id}.pdf`;
    await files.storage.write(storageKey, textBytes(PDF_TEXT), "application/pdf");
    const created = await getFileRefExecutor().create(
      {
        id,
        storageKey,
        fileName: "generated.pdf",
        mimeType: "application/pdf",
        size: PDF_TEXT.length,
        entityType: field.entityType ?? null,
        fieldName: field.fieldName ?? null,
        entityId: null,
      },
      createSystemUser(tenantId),
      createTenantDb({ db: files.stack.db, tenantId }),
    );
    expect(created.isSuccess).toBe(true);
    return id;
  }

  const byCreator = (creator: SessionUser, field: Record<string, string>) =>
    files.upload(creator, pdfFile(), field);
  const byColleague = (creator: SessionUser, field: Record<string, string>) =>
    files.upload(colleagueOf(creator, ["User"]), pdfFile(), field);

  async function bindReferenced({ tenantId }: SessionUser, payload: Record<string, unknown>) {
    const command = { entityType: "dossier", ...payload };
    const result = await files.stack.dispatcher.write(BIND, command, createSystemUser(tenantId));
    if (!result.isSuccess) throw new Error(result.error.message);
    return z
      .strictObject({ bound: z.number(), skipped: z.number(), nextAfterId: z.string().nullable() })
      .parse(result.data);
  }

  test.each([
    ["the creator's upload without a target", byCreator, {}],
    ["the creator's upload for this field", byCreator, SCAN],
    ["a file the system generated for this field", generatedBySystem, SCAN],
  ])("binds %s, so every reader of the record can open it", async (_name, fileBy, field) => {
    const creator = newUser();
    const reader = colleagueOf(creator, ["User"]);
    const scan = await fileBy(creator, field);
    const dossierId = await writtenDossier(creator, { scan });
    expect(await files.statuses(scan, reader)).toEqual([404]);

    const result = await bindReferenced(creator, { entityIds: [dossierId] });

    expect(result).toEqual({ bound: 1, skipped: 0, nextAfterId: null });
    expect(await files.fileRow(scan)).toMatchObject({ ...SCAN, entityId: dossierId });
    expect(await files.statuses(scan, reader)).toEqual([200]);
  });

  test.each([
    ["the creator's upload for another field", byCreator, COVER],
    ["a file someone else uploaded", byColleague, {}],
    ["a file the system generated for no field", generatedBySystem, {}],
    ["a file the system generated for another field", generatedBySystem, COVER],
  ])("skips %s and keeps it private", async (_name, fileBy, field) => {
    const creator = newUser();
    const scan = await fileBy(creator, field);
    const dossierId = await writtenDossier(creator, { scan });

    const result = await bindReferenced(creator, { entityIds: [dossierId] });

    expect(result).toEqual({ bound: 0, skipped: 1, nextAfterId: null });
    expect(await boundTo(scan)).toBeNull();
    expect(await files.statuses(scan, colleagueOf(creator, ["User"]))).toEqual([404]);
  });

  test("writing the id of a colleague's file into a record does not open it", async () => {
    const creator = newUser();
    const scan = await byColleague(creator, {});
    const dossierId = await writtenDossier(creator, { scan });
    await bindReferenced(creator, { entityIds: [dossierId] });
    expect(await files.statuses(scan, creator)).toEqual([404]);
  });

  test("never takes a file from another record", async () => {
    const user = newUser();
    const scan = await files.upload(user, pdfFile(), SCAN);
    const owner = await files.records("binding", "dossier").create(user, { title: "Owner", scan });
    expect(await boundTo(scan)).toBe(owner);
    const second = await writtenDossier(user, { scan });

    const result = await bindReferenced(user, { entityIds: [second] });

    expect(result).toEqual({ bound: 0, skipped: 1, nextAfterId: null });
    expect(await boundTo(scan)).toBe(owner);
  });

  test("skips files of another tenant and files that do not exist", async () => {
    const user = newUser();
    const scan = await files.upload(newUser(), pdfFile());
    const dossierId = await writtenDossier(user, { scan, cover: NONEXISTENT_ID });

    const result = await bindReferenced(user, { entityIds: [dossierId] });

    expect(result).toEqual({ bound: 0, skipped: 2, nextAfterId: null });
    expect(await boundTo(scan)).toBeNull();
  });

  test("pages through all records with limit and afterId", async () => {
    const user = newUser();
    const recordOfFile = new Map<string, string>();
    for (const name of ["a.pdf", "b.pdf", "c.pdf"]) {
      const scan = await files.upload(user, pdfFile(name));
      recordOfFile.set(scan, await writtenDossier(user, { scan }));
    }

    const firstPage = await bindReferenced(user, { limit: 2 });
    expect(firstPage).toEqual({ bound: 2, skipped: 0, nextAfterId: expect.any(String) });
    const lastPage = await bindReferenced(user, { limit: 2, afterId: firstPage.nextAfterId });
    expect(lastPage).toEqual({ bound: 1, skipped: 0, nextAfterId: null });

    for (const [scan, dossierId] of recordOfFile) expect(await boundTo(scan)).toBe(dossierId);
  });

  test("rejects an entity without file fields and an unknown one", async () => {
    const system = createSystemUser(newUser().tenantId);
    for (const entityType of ["plain", "ghost"]) {
      expect(await files.stack.dispatcher.write(BIND, { entityType }, system)).toMatchObject({
        isSuccess: false,
        error: { code: "validation_error" },
      });
    }
  });

  test.each(["Admin", "TenantAdmin", "User"])("is refused for the role %s", async (role) => {
    const refused = await files.stack.http.writeErr(
      BIND,
      { entityType: "dossier" },
      userOfNewTenant([role]),
    );
    expect(refused.code).toBe("access_denied");
  });
});

describe("copyPendingFileRefsToTenant", () => {
  const COPY = "copying:write:copy";
  const formUpload = (user: SessionUser, name?: string) =>
    files.upload(user, pdfFile(name), { actionForm: REPORT_FORM, fieldName: "docs" });
  const copied = async (
    user: SessionUser,
    target: SessionUser,
    fileId: string,
    ticketId: string,
  ) => {
    const payload = { fileIds: [fileId], ticketId, targetTenantId: target.tenantId };
    return (await files.stack.http.writeOk<{ ids: string[] }>(COPY, payload, user)).ids;
  };

  test("moves an upload into the target tenant with its content and name", async () => {
    const user = newUser();
    const target = userOfNewTenant(["Admin"]);
    const ticketId = crypto.randomUUID();
    const sourceId = await formUpload(user, "evidence.pdf");

    const ids = await copied(user, target, sourceId, ticketId);

    expect(ids).toEqual([expect.any(String)]);
    const [copyId = ""] = ids;
    expect(copyId).not.toBe(sourceId);
    expect(await files.fileRow(copyId)).toMatchObject({
      tenantId: target.tenantId,
      entityType: "ticket",
      fieldName: "attachments",
      entityId: ticketId,
      mimeType: "application/pdf",
      isDeleted: false,
    });
    const download = await files.request(target, copyId);
    expect(download.status).toBe(200);
    expect(await download.text()).toBe(PDF_TEXT);
    expect(download.headers.get("content-disposition")).toContain("evidence.pdf");

    expect(await files.fileRow(sourceId)).toMatchObject({ isDeleted: true });
    expect(await files.statuses(sourceId, user)).toEqual([404]);
  });

  test("binds in place when the target is the caller's own tenant", async () => {
    const user = newUser();
    const ticketId = crypto.randomUUID();
    const fileId = await formUpload(user);

    expect(await copied(user, user, fileId, ticketId)).toEqual([fileId]);
    expect(await files.fileRow(fileId)).toMatchObject({
      entityType: "ticket",
      fieldName: "attachments",
      entityId: ticketId,
      isDeleted: false,
    });
  });

  test("copies nothing when one of the files is a colleague's or unknown", async () => {
    const user = newUser();
    const target = newUser();
    const own = await formUpload(user);
    const foreign = await formUpload(colleagueOf(user, ["User"]));
    const before = await files.stored(user);

    for (const refusedId of [foreign, crypto.randomUUID()]) {
      const refused = await files.stack.http.writeErr(
        COPY,
        {
          fileIds: [own, refusedId],
          ticketId: crypto.randomUUID(),
          targetTenantId: target.tenantId,
        },
        user,
      );
      expect(refused.code).toBe("unprocessable");
    }

    expect(await files.stored(user)).toEqual(before);
    expect(await files.stored(target)).toEqual(NOTHING_STORED);
    for (const id of [own, foreign]) {
      expect(await files.fileRow(id)).toMatchObject({ isDeleted: false, entityId: null });
    }
  });
});
