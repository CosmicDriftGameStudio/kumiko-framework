// How a mail is removed for good: forgotten by a user, purged by retention, or destroyed with its
// tenant. Row, stored original and attachment go, the neighbour's stay, and nothing brings it back.

import { describe, expect, spyOn, test } from "bun:test";
import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-framework/crypto";
import { createTenantDb, insertOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { isStreamArchived, loadAggregate } from "@cosmicdrift/kumiko-framework/event-store";
import { deleteFileRefsBoundToRecord, fileRefsTable } from "@cosmicdrift/kumiko-framework/files";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { colleagueOf } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { ComplianceProfileHandlers } from "../../compliance-profiles/index.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import {
  driveDestructionToCompletion,
  seedDestroyingTenant,
} from "../../tenant-lifecycle/testing.ts";
import { inboundMessageAggregateId } from "../aggregate-id.ts";
import { seenMessageTable } from "../entities.ts";
import { INBOUND_MESSAGE_AGGREGATE_TYPE } from "../events.ts";
import { InboundMailFoundationHandlers, mailAccountsProjectionTable } from "../index.ts";
import { outboundMailSendsTable } from "../outbound-send-entities.ts";
import { runInboundMailRetention } from "../retention-sweep.ts";
import { mailAdmin, mailStackForSuite, mimeOf, pdf } from "./mail-stage.ts";

const { forgetMessage } = InboundMailFoundationHandlers;
const text = "private words";
const READABLE = { from: "sender@example.com", bodyText: text };
const ERASED = { from: PII_ERASED_SENTINEL, bodyText: PII_ERASED_SENTINEL };
const PRESENT = { row: true, original: true, attachment: "stored", logged: READABLE };
const GONE = { row: false, original: false, attachment: "gone", logged: ERASED };
// Retention leaves the bytes to the framework's soft-delete cleanup.
const EXPIRED_ATTACHMENT = "left to cleanup";

const mail = mailStackForSuite();

function attachmentState(isDeleted: unknown, hasBytes: boolean): string {
  if (isDeleted === undefined && !hasBytes) return "gone";
  if (isDeleted === true && hasBytes) return EXPIRED_ATTACHMENT;
  return isDeleted === false && hasBytes ? "stored" : `deleted: ${isDeleted}, bytes: ${hasBytes}`;
}

/** Imports a mail with original and attachment; `state` tells what is left of it. */
async function importMail(
  reader: SessionUser,
  accountId: string,
  providerMessageId: string,
  receivedAtIso = "2026-07-01T10:00:00Z",
) {
  const files = { rawMime: mimeOf(providerMessageId), attachments: [pdf()] };
  await mail.importMails(accountId, { providerMessageId, receivedAtIso, text, ...files });
  const messageId = inboundMessageAggregateId(accountId, providerMessageId);
  const content = await mail.contentOf(reader, accountId, providerMessageId);
  const [fileId] = content?.attachmentFileIds ?? [];
  if (!content || !fileId) throw new Error(`${providerMessageId} came without content`);
  const [stored] = await selectMany(mail.stack.db, fileRefsTable, { id: fileId });
  const storageKey = String(stored?.["storageKey"]);
  const state = async () => {
    const rows = await mail.rowsOf(accountId).messages();
    const [file] = await selectMany(mail.stack.db, fileRefsTable, { id: fileId });
    return {
      row: rows.some((row) => row["id"] === messageId),
      original: await mail.files.exists(content.bodyRef),
      attachment: attachmentState(file?.["isDeleted"], await mail.files.exists(storageKey)),
      logged: await mail.loggedMail(accountId, providerMessageId),
    };
  };
  expect(await state()).toEqual(PRESENT);
  return { messageId, state };
}

async function mailboxWithMail() {
  const admin = mailAdmin();
  const accountId = await mail.connect(admin);
  return { admin, accountId, ...(await importMail(admin, accountId, "forgotten")) };
}

