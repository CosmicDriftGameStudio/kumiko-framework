// Who reaches the attachment of a mail: as a download, through a document that holds the file, or
// attached to an outgoing mail. All follow the mail itself: a personal mailbox is its owner's
// alone, without an exception for admins. Also the attachment limits of outgoing mails.

import { beforeAll, describe, expect, test } from "bun:test";
import { buildEntityTable, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createFileField,
  createTextField,
  defineEntityCreateHandler,
  defineEntityDetailHandler,
  defineFeature,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createFileRefFromBytes,
  fileRefsTable,
  fileUploadLedgerTable,
} from "@cosmicdrift/kumiko-framework/files";
import {
  buildMultipartBody,
  colleagueOf,
  patchFileInstanceofForBunTest,
  probeWriteHandler,
  seedRow,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { sentMailsOf } from "../../inbound-provider-inmemory/index.ts";
import { inboundMessageAggregateId } from "../aggregate-id.ts";
import { INBOUND_MESSAGE_AGGREGATE_TYPE } from "../events.ts";
import { isVisibleToCaller } from "../handlers/scope-visibility.ts";
import {
  inboundMessagesProjectionTable,
  MAIL_SEND_ERRORS,
  OUTBOUND_ATTACHMENTS_MAX_BYTES,
  OUTBOUND_ATTACHMENTS_MAX_COUNT,
  outboundMailMessageSchema,
  sendMailFromAccount,
} from "../index.ts";
import { resolveOutboundAttachments } from "../outbound-attachments.ts";
import { mailAdmin, mailStackForSuite, pdf } from "./mail-stage.ts";

const title = createTextField({ personal: false, reason: "test_fixture", required: true });
const documentEntity = createEntity({
  name: "document",
  table: "mail_access_documents",
  fields: { title, file: createFileField() },
  readGate: { fileOwner: { field: "file" } },
});
const documentTable = buildEntityTable(documentEntity);
const dossierEntity = createEntity({
  name: "dossier",
  table: "mail_access_dossiers",
  fields: { title, scan: createFileField() },
});

const appFeature = defineFeature("mail-app", (r) => {
  r.crud(documentEntity, {
    write: { access: { roles: ["SystemAdmin"] } },
    read: { access: { roles: ["User", "TenantAdmin", "SystemAdmin"] } },
  });
  r.entity(dossierEntity);
  const admins = { access: { roles: ["TenantAdmin"] } };
  r.writeHandler(defineEntityCreateHandler("dossier", dossierEntity, admins));
  r.queryHandler(defineEntityDetailHandler("dossier", dossierEntity, admins));
  r.writeHandler(
    probeWriteHandler(
      "resolve",
      z.object({ fileIds: z.array(z.string()) }),
      async (ctx, { fileIds }) => {
        const resolved = await resolveOutboundAttachments(ctx, fileIds);
        return resolved.isSuccess ? resolved.attachments.length : resolved.failure;
      },
      ["TenantAdmin", "SystemAdmin", "Admin", "User"],
    ),
  );
  r.writeHandler(
    probeWriteHandler(
      "store-file",
      z.object({}),
      (ctx) => {
        const data = Buffer.from("stored file");
        return createFileRefFromBytes(ctx, { fileName: "a.txt", mimeType: "text/plain", data });
      },
      ["TenantAdmin"],
    ),
  );
  r.writeHandler({
    name: "send",
    description: "Sends a mail with bytes produced in the same hook, as an app's handler would.",
    agent: { expose: false },
    schema: z.object({
      accountId: z.string(),
      message: outboundMailMessageSchema,
      renderedSizes: z.array(z.number().int()),
    }),
    access: { roles: ["TenantAdmin"] },
    beforeTransaction: async ({ payload: { accountId, message, renderedSizes } }, ctx) => {
      const attachedBytes = renderedSizes.map((size) => ({
        ...pdf("rendered.pdf"),
        data: new Uint8Array(size).fill(7),
      }));
      return sendMailFromAccount(ctx, { accountId, message, attachedBytes });
    },
    handler: async (event) => ({ isSuccess: true, data: event.prepared }),
  });
});

const mail = mailStackForSuite({ features: [appFeature] });
beforeAll(patchFileInstanceofForBunTest);

/** Imports a mail with an attachment into the mailbox. */
async function attachmentIn(reader: SessionUser, accountId: string) {
  await mail.importMails(accountId, { providerMessageId: "m", text: "x", attachments: [pdf()] });
  const [fileId] = (await mail.contentOf(reader, accountId, "m"))?.attachmentFileIds ?? [];
  if (fileId === undefined) throw new Error("expected the imported attachment");
  return { messageId: inboundMessageAggregateId(accountId, "m"), fileId };
}

const requestAs = async (user: SessionUser, path: string, init: RequestInit = {}) => {
  const Authorization = `Bearer ${await mail.stack.jwt.sign(user)}`;
  const headers = { ...init.headers, Authorization };
  return mail.stack.app.request(path, { ...init, headers });
};

async function upload(user: SessionUser, target: Record<string, string>) {
  const form = new FormData();
  for (const [name, value] of Object.entries(target)) form.append(name, value);
  form.append("file", new File([Buffer.from(pdf().data)], "a.pdf", { type: "application/pdf" }));
  const { body, contentType } = await buildMultipartBody(form);
  const headers = { "Content-Type": contentType };
  return requestAs(user, "/api/files", { method: "POST", headers, body });
}

const resolveAs = (user: SessionUser, fileId: string) =>
  mail.stack.http.writeOk<unknown>("mail-app:write:resolve", { fileIds: [fileId] }, user);

/** The download status and how many files an outgoing mail gets, or why it gets none. */
const reach = async (user: SessionUser, fileId: string) => ({
  download: (await requestAs(user, `/api/files/${fileId}`)).status,
  attach: await resolveAs(user, fileId),
});
const OPEN = { download: 200, attach: 1 };
const HIDDEN = { download: 404, attach: "attachmentInvalid" };

describe("download and attaching to an outgoing mail", () => {
  // "Admin" is a default privileged role of the files feature: it normally reads every file.
  const everyRole = [["User"], ["TenantAdmin"], ["SystemAdmin"], ["Admin"]] as const;

  test("a personal mail's attachment is open to its owner and to no other role", async () => {
    const { connector, owner, accountId } = await mail.connectPersonal();
    const { fileId } = await attachmentIn(owner, accountId);
    expect(await reach(owner, fileId)).toEqual(OPEN);
    expect(await reach(connector, fileId)).toEqual(OPEN);
    for (const roles of everyRole) {
      expect({ roles, ...(await reach(colleagueOf(owner, roles), fileId)) }).toEqual({
        roles,
        ...HIDDEN,
      });
    }
  });

  test("a shared mail's attachment is open to every user of the tenant", async () => {
    const admin = mailAdmin();
    const { fileId } = await attachmentIn(admin, await mail.connect(admin));
    expect(await reach(colleagueOf(admin, ["User"]), fileId)).toEqual(OPEN);
  });

  test("a file of a record the caller cannot read is refused like an unknown id", async () => {
    const admin = mailAdmin();
    const uploaded = await upload(admin, { entityType: "dossier", fieldName: "scan" });
    expect(uploaded.status).toBe(201);
    const { id: scan } = z.object({ id: z.string() }).parse(await uploaded.json());
    await mail.stack.http.writeOk(
      "mail-app:write:dossier:create",
      { title: "Private", scan },
      admin,
    );
    const [ref] = await selectMany(mail.stack.db, fileRefsTable, { id: scan });
    expect(ref?.["entityType"]).toBe("dossier");

    expect(await resolveAs(admin, scan)).toBe(1);
    const member = colleagueOf(admin, ["User"]);
    expect(await resolveAs(member, scan)).toBe("attachmentInvalid");
    expect(await resolveAs(member, crypto.randomUUID())).toBe("attachmentInvalid");
  });
});

test("an upload that names a mail as its target is refused and leaves nothing behind", async () => {
  const admin = mailAdmin();
  const { messageId } = await attachmentIn(admin, await mail.connect(admin));
  const { tenantId } = admin;
  const stored = async () => ({
    records: (await selectMany(mail.stack.db, fileRefsTable, { tenantId })).length,
    files: (await mail.files.list("")).length,
    ledger: (await selectMany(mail.stack.db, fileUploadLedgerTable, {})).length,
  });
  const before = await stored();
  const target = { entityType: INBOUND_MESSAGE_AGGREGATE_TYPE, entityId: messageId };
  const refused = await upload(admin, { ...target, fieldName: "attachmentFileIds" });
  expect(refused.status).toBe(400);
  expect(await stored()).toEqual(before);
});

// The gate asks the message entity's read rule, which is SQL written by hand.
describe("a document whose file is a mail attachment", () => {
  const plantDocument = async ({ tenantId }: SessionUser, file: string) => {
    const id = crypto.randomUUID();
    await seedRow(
      mail.stack.db,
      documentTable,
      { id, tenantId, title: "doc", file },
      { projectionOnly: "fixture plants a projection row without its event" },
    );
    return id;
  };
  const plantFile = async ({ tenantId }: SessionUser, entityId: string) => {
    const id = crypto.randomUUID();
    const file = {
      id,
      tenantId,
      storageKey: `planted-${id}`,
      fileName: "invoice.pdf",
      mimeType: "application/pdf",
      size: 1n,
      entityType: INBOUND_MESSAGE_AGGREGATE_TYPE,
      entityId,
      fieldName: "attachmentFileIds",
    };
    await seedRow(mail.stack.db, fileRefsTable, file, {
      projectionOnly: "fixture plants a projection row without its event",
    });
    return id;
  };
  const listedFor = async (user: SessionUser) => {
    const list = "mail-app:query:document:list";
    const { rows } = await mail.stack.http.queryOk<{ rows: { id: string }[] }>(
      list,
      { limit: 50 },
      user,
    );
    return rows.map(({ id }) => id).sort();
  };

  test("shows for those who may read the mail, never in another tenant", async () => {
    const { connector, owner, accountId } = await mail.connectPersonal();
    const personal = await attachmentIn(owner, accountId);
    const shared = await attachmentIn(owner, await mail.connect(connector));
    const personalDocument = await plantDocument(owner, personal.fileId);
    const sharedDocument = await plantDocument(owner, shared.fileId);
    // Its file record names this tenant's mail: only the tenant scope of the rule hides it.
    const foreigner = colleagueOf(mailAdmin(), ["User"]);
    await plantDocument(foreigner, await plantFile(foreigner, shared.messageId));

    expect(await listedFor(owner)).toEqual([personalDocument, sharedDocument].sort());
    expect(await listedFor(colleagueOf(owner, ["User"]))).toEqual([sharedDocument]);
    expect(await listedFor(colleagueOf(owner))).toEqual([sharedDocument]);
    expect(await listedFor(foreigner)).toEqual([]);
  });

  test("shows for the same callers as isVisibleToCaller, whatever owner is stored", async () => {
    const reader = colleagueOf(mailAdmin(), ["User"]);
    const stranger = colleagueOf(reader, ["User"]);
    const { tenantId } = reader;
    const documents: { id: string; ownerUserId: string | null }[] = [];
    for (const ownerUserId of [null, "", reader.id, stranger.id]) {
      const messageId = crypto.randomUUID();
      const message = {
        id: messageId,
        tenantId,
        accountId: crypto.randomUUID(),
        ownerUserId,
        messageIdHeader: `${messageId}@example.org`,
        threadKey: messageId,
        from: "sender@example.org",
        receivedAt: new Date("2026-01-01T00:00:00Z"),
      };
      await seedRow(mail.stack.db, inboundMessagesProjectionTable, message, {
        projectionOnly: "fixture plants a projection row without its event",
      });
      const id = await plantDocument(reader, await plantFile(reader, messageId));
      documents.push({ id, ownerUserId });
    }
    for (const caller of [reader, stranger]) {
      const visible = documents.filter((row) => isVisibleToCaller(row, caller));
      expect(visible.length).toBeGreaterThan(0);
      expect(await listedFor(caller)).toEqual(visible.map(({ id }) => id).sort());
    }
  });
});

// A handler can attach bytes it just produced (a rendered PDF) next to stored files.
describe("bytes attached by the sending handler", () => {
  const SEND = "mail-app:write:send";
  const mailOf = (accountId: string, renderedSizes: number[], attachmentFileIds?: string[]) => {
    const message = { to: ["kunde@example.org"], subject: "Mahnung", text: "Siehe Anhang" };
    const files = attachmentFileIds && { attachmentFileIds };
    return { accountId, renderedSizes, message: { ...message, ...files } };
  };

  const storedFile = async (admin: SessionUser) => {
    const storeFile = "mail-app:write:store-file";
    const stored = await mail.stack.http.writeOk<{ data: { id: string } }>(storeFile, {}, admin);
    return stored.data.id;
  };

  test("go out after the stored files", async () => {
    const admin = mailAdmin();
    const accountId = await mail.connect(admin);
    await mail.stack.http.writeOk(SEND, mailOf(accountId, [3], [await storedFile(admin)]), admin);
    const attachments = sentMailsOf(accountId).flatMap((sent) => sent.attachments);
    expect(attachments.map(({ fileName, data }) => [fileName, Buffer.from(data)])).toEqual([
      ["a.txt", Buffer.from("stored file")],
      ["rendered.pdf", Buffer.from([7, 7, 7])],
    ]);
  });

  const { attachmentsTooLarge, attachmentInvalid } = MAIL_SEND_ERRORS;
  test.each([
    ["size", [OUTBOUND_ATTACHMENTS_MAX_BYTES], attachmentsTooLarge.i18nKey],
    ["number", Array(OUTBOUND_ATTACHMENTS_MAX_COUNT).fill(1), attachmentInvalid.i18nKey],
  ])(
    "above the %s limit together with a stored file nothing is sent",
    async (_limit, renderedSizes, i18nKey) => {
      const admin = mailAdmin();
      const accountId = await mail.connect(admin);
      const message = mailOf(accountId, renderedSizes, [await storedFile(admin)]);
      const error = await mail.stack.http.writeErr(SEND, message, admin);
      expect(error.i18nKey).toBe(i18nKey);
      expect(sentMailsOf(accountId)).toEqual([]);
    },
  );
});
