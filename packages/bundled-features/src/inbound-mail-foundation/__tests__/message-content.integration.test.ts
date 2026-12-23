// Full text, original and attachments of an imported mail: stored by default, readable through
// message:content, absent from message:list, encrypted at rest, and removed with the mail by the
// retention sweep. Also the v1 event upcast; the reload of snippet-only mails is in content-refetch.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createTenantDb, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import { type StoredEvent, upcastStoredEvent } from "@cosmicdrift/kumiko-framework/event-store";
import { deleteFileRefsBoundToRecord, fileRefsTable } from "@cosmicdrift/kumiko-framework/files";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { resetPiiSubjectKmsForTests } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { resetInboundInMemory, seedInboundMessage } from "../../inbound-provider-inmemory/index.ts";
import { inboundMessageAggregateId } from "../aggregate-id.ts";
import {
  INBOUND_MESSAGE_AGGREGATE_TYPE,
  INBOUND_MESSAGE_CONTENT_FETCHED_EVENT_QN,
} from "../events.ts";
import {
  INBOUND_MESSAGE_RECEIVED_EVENT_QN,
  InboundMailFoundationQueries,
  type InboundMessageContent,
  inboundMessagesProjectionTable,
} from "../index.ts";
import { runInboundMailRetention } from "../retention-sweep.ts";
import {
  adminFor,
  connectInMemoryAccount,
  createMailSupervisor,
  type MailTestStack,
  rawMsg,
  setupMailStack,
} from "./mail-test-support.ts";

let env: MailTestStack;

beforeAll(async () => {
  env = await setupMailStack({ withFiles: true });
});

afterAll(async () => {
  await env.stack.cleanup();
  resetPiiSubjectKmsForTests();
});

beforeEach(() => {
  resetInboundInMemory();
});

const PDF_BYTES = new TextEncoder().encode("%PDF-1.4 test attachment");
const EML_BYTES = new TextEncoder().encode("From: a@example.com\r\nSubject: original\r\n\r\nbody");

// Connects a fresh mailbox for the tenant and ingests the given mails with one poll.
async function ingest(tenant: number, ...mails: Parameters<typeof rawMsg>[0][]) {
  const admin = adminFor(tenant);
  const accountId = await connectInMemoryAccount(env.stack, admin);
  for (const mail of mails) await seedInboundMessage(accountId, rawMsg(mail));
  await createMailSupervisor(env.stack).pollOnce();
  const contentOf = (providerMessageId: string) =>
    env.stack.http.queryOk<InboundMessageContent | null>(
      InboundMailFoundationQueries.messageContent,
      { messageId: inboundMessageAggregateId(accountId, providerMessageId) },
      admin,
    );
  return { admin, accountId, contentOf };
}

const fileRefs = (id: string | undefined) => selectMany(env.stack.db, fileRefsTable, { id });
const storedMessages = (accountId: string) =>
  selectMany(env.stack.db, inboundMessagesProjectionTable, { accountId });
const binary = (fileName: string, bytes: number) => ({
  fileName,
  mimeType: "application/octet-stream",
  data: new Uint8Array(bytes),
});
const pdf = (fileName: string) => ({ fileName, mimeType: "application/pdf", data: PDF_BYTES });