describe("forget-message", () => {
  test("erases the mail but not its neighbour, and a new import does not revive it", async () => {
    const { admin, accountId, messageId, state } = await mailboxWithMail();
    const neighbour = await importMail(admin, accountId, "kept");

    await mail.stack.http.writeOk(forgetMessage, { messageId }, admin);
    expect(await state()).toEqual(GONE);
    expect(await neighbour.state()).toEqual(PRESENT);

    await mail.importMails(accountId, { providerMessageId: "forgotten", text });
    expect(await state()).toEqual(GONE);
  });

  test("refuses an admin of another tenant and a member without admin rights", async () => {
    const { admin, messageId, state } = await mailboxWithMail();
    expect(await mail.outcome(mailAdmin(), forgetMessage, { messageId })).toBe(
      "404 inbound_message_not_found",
    );
    const member = colleagueOf(admin, ["User"]);
    expect(await mail.outcome(member, forgetMessage, { messageId })).toBe("403 not_mailbox_owner");
    expect(await state()).toEqual(PRESENT);
  });

  test("lets the owner of a personal mailbox do it, an admin does not find the mail", async () => {
    const { owner, accountId } = await mail.connectPersonal();
    const { messageId, state } = await importMail(owner, accountId, "personal");
    const tenantAdmin = colleagueOf(owner);
    expect(await mail.outcome(tenantAdmin, forgetMessage, { messageId })).toBe(
      "404 inbound_message_not_found",
    );
    expect(await state()).toEqual(PRESENT);
    expect(await mail.outcome(owner, forgetMessage, { messageId })).toBe("200");
    expect(await state()).toEqual(GONE);
  });

  test("keeps a mail whose attachment cannot be deleted, a second try removes it", async () => {
    const { admin, messageId, state } = await mailboxWithMail();
    const attachmentKeys: string[] = [];
    mail.setUndeletable((key) => {
      if (key.endsWith(".eml")) return false;
      attachmentKeys.push(key);
      return true;
    });
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(await mail.outcome(admin, forgetMessage, { messageId })).toBe("500 internal_error");
      const logged = JSON.stringify(warn.mock.calls);
      expect(warn.mock.calls).toContainEqual([
        "[inbound-mail-foundation] message purge failed",
        { messageId, error: "Error" },
      ]);
      expect(attachmentKeys).not.toEqual([]);
      for (const key of attachmentKeys) expect(logged).not.toContain(key);
    } finally {
      warn.mockRestore();
    }
    expect(await state()).toMatchObject({ row: true, attachment: "stored" });

    mail.setUndeletable(() => false);
    await mail.stack.http.writeOk(forgetMessage, { messageId }, admin);
    expect(await state()).toEqual(GONE);
  });

  describe("without file storage", () => {
    const bare = mailStackForSuite({ withoutFiles: true });

    // The row holds the only reference to the original, so dropping it would orphan the file.
    test("keeps a mail whose original it cannot delete", async () => {
      const admin = mailAdmin();
      const accountId = await bare.connect(admin);
      await bare.ingest(accountId, { providerMessageId: "stored" }, "stored/original.eml");
      const messageId = inboundMessageAggregateId(accountId, "stored");
      expect(await bare.outcome(admin, forgetMessage, { messageId })).toBe("500 internal_error");
      expect(await bare.rowsOf(accountId).messages()).toHaveLength(1);
    });
  });
});

describe("retention", () => {
  type Sweep = Parameters<typeof runInboundMailRetention>[0];
  const EXPIRED = "2024-01-01T10:00:00Z";

  /** A sweep on 2026-07-13 that keeps the seen anchors, so it measures mails only. */
  const sweep = ({ tenantId }: SessionUser, overrides: Partial<Sweep> = {}) =>
    runInboundMailRetention({
      db: mail.stack.db,
      tenantId,
      now: Temporal.Instant.from("2026-07-13T00:00:00Z"),
      seenRetentionDays: 100_000,
      deleteBodyObject: (bodyRef) => mail.files.delete(bodyRef),
      deleteAttachments: async (entityId) => {
        await deleteFileRefsBoundToRecord({
          db: createTenantDb({ db: mail.stack.db, tenantId }),
          user: createSystemUser(tenantId),
          entityType: INBOUND_MESSAGE_AGGREGATE_TYPE,
          entityId,
        });
      },
      ...overrides,
    });

  test.each([
    { eraseRecordKeys: true, logged: ERASED },
    { eraseRecordKeys: false, logged: READABLE },
  ])(
    "purges only the expired mail for good, its record key too: $eraseRecordKeys",
    async ({ eraseRecordKeys, logged }) => {
      const admin = mailAdmin();
      const accountId = await mail.connect(admin);
      const expired = await importMail(admin, accountId, "expired", EXPIRED);
      const young = await importMail(admin, accountId, "young");

      const report = await sweep(admin, { eraseRecordKeys });
      expect(report).toMatchObject({ messagesPurged: 1, bodyObjectsDeleted: 1, seenPurged: 0 });
      const { db, registry } = mail.stack;
      expect(await loadAggregate(db, expired.messageId, admin.tenantId)).toEqual([]);
      expect(await loadAggregate(db, young.messageId, admin.tenantId)).not.toEqual([]);

      // The stream is archived, so a rebuild must not bring the row back.
      const projection = "inbound-mail-foundation:projection:inbound-message";
      await rebuildProjection(projection, { db, registry });
      expect(await expired.state()).toEqual({ ...GONE, attachment: EXPIRED_ATTACHMENT, logged });
      expect(await young.state()).toEqual(PRESENT);
    },
  );

  test("a mail whose original cannot be deleted stays until the next sweep", async () => {
    const admin = mailAdmin();
    const accountId = await mail.connect(admin);
    const { state } = await importMail(admin, accountId, "expired", EXPIRED);
    const deleteBodyObject = () => Promise.reject(new Error("storage unavailable"));
    expect(await sweep(admin, { deleteBodyObject })).toMatchObject({
      messagesPurged: 0,
      bodyObjectErrors: 1,
    });
    expect(await state()).toMatchObject({ row: true, original: true });

    expect(await sweep(admin)).toMatchObject({ messagesPurged: 1, bodyObjectsDeleted: 1 });
    expect(await state()).toMatchObject({ row: false, original: false });
  });

  test("a seen anchor stays for its whole window, so a mail is not imported twice", async () => {
    const admin = mailAdmin();
    const accountId = await mail.connect(admin);
    await mail.ingest(accountId, { providerMessageId: "seen" });
    const anchors = () => selectMany(mail.stack.db, seenMessageTable, { accountId });
    const [anchor] = await anchors();
    const seenAt = Temporal.Instant.from(String(anchor?.["seenAt"]));
    const purgedAfter = async (days: number) => {
      const now = seenAt.add({ hours: days * 24 });
      const windows = { seenRetentionDays: 90, messageRetentionDays: 100_000 };
      const { seenPurged } = await sweep(admin, { now, ...windows });
      return { seenPurged, left: (await anchors()).length };
    };
    expect(await purgedAfter(1)).toEqual({ seenPurged: 0, left: 1 });
    expect(await purgedAfter(91)).toEqual({ seenPurged: 1, left: 0 });
  });

  test("destroying the tenant erases the key of a mail that was purged before", async () => {
    const { admin, accountId } = await tenantWithMail();
    const now = Temporal.Instant.from("2028-01-01T00:00:00Z");
    expect(await sweep(admin, { now })).toMatchObject({ messagesPurged: 1 });
    expect(await mail.rowsOf(accountId).messages()).toEqual([]);
    expect(await mail.loggedMail(accountId, "tenant-mail")).toEqual(READABLE);

    await destroy(admin);
    expect(await mail.loggedMail(accountId, "tenant-mail")).toEqual(ERASED);
  });
});

