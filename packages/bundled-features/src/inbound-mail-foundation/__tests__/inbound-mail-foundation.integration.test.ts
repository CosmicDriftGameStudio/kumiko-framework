// Mailbox accounts and the mails in their list: connecting, disconnecting and whose mail server the
// sender check trusts; importing a mail once, encrypted in row and event; and who reads it.

import { describe, expect, test } from "bun:test";
import { isPiiCiphertext, PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-framework/crypto";
import { createTenantDb, insertOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { colleagueOf, storedEvents } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { inboundMessageAggregateId } from "../aggregate-id.ts";
import { seenMessageTable } from "../entities.ts";
import { loadInboundMessageEnvelope } from "../handlers/message-envelope.ts";
import { InboundMailFoundationHandlers } from "../index.ts";
import { accountPayload, type ListedMessages, mailAdmin, mailStackForSuite } from "./mail-stage.ts";

const { connectAccount, updateAccount, setTrustedAuthservId, ingestMessage } =
  InboundMailFoundationHandlers;

const mail = mailStackForSuite();

async function connected() {
  const admin = mailAdmin();
  return { admin, accountId: await mail.connect(admin) };
}

const seenAnchors = (accountId: string) =>
  selectMany(mail.stack.db, seenMessageTable, { accountId });

const envelopeAs = (user: SessionUser, messageId: string) =>
  loadInboundMessageEnvelope(
    { db: createTenantDb({ db: mail.stack.db, tenantId: user.tenantId }), user },
    messageId,
  );

describe("mailbox account", () => {
  test("the address is encrypted in event and row, the list shows it in plain text", async () => {
    const { admin, accountId } = await connected();

    const events = await storedEvents(mail.stack.db, { aggregateId: accountId });
    expect(events.map(({ payload }) => isPiiCiphertext(payload["address"]))).toEqual([true]);
    const { address, status } = await mail.accountRow(accountId);
    expect({ encrypted: isPiiCiphertext(address), status }).toEqual({
      encrypted: true,
      status: "active",
    });
    const listed = (await mail.listedAccounts(admin)).get(accountId);
    expect(listed?.address).toBe("inbox@tenant.example");
  });

  test("only the system sets the status, and nothing revives a disconnected account", async () => {
    const { admin, accountId } = await connected();
    const degraded = { accountId, status: "degraded" };
    expect(await mail.outcome(admin, updateAccount, degraded)).toBe(
      "422 field_requires_system_identity",
    );
    const { connectedAt } = await mail.accountRow(accountId);
    await mail.updateAsSystem(admin, { ...degraded, watchState: "backoff:5000ms", reason: "test" });
    expect(await mail.accountRow(accountId)).toMatchObject({ status: "degraded", connectedAt });

    expect(await mail.disconnect(admin, accountId)).toMatchObject({ alreadyDisconnected: false });
    expect(await mail.accountRow(accountId)).toMatchObject({ status: "disconnected", connectedAt });
    expect(await mail.disconnect(admin, accountId)).toMatchObject({ alreadyDisconnected: true });

    // A supervisor that still works on the old state must not bring the account back.
    const late = mail.updateAsSystem(admin, { accountId, status: "active", reason: "test" });
    await expect(late).rejects.toThrow(/account_disconnected/);
    expect((await mail.accountRow(accountId))["status"]).toBe("disconnected");
  });
});

// The trusted authserv-id decides whose Authentication-Results header the sender check believes.
describe("trusted authserv-id", () => {
  const forged = { trustedAuthservId: "mx.attacker.example" };
  const own = { trustedAuthservId: "mx.tenant.example" };
  const trustedIdOf = async (accountId: string) =>
    (await mail.accountRow(accountId))["trustedAuthservId"];

  test("connect-account and update-account refuse the field", async () => {
    const { admin, accountId } = await connected();
    const connectForged = { ...accountPayload(), ...forged };
    expect(await mail.outcome(admin, connectAccount, connectForged)).toBe("400 validation_error");
    const updateForged = { accountId, ...forged };
    expect(await mail.outcome(admin, updateAccount, updateForged)).toBe("400 validation_error");
    expect(await trustedIdOf(accountId)).toBeNull();
  });

  test("its own handler sets, normalizes, keeps and clears the value", async () => {
    const { admin, accountId } = await connected();
    const set = async (trustedAuthservId: string | null) => {
      const payload = { accountId, trustedAuthservId };
      const { changed } = await mail.stack.http.writeOk<{ changed: boolean }>(
        setTrustedAuthservId,
        payload,
        admin,
      );
      return { changed, stored: await trustedIdOf(accountId) };
    };
    const stored = "mx.tenant.example";
    expect(await set(" MX.Tenant.Example ")).toEqual({ changed: true, stored });
    expect(await set(stored)).toEqual({ changed: false, stored });
    expect(await set(null)).toEqual({ changed: true, stored: null });
  });

  test("a disconnected mailbox is refused", async () => {
    const { admin, accountId } = await connected();
    await mail.disconnect(admin, accountId);
    expect(await mail.outcome(admin, setTrustedAuthservId, { accountId, ...own })).toBe(
      "422 account_disconnected",
    );
  });

  test("admins of the tenant change it on a personal mailbox too, its owner may not", async () => {
    const admin = mailAdmin();
    const owner = colleagueOf(admin, ["User"]);
    const personal = { scope: "user", ownerUserIdOverride: owner.id } as const;
    const accountId = await mail.connect(admin, personal);

    expect(await mail.outcome(owner, setTrustedAuthservId, { accountId, ...forged })).toBe(
      "403 access_denied",
    );
    expect(await trustedIdOf(accountId)).toBeNull();
    const tenantAdmin = colleagueOf(admin);
    expect(await mail.outcome(tenantAdmin, setTrustedAuthservId, { accountId, ...own })).toBe(
      "200",
    );
    expect(await trustedIdOf(accountId)).toBe("mx.tenant.example");
  });

  test("an admin of another tenant cannot change it", async () => {
    const { accountId } = await connected();
    expect(await mail.outcome(mailAdmin(), setTrustedAuthservId, { accountId, ...forged })).toBe(
      "404 mail_account_not_found",
    );
    expect(await trustedIdOf(accountId)).toBeNull();
  });
});

describe("importing a mail", () => {
  test("the same mail twice is one encrypted row, a reply joins its thread", async () => {
    const { admin, accountId } = await connected();
    const root = { providerMessageId: "root" };
    expect(await mail.ingest(accountId, root)).toMatchObject({
      duplicate: false,
      inboundMessageAggregateId: inboundMessageAggregateId(accountId, "root"),
    });
    expect(await mail.ingest(accountId, root)).toMatchObject({ duplicate: true });
    const rows = await mail.rowsOf(accountId).messages();
    const encrypted = (value: unknown) => isPiiCiphertext(value);
    expect(rows.map((row) => [encrypted(row["from"]), encrypted(row["subject"])])).toEqual([
      [true, true],
    ]);

    const reply = { providerMessageId: "reply", references: ["root@example.com"] };
    expect(await mail.ingest(accountId, reply)).toMatchObject({
      duplicate: false,
      threadKey: "mid:root@example.com",
    });
    const listed = (await mail.listMessages(admin, { accountId })).rows;
    expect(listed).toHaveLength(2);
    expect(listed.find((row) => row["messageIdHeader"] === "root@example.com")).toMatchObject({
      from: "sender@example.com",
      subject: "Subject root",
    });
  });

  test("two simultaneous imports both succeed and store one message and one anchor", async () => {
    const { admin, accountId } = await connected();
    const payload = await mail.ingestPayload(accountId, { providerMessageId: "race" });
    const write = () =>
      mail.stack.http.writeOk<{ duplicate: boolean }>(ingestMessage, payload, admin);

    const results = await Promise.all([write(), write()]);
    expect(results.map(({ duplicate }) => duplicate).sort()).toEqual([false, true]);
    expect(await mail.rowsOf(accountId).messages()).toHaveLength(1);
    const anchors = await seenAnchors(accountId);
    expect(anchors.map((row) => row["providerMessageId"])).toEqual(["race"]);
  });

  test("the database refuses a second anchor for the same account and message", async () => {
    const { admin, accountId } = await connected();
    const seenAt = Temporal.Now.instant().toString();
    const { tenantId } = admin;
    const anchor = { tenantId, accountId, providerMessageId: "anchor-twice", seenAt };
    await insertOne(mail.stack.db, seenMessageTable, anchor);
    await expect(insertOne(mail.stack.db, seenMessageTable, anchor)).rejects.toThrow(
      /duplicate key/,
    );
  });

  test("a rebuild from the event log gives the same rows", async () => {
    const { accountId } = await connected();
    await mail.ingest(accountId, { providerMessageId: "r1" });
    await mail.ingest(accountId, { providerMessageId: "r2", references: ["r1@example.com"] });
    const rows = async () =>
      (await mail.rowsOf(accountId).messages())
        .map(({ id, threadKey, from, subject }) => [id, threadKey, from, subject].join("|"))
        .sort();
    const before = await rows();
    expect(before).toHaveLength(2);

    const { db, registry } = mail.stack;
    const projection = "inbound-mail-foundation:projection:inbound-message";
    const { eventsProcessed } = await rebuildProjection(projection, { db, registry });
    expect(eventsProcessed).toBeGreaterThanOrEqual(2);
    expect(await rows()).toEqual(before);
  });

  test("an erased record key makes only that mail unreadable, its event too", async () => {
    const { admin, accountId } = await connected();
    const messageId = inboundMessageAggregateId(accountId, "shred");
    await mail.ingest(accountId, { providerMessageId: "shred", from: "secret@example.com" });
    await mail.ingest(accountId, { providerMessageId: "keep", from: "kept@example.com" });
    const [received] = await storedEvents(mail.stack.db, { aggregateId: messageId });
    expect(isPiiCiphertext(received?.payload["from"])).toBe(true);
    expect((await mail.loggedMail(accountId, "shred"))["from"]).toBe("secret@example.com");
    expect((await envelopeAs(admin, messageId))?.from).toBe("secret@example.com");

    await mail.eraseRecordKey(accountId, "shred");
    expect((await mail.loggedMail(accountId, "shred"))["from"]).toBe(PII_ERASED_SENTINEL);
    expect(await envelopeAs(admin, messageId)).toBeNull();
    expect((await mail.loggedMail(accountId, "keep"))["from"]).toBe("kept@example.com");
  });
});

describe("reading mails", () => {
  test("a shared mail has a full envelope, an unknown id none", async () => {
    const { admin, accountId } = await connected();
    await mail.ingest(accountId, { providerMessageId: "env" });
    expect(await envelopeAs(admin, inboundMessageAggregateId(accountId, "env"))).toMatchObject({
      from: "sender@example.com",
      to: ["inbox@tenant.example"],
      subject: "Subject env",
      snippet: "snippet",
      ownerUserId: null,
    });
    expect(await envelopeAs(admin, crypto.randomUUID())).toBeNull();
  });

  test("only the owner reads a personal mailbox, an admin sees just the account", async () => {
    const { owner, accountId } = await mail.connectPersonal();
    await mail.ingest(accountId, { providerMessageId: "private" });
    const messageId = inboundMessageAggregateId(accountId, "private");
    const readBy = async (user: SessionUser) => ({
      listed: (await mail.listMessages(user, { accountId })).rows.map((row) => row["id"]),
      owner: (await envelopeAs(user, messageId))?.ownerUserId ?? null,
    });
    const tenantAdmin = colleagueOf(owner);
    const nothing = { listed: [], owner: null };
    expect(await readBy(owner)).toEqual({ listed: [messageId], owner: owner.id });
    expect(await readBy(colleagueOf(owner, ["User"]))).toEqual(nothing);
    expect(await readBy(tenantAdmin)).toEqual(nothing);
    // Server-side consumers read as the system user.
    const asSystem = await envelopeAs(createSystemUser(owner.tenantId), messageId);
    expect(asSystem?.from).toBe("sender@example.com");

    expect([...(await mail.listedAccounts(tenantAdmin)).values()]).toEqual([
      expect.objectContaining({
        id: accountId,
        address: "mine@tenant.example",
        quarantinedCount: 0,
        hasOpenQuarantine: false,
      }),
    ]);
  });

  test("pages newest first without others' personal mail, the last cursor is null", async () => {
    const { connector: admin, accountId: personalId } = await mail.connectPersonal();
    const sharedId = await mail.connect(admin);
    // Two at the same time: the cursor has to tell them apart.
    for (const [index, time] of ["10:00", "11:00", "11:00", "12:00"].entries()) {
      const receivedAtIso = `2026-08-01T${time}:00Z`;
      await mail.ingest(sharedId, { providerMessageId: `shared-${index}`, receivedAtIso });
    }
    for (const time of ["10:30", "11:30", "12:30"]) {
      const receivedAtIso = `2026-08-01T${time}:00Z`;
      await mail.ingest(personalId, { providerMessageId: `personal-${time}`, receivedAtIso });
    }
    const reader = colleagueOf(admin, ["User"]);

    const all = await mail.listMessages(reader, { limit: 200 });
    expect(all.rows.map((row) => row["accountId"])).toEqual(Array(4).fill(sharedId));
    const times = all.rows.map((row) => String(row["receivedAt"]));
    expect(times).toEqual(times.toSorted().reverse());
    expect(all.nextCursor).toBeNull();

    const pages: ListedMessages[] = [];
    let cursor: string | null = null;
    do {
      const page = await mail.listMessages(reader, { limit: 2, ...(cursor && { cursor }) });
      pages.push(page);
      cursor = page.nextCursor;
    } while (cursor !== null && pages.length < 5);
    expect(cursor).toBeNull();
    expect(Math.max(...pages.map(({ rows }) => rows.length))).toBe(2);
    const ids = pages.flatMap(({ rows }) => rows.map((row) => row["id"]));
    expect(ids).toEqual(all.rows.map((row) => row["id"]));
    expect(new Set(ids).size).toBe(4);
  });
});