describe("content stored at ingest", () => {
  test("text, original and attachment are stored and readable", async () => {
    const { contentOf } = await ingest(6101, {
      providerMessageId: "full-1",
      text: "Hello with attachment",
      html: "<p>Hello</p>",
      rawMime: EML_BYTES,
      attachments: [pdf("invoice.pdf")],
    });

    const content = await contentOf("full-1");
    expect(content?.bodyText).toBe("Hello with attachment");
    expect(content?.bodyTextTruncated).toBe(false);
    expect(content?.contentState).toBe("complete");
    expect(content?.attachmentFileIds).toHaveLength(1);
    expect(await fileRefs(content?.attachmentFileIds[0])).toHaveLength(1);
    expect(content?.bodyRef.endsWith(".eml")).toBe(true);
    expect(await env.files?.read(content?.bodyRef ?? "")).toEqual(EML_BYTES);
  });

  test("an HTML-only mail keeps the HTML as its original", async () => {
    const { contentOf } = await ingest(6102, {
      providerMessageId: "html-1",
      html: "<p>only html</p>",
      rawMime: null,
    });

    const content = await contentOf("html-1");
    expect(content?.bodyRef.endsWith(".html")).toBe(true);
    expect(content?.contentState).toBe("complete");
  });

  test("message:list carries no body text or HTML, the column is encrypted at rest", async () => {
    const secretText = "confidential body text";
    const { admin, accountId } = await ingest(6103, {
      providerMessageId: "list-1",
      text: secretText,
      html: "<p>confidential html</p>",
    });

    const list = await env.stack.http.queryOk<{ rows: Array<Record<string, unknown>> }>(
      InboundMailFoundationQueries.listMessages,
      { accountId },
      admin,
    );
    expect(list.rows).toHaveLength(1);
    expect(list.rows[0]).not.toHaveProperty("bodyText");
    expect(list.rows[0]).not.toHaveProperty("bodyHtml");
    const [stored] = await storedMessages(accountId);
    expect(stored?.["bodyText"]).not.toBe(secretText);
    expect(String(stored?.["bodyText"])).not.toContain(secretText);
  });

  test("a body beyond 32,000 characters is cut and flagged", async () => {
    const { contentOf } = await ingest(6104, {
      providerMessageId: "long-1",
      text: "x".repeat(40_000),
    });

    const content = await contentOf("long-1");
    expect(content?.bodyText).toHaveLength(32_000);
    expect(content?.bodyTextTruncated).toBe(true);
  });

  test("an attachment above the 10 MB upload default but within the mail limit is stored", async () => {
    const twelveMegabytes = 12 * 1024 * 1024;
    const { contentOf } = await ingest(6106, {
      providerMessageId: "twelve-1",
      text: "see attachment",
      attachments: [binary("scan.bin", twelveMegabytes)],
    });

    const content = await contentOf("twelve-1");
    expect(content?.skippedAttachments).toEqual([]);
    expect(content?.attachmentFileIds).toHaveLength(1);
    const [ref] = await fileRefs(content?.attachmentFileIds[0]);
    expect(Number(ref?.["size"])).toBe(twelveMegabytes);
  });

  test("an oversized attachment is skipped with its reason, the mail still arrives", async () => {
    const tooLarge = 25 * 1024 * 1024 + 1;
    const { contentOf } = await ingest(6105, {
      providerMessageId: "big-1",
      text: "see attachment",
      attachments: [binary("huge.bin", tooLarge)],
    });

    const content = await contentOf("big-1");
    expect(content?.attachmentFileIds).toEqual([]);
    expect(content?.skippedAttachments).toEqual([
      { mimeType: "application/octet-stream", size: tooLarge, reason: "too_large" },
    ]);
  });
});

describe("retention removes the attachments of a purged mail", () => {
  test("the attachment FileRef is deleted with the mail", async () => {
    const { admin, accountId, contentOf } = await ingest(6110, {
      providerMessageId: "old-1",
      receivedAtIso: "2024-01-01T10:00:00Z",
      text: "old mail",
      attachments: [pdf("keep.pdf")],
    });
    const fileId = (await contentOf("old-1"))?.attachmentFileIds[0];
    expect(fileId).toBeDefined();

    const [boundRef] = await fileRefs(fileId);
    expect(boundRef?.["entityType"]).toBe(INBOUND_MESSAGE_AGGREGATE_TYPE);
    expect(boundRef?.["entityId"]).toBe(inboundMessageAggregateId(accountId, "old-1"));
    expect(boundRef?.["fieldName"]).toBe("attachmentFileIds");

    const tenantDb = createTenantDb({ db: env.stack.db, tenantId: admin.tenantId });
    const report = await runInboundMailRetention({
      db: env.stack.db,
      tenantId: admin.tenantId,
      now: getTemporal().Instant.from("2026-07-13T00:00:00Z"),
      seenRetentionDays: 100000,
      deleteAttachments: async (messageId) => {
        await deleteFileRefsBoundToRecord({
          db: tenantDb,
          user: createSystemUser(admin.tenantId),
          entityType: INBOUND_MESSAGE_AGGREGATE_TYPE,
          entityId: messageId,
        });
      },
    });

    expect(report.messagesPurged).toBe(1);
    expect(await storedMessages(accountId)).toEqual([]);
    const [afterSweep] = await fileRefs(fileId);
    expect(afterSweep?.["isDeleted"]).toBe(true);
  });
});

