// Sending from a connected mailbox over the real stack: the connect form checks the SMTP login
// next to the IMAP one, a mail sent through sendMailFromAccount reaches the recipient from the
// mailbox address over the customer's own server and lands in the mailbox's sent folder, and a
// mailbox stored without an outgoing server answers with the typed not-configured failure.
//
// Greenmail offers no STARTTLS, so the cases connect with smtpPort 465 (implicit TLS); its IMAPS
// has to belong to the same instance (see mail-stage.ts). Without it those cases skip visibly; the
// not-configured cases run everywhere.

import { beforeEach, describe, expect, test } from "bun:test";
import { insertOne } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createFileRefFromBytes } from "@cosmicdrift/kumiko-framework/files";
import { userOfNewTenant, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { simpleParser } from "mailparser";
import * as z from "zod";
import {
  MAIL_SEND_ERRORS,
  type OutboundMailSent,
  outboundMailMessageSchema,
  outboundMailSendsTable,
  sendMailFromAccount,
} from "../../inbound-mail-foundation/index.ts";
import { ImapHandlers, SMTP_CONNECT_ERRORS } from "../constants.ts";
import { greenmailAvailable } from "./greenmail-availability.ts";
import { findByMessageId, findSourceByMessageId, withMailbox } from "./greenmail-mailbox.ts";
import {
  ADDRESS,
  MAIL_USER,
  mailStackForSuite,
  PASSWORD,
  resolveMailHostsWith,
  SEND_HOST,
  SEND_IMAPS_PORT,
  SMTPS_PORT,
  unresolvable,
} from "./mail-stage.ts";

const RECIPIENT = "kunde@example.org";
const SEND_HANDLER = "send-from-account-test:write:send";
const SEND_BEFORE_TRANSACTION_HANDLER = "send-from-account-test:write:send-before-transaction";
const STORE_FILE_HANDLER = "send-from-account-test:write:store-file";
const PDF_BYTES = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const SERVER = { host: SEND_HOST, port: SEND_IMAPS_PORT };
const SENDER_LOGIN = { ...SERVER, user: MAIL_USER, password: PASSWORD };
// greenmail creates an unknown recipient on delivery, with the address as user and password.
const RECIPIENT_LOGIN = { ...SERVER, user: RECIPIENT, password: RECIPIENT };

const greenmailUp = await greenmailAvailable("send-from-account", [
  SERVER,
  { host: SEND_HOST, port: SMTPS_PORT },
]);

const sendTestFeature = defineFeature("send-from-account-test", (r) => {
  r.writeHandler({
    name: "send",
    description: "Sends a mail from a connected mailbox, as an app's own handler would.",
    agent: { expose: false },
    schema: z.object({ accountId: z.string(), message: outboundMailMessageSchema }),
    access: { roles: ["TenantAdmin"] },
    handler: async (event, ctx) => sendMailFromAccount(ctx, event.payload),
  });
  r.writeHandler({
    name: "send-before-transaction",
    description:
      "Sends a mail from a connected mailbox in beforeTransaction, as an app's own handler would.",
    agent: { expose: false },
    schema: z.object({
      accountId: z.string(),
      message: outboundMailMessageSchema,
      idempotencyKey: z.string().optional(),
    }),
    access: { roles: ["TenantAdmin"] },
    beforeTransaction: async (event, ctx) => sendMailFromAccount(ctx, event.payload),
    handler: async (event) => ({ isSuccess: true, data: event.prepared }),
  });
  r.writeHandler({
    name: "store-file",
    description: "Stores a file of the caller's tenant, as an app's own upload would.",
    agent: { expose: false },
    schema: z.object({
      fileName: z.string(),
      mimeType: z.string(),
      base64: z.string().optional(),
      filledBytes: z.number().optional(),
    }),
    access: { roles: ["TenantAdmin"] },
    handler: async (event, ctx) =>
      createFileRefFromBytes(ctx, {
        fileName: event.payload.fileName,
        mimeType: event.payload.mimeType,
        data:
          event.payload.base64 !== undefined
            ? Buffer.from(event.payload.base64, "base64")
            : Buffer.alloc(event.payload.filledBytes ?? 0, 7),
      }),
  });
});

const { stack, connectAccount, storeCredential } = mailStackForSuite({
  features: [sendTestFeature],
});

const connectForm = (smtpHost: string) => ({
  displayName: "Office",
  address: ADDRESS,
  ...SENDER_LOGIN,
  smtpPort: SMTPS_PORT,
  smtpHost,
});

type Message = z.input<typeof outboundMailMessageSchema>;
type KeyedSend = {
  readonly accountId: string;
  readonly idempotencyKey: string;
  readonly message: Message;
};
const HELLO: Message = { to: [RECIPIENT], subject: "Hallo", text: "Test" };

const sendKeyed = (admin: SessionUser, payload: KeyedSend) =>
  stack.http.writeOk<OutboundMailSent>(SEND_BEFORE_TRANSACTION_HANDLER, payload, admin);
const keyedSendError = (admin: SessionUser, payload: KeyedSend) =>
  stack.http.writeErr(SEND_BEFORE_TRANSACTION_HANDLER, payload, admin);

/** A send recorded as still running. */
const claimSend = (admin: SessionUser, claim: Omit<KeyedSend, "message">, userId = admin.id) =>
  insertOne(stack.db, outboundMailSendsTable, {
    id: crypto.randomUUID(),
    tenantId: admin.tenantId,
    ...claim,
    userId,
    status: "sending",
    attachmentFileIds: [],
    claimedAt: Temporal.Now.instant().toString(),
  });

async function storeFile(
  admin: SessionUser,
  file: { fileName: string; mimeType: string; base64?: string; filledBytes?: number },
): Promise<string> {
  return (await stack.http.writeOk<{ id: string }>(STORE_FILE_HANDLER, file, admin)).id;
}
const storePdf = (admin: SessionUser, fileName: string) =>
  storeFile(admin, {
    fileName,
    mimeType: "application/pdf",
    base64: PDF_BYTES.toString("base64"),
  });

describe("answers without a login", () => {
  test.each<[string, string]>([
    [
      "a mailbox without a stored credential answers not configured, not a rejected login",
      SEND_HANDLER,
    ],
    [
      "sendMailFromAccount runs from beforeTransaction with its ctx as is",
      SEND_BEFORE_TRANSACTION_HANDLER,
    ],
  ])("%s", async (_name, handler) => {
    const admin = userOfNewTenant();
    const accountId = await connectAccount(admin);

    const error = await stack.http.writeErr(handler, { accountId, message: HELLO }, admin);

    expect(error.i18nKey).toBe(MAIL_SEND_ERRORS.notConfigured.i18nKey);
  });

  test("a mailbox stored without an outgoing server answers not configured", async () => {
    const admin = userOfNewTenant();
    const accountId = await connectAccount(admin);
    await storeCredential(admin, accountId, { ...SENDER_LOGIN, secure: true });

    const error = await stack.http.writeErr(SEND_HANDLER, { accountId, message: HELLO }, admin);

    expect(error.i18nKey).toBe(MAIL_SEND_ERRORS.notConfigured.i18nKey);
  });

  test("a recorded key for a mailbox the caller cannot see answers not found", async () => {
    const admin = userOfNewTenant();
    const claim = { accountId: crypto.randomUUID(), idempotencyKey: "crashed-send" };
    await claimSend(admin, claim);

    expect((await keyedSendError(admin, { ...claim, message: HELLO })).httpStatus).toBe(404);
  });
});

describe.skipIf(!greenmailUp)("connect mailbox with sending", () => {
  test.each<[string, string, (hostname: string) => Promise<unknown>]>([
    ["does not resolve fails with its own text", "smtp.unknown-host.example", unresolvable],
    [
      "has a private address is blocked like an IMAP host",
      "smtp.internal.example",
      async () => [{ address: "10.0.0.7", family: 4 }],
    ],
  ])("an outgoing server that %s", async (_name, smtpHost, resolve) => {
    resolveMailHostsWith(resolve);

    const error = await stack.http.writeErr(
      ImapHandlers.connectMailbox,
      connectForm(smtpHost),
      userOfNewTenant(),
    );

    expect(error.i18nKey).toBe(SMTP_CONNECT_ERRORS.hostUnreachable.i18nKey);
    expect(JSON.stringify(error)).not.toContain(smtpHost);
    expect(JSON.stringify(error)).not.toContain(PASSWORD);
  });
});

describe.skipIf(!greenmailUp)("sendMailFromAccount", () => {
  let admin: SessionUser;
  let accountId: string;
  beforeEach(async () => {
    admin = userOfNewTenant();
    const connected = await stack.http.writeOk<{ accountId: string }>(
      ImapHandlers.connectMailbox,
      connectForm(""),
      admin,
    );
    accountId = connected.accountId;
  });

  const send = (message: Message) =>
    stack.http.writeOk<OutboundMailSent>(SEND_HANDLER, { accountId, message }, admin);

  const ensureSentFolder = () =>
    withMailbox(SENDER_LOGIN, async (client) => {
      const listed = await client.list();
      if (!listed.some((mailbox) => mailbox.path === "Sent")) await client.mailboxCreate("Sent");
    });

  async function parsedMail(login: typeof SENDER_LOGIN, path: string, messageIdHeader: string) {
    const source = await withMailbox(login, (client) =>
      findSourceByMessageId(client, path, messageIdHeader),
    );
    if (!source) throw new Error(`${path} has no mail ${messageIdHeader}`);
    return simpleParser(source);
  }

  const recipientSubjects = () =>
    withMailbox(RECIPIENT_LOGIN, async (client) => {
      const mailbox = await client.mailboxOpen("INBOX");
      if (mailbox.exists === 0) return [];
      const mails = await client.fetchAll("1:*", { envelope: true });
      return mails.map((mail) => mail.envelope?.subject ?? "");
    });
  const receivedCount = async (subject: string) =>
    (await recipientSubjects()).filter((received) => received === subject).length;

  test("a reply goes out from the mailbox address and lands in its sent folder", async () => {
    await ensureSentFolder();

    const { messageIdHeader } = await send({
      to: [RECIPIENT],
      subject: "Re: Heizung defekt",
      text: "Wir kümmern uns darum.",
      inReplyTo: "original-4711@example.org",
      references: ["original-4711@example.org"],
    });

    const received = await withMailbox(RECIPIENT_LOGIN, (client) =>
      findByMessageId(client, "INBOX", messageIdHeader),
    );
    expect(received).toEqual({
      from: { name: "Office", address: ADDRESS },
      inReplyTo: "<original-4711@example.org>",
    });
    // The sent copy is stored after sendMailFromAccount returned.
    await waitFor(async () => {
      const copy = await withMailbox(SENDER_LOGIN, (client) =>
        findByMessageId(client, "Sent", messageIdHeader),
      );
      expect(copy?.from?.address).toBe(ADDRESS);
    });
  });

  test("a stored file is attached to the mail and its sent copy, threading is kept", async () => {
    await ensureSentFolder();
    const fileId = await storePdf(admin, "Rechnung 4711.pdf");

    const sent = await send({
      to: [RECIPIENT],
      subject: "Re: Rechnung",
      text: "Anbei die Rechnung.",
      inReplyTo: "original-4712@example.org",
      references: ["original-4711@example.org", "original-4712@example.org"],
      attachmentFileIds: [fileId],
    });

    expect(sent.attachmentFileIds).toEqual([fileId]);
    const mail = await parsedMail(RECIPIENT_LOGIN, "INBOX", sent.messageIdHeader);
    expect(mail.attachments).toHaveLength(1);
    expect(mail.attachments[0]).toMatchObject({
      filename: "Rechnung 4711.pdf",
      contentType: "application/pdf",
    });
    expect(mail.attachments[0]?.content.equals(PDF_BYTES)).toBe(true);
    expect(mail.inReplyTo).toBe("<original-4712@example.org>");
    expect([mail.references ?? []].flat().map((id) => id.replace(/^<|>$/g, ""))).toEqual([
      "original-4711@example.org",
      "original-4712@example.org",
    ]);
    await waitFor(async () => {
      const copy = await parsedMail(SENDER_LOGIN, "Sent", sent.messageIdHeader);
      expect(copy.attachments.map(({ filename }) => filename)).toStrictEqual(["Rechnung 4711.pdf"]);
    });
  });

  const { attachmentInvalid, attachmentsTooLarge } = MAIL_SEND_ERRORS;
  const storeNineMegabytes = (fileName: string) =>
    storeFile(admin, {
      fileName,
      mimeType: "application/octet-stream",
      filledBytes: 9 * 1024 * 1024,
    });
  test.each<[string, string, () => Promise<string[]>]>([
    [
      "a file of another tenant",
      attachmentInvalid.i18nKey,
      async () => [await storePdf(userOfNewTenant(), "secret.pdf")],
    ],
    ["an unknown file id", attachmentInvalid.i18nKey, async () => [crypto.randomUUID()]],
    [
      "a total above the size limit",
      attachmentsTooLarge.i18nKey,
      async () => [
        await storeNineMegabytes("a.bin"),
        await storeNineMegabytes("b.bin"),
        await storeNineMegabytes("c.bin"),
      ],
    ],
  ])("attachments: %s is refused and nothing is sent", async (_name, i18nKey, storeFiles) => {
    // Delivery creates the recipient's inbox, and the count below proves that it can be read.
    await send(HELLO);
    const attachmentFileIds = await storeFiles();
    const subject = `refused-${crypto.randomUUID()}`;
    const message = { to: [RECIPIENT], subject, text: "x", attachmentFileIds };

    const error = await stack.http.writeErr(SEND_HANDLER, { accountId, message }, admin);

    expect(error.i18nKey).toBe(i18nKey);
    const received = await recipientSubjects();
    expect(received).toContain("Hallo");
    expect(received).not.toContain(subject);
  });

  test("the same idempotency key sends one mail and returns the stored result", async () => {
    const subject = `Keyed ${crypto.randomUUID()}`;
    const message = { to: [RECIPIENT], subject, text: "Einmal." };
    const payload = { accountId, idempotencyKey: "reply-4711", message };

    const first = await sendKeyed(admin, payload);
    const second = await sendKeyed(admin, payload);

    expect(second.messageIdHeader).toBe(first.messageIdHeader);
    expect(await receivedCount(subject)).toBe(1);
  });

  test("a key recorded by another user for the same mailbox does not block the send", async () => {
    const claim = { accountId, idempotencyKey: "shared-key" };
    await claimSend(admin, claim, crypto.randomUUID());
    const subject = `Other user key ${crypto.randomUUID()}`;

    await sendKeyed(admin, { ...claim, message: { to: [RECIPIENT], subject, text: "Geht raus." } });

    expect(await receivedCount(subject)).toBe(1);
  });

  test("the caller's own pending key on that mailbox answers outcomeUnknown", async () => {
    const claim = { accountId, idempotencyKey: "own-pending-key" };
    await claimSend(admin, claim);

    const error = await keyedSendError(admin, { ...claim, message: HELLO });

    expect(error.i18nKey).toBe(MAIL_SEND_ERRORS.outcomeUnknown.i18nKey);
  });
});