/** A real tenant with a mailbox, one imported mail and one sent mail. */
async function tenantWithMail() {
  const admin = mailAdmin();
  const { id: userId, tenantId } = admin;
  const tenant = { id: tenantId, key: `t-${tenantId}`, name: "Tenant" };
  await mail.stack.http.writeOk(TenantHandlers.create, tenant, TestUsers.systemAdmin);
  const profile = { profileKey: "eu-dsgvo" };
  await mail.stack.http.writeOk(ComplianceProfileHandlers.setProfile, profile, admin);
  const accountId = await mail.connect(admin);
  const { messageId } = await importMail(admin, accountId, "tenant-mail");
  await insertOne(mail.stack.db, outboundMailSendsTable, {
    id: crypto.randomUUID(),
    tenantId,
    idempotencyKey: "send-1",
    userId,
    accountId,
    status: "sent",
    messageIdHeader: "<send-1@tenant.example>",
    claimedAt: Temporal.Now.instant().toString(),
  });
  const archived = (streamId: string) => isStreamArchived(mail.stack.db, tenantId, streamId);
  const rows = async (table: Parameters<typeof selectMany>[1]) =>
    (await selectMany(mail.stack.db, table, { tenantId })).length;
  const state = async () => ({
    accounts: await rows(mailAccountsProjectionTable),
    messages: (await mail.rowsOf(accountId).messages()).length,
    cursors: (await mail.rowsOf(accountId).cursors()).length,
    seen: await rows(seenMessageTable),
    sent: await rows(outboundMailSendsTable),
    archived: [await archived(accountId), await archived(messageId)],
    logged: await mail.loggedMail(accountId, "tenant-mail"),
  });
  return { admin, accountId, state };
}

// The real sweep: a direct call of the hook would hide which database rights it is given there.
async function destroy({ tenantId }: SessionUser) {
  await seedDestroyingTenant(mail.stack, tenantId);
  const status = await driveDestructionToCompletion(mail.stack, mail.stack.db, tenantId);
  expect(status).toBe("destroyed");
}

test("destroying a tenant removes all its mail data and nothing of another tenant", async () => {
  const destroyed = await tenantWithMail();
  const other = await tenantWithMail();
  const one = { accounts: 1, messages: 1, cursors: 1, seen: 1, sent: 1 };
  const untouched = { ...one, archived: [false, false], logged: READABLE };
  expect(await destroyed.state()).toEqual(untouched);

  await destroy(destroyed.admin);
  const none = { accounts: 0, messages: 0, cursors: 0, seen: 0, sent: 0 };
  expect(await destroyed.state()).toEqual({ ...none, archived: [true, true], logged: ERASED });
  expect(await other.state()).toEqual(untouched);
});