describe("sanitized HTML body", () => {
  test("only the sanitized HTML is stored and returned by message:content", async () => {
    const { contentOf } = await ingest(6140, {
      providerMessageId: "html-1",
      text: "Hello",
      html: '<p onclick="steal()">Hello</p><script>alert(1)</script><img src="cid:logo">',
    });

    expect((await contentOf("html-1"))?.bodyHtml).toBe("<p>Hello</p>");
  });

  test("multi-byte HTML near the byte cap is stored, beyond it the mail arrives without HTML", async () => {
    // "€" takes three UTF-8 bytes: the first mail stays just under 500,000 bytes. The second has only
    // 400,000 characters but 1.2 MB, whose ciphertext would exceed the event's bodyHtml maximum.
    const nearCap = `<p>${"€".repeat(166_000)}</p>`;
    const { contentOf } = await ingest(
      6142,
      { providerMessageId: "euro-near", text: "near", html: nearCap },
      { providerMessageId: "euro-over", text: "over", html: `<p>${"€".repeat(400_000)}</p>` },
    );

    expect((await contentOf("euro-near"))?.bodyHtml).toBe(nearCap);
    const over = await contentOf("euro-over");
    expect(over?.bodyText).toBe("over");
    expect(over?.bodyHtml).toBeNull();
  });

  test("a mail without HTML reads bodyHtml null", async () => {
    const { contentOf } = await ingest(6141, { providerMessageId: "plain-1", text: "Only text" });

    expect((await contentOf("plain-1"))?.bodyHtml).toBeNull();
  });
});

describe("event versions", () => {
  const AGGREGATE_A1 = "00000000-0000-4000-8000-0000000000a1";
  const AGGREGATE_A2 = "00000000-0000-4000-8000-0000000000a2";
  const emptyContent = {
    bodyRef: "",
    bodyText: "",
    bodyTextTruncated: false,
    attachmentFileIds: [],
    skippedAttachments: [],
    contentState: "unavailable",
  };

  async function upcastOld(
    tenant: number,
    stored: Pick<
      StoredEvent,
      "id" | "aggregateId" | "version" | "type" | "eventVersion" | "payload"
    >,
  ) {
    const event: StoredEvent = {
      ...stored,
      aggregateType: "inbound-message",
      tenantId: adminFor(tenant).tenantId,
      metadata: { userId: "1" },
      createdAt: Temporal.Now.instant(),
      createdBy: "1",
    };
    const upcasters = env.stack.registry.getEventUpcasters();
    return upcastStoredEvent(event, upcasters, { db: env.stack.db, tenantId: event.tenantId });
  }

  test("a v1 received event reads with the content defaults", async () => {
    const upcast = await upcastOld(6130, {
      id: "1",
      aggregateId: AGGREGATE_A1,
      version: 1,
      type: INBOUND_MESSAGE_RECEIVED_EVENT_QN,
      eventVersion: 1,
      payload: {
        accountId: AGGREGATE_A2,
        ownerUserId: null,
        messageIdHeader: "old@example.com",
        threadKey: "inmemory:old",
        from: "f",
        to: "[]",
        cc: "[]",
        subject: "s",
        snippet: "n",
        receivedAtIso: "2026-01-01T00:00:00Z",
        bodyRef: "",
        scope: "inbox",
      },
    });

    expect(upcast.eventVersion).toBe(4);
    expect(upcast.payload).toMatchObject({
      bodyHtml: null,
      bodyText: "",
      bodyTextTruncated: false,
      attachmentFileIds: [],
      skippedAttachments: [],
      contentState: "snippet",
      contentUnavailableReason: null,
    });
  });

  type FetchedCase = [string, number, string, string, number, object, string | null];

  test.each<FetchedCase>([
    ["v1 (no unavailable reason)", 6131, "2", AGGREGATE_A1, 1, {}, null],
    [
      "v2 (null accountId and ownerUserId)",
      6132,
      "3",
      AGGREGATE_A2,
      2,
      { contentUnavailableReason: "gone_from_server" },
      "gone_from_server",
    ],
  ])(
    "a %s content-fetched event upcasts",
    async (_name, tenant, id, aggregateId, eventVersion, extra, reason) => {
      const upcast = await upcastOld(tenant, {
        id,
        aggregateId,
        version: 2,
        type: INBOUND_MESSAGE_CONTENT_FETCHED_EVENT_QN,
        eventVersion,
        payload: { ...emptyContent, ...extra },
      });

      expect(upcast.eventVersion).toBe(4);
      expect(upcast.payload).toMatchObject({
        contentUnavailableReason: reason,
        accountId: null,
        ownerUserId: null,
      });
    },
  );
});
