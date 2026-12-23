// Full text, original and attachments of a mail: stored encrypted at import, readable through
// message:content but absent from the list, reloaded once for mails that came in as a snippet, and
// announced to jobs that subscribe to the content-fetched event.

import { describe, expect, test } from "bun:test";
import { isPiiCiphertext } from "@cosmicdrift/kumiko-framework/crypto";
import { insertMany, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, type JobContext } from "@cosmicdrift/kumiko-framework/engine";
import {
  loadAggregate,
  type StoredEvent,
  upcastStoredEvent,
} from "@cosmicdrift/kumiko-framework/event-store";
import { fileRefsTable } from "@cosmicdrift/kumiko-framework/files";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { probeWriteHandler } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { contentFetchesOf, setInboundFullContent } from "../../inbound-provider-inmemory/index.ts";
import { inboundMessageAggregateId } from "../aggregate-id.ts";
import { CONTENT_REFETCH_SCAN_ROWS_PER_TICK } from "../content-refetch.ts";
import { seenMessageTable } from "../entities.ts";
import { INBOUND_MESSAGE_CONTENT_FETCHED_EVENT_QN } from "../events.ts";
import { FILE_STORAGE_WRITE_FAILED_CODE } from "../file-storage-failure.ts";
import {
  INBOUND_MESSAGE_RECEIVED_EVENT_QN,
  InboundMailFoundationHandlers,
  type RawInboundMessage,
} from "../index.ts";
import { normalizeRawInboundMessage } from "../normalize-inbound-message.ts";
import { mailAdmin, mailStackForSuite, mimeOf, pdf, rawMsg } from "./mail-stage.ts";

const { ingestMessage, attachMessageContent } = InboundMailFoundationHandlers;

type SeenByJob = {
  readonly payload: Record<string, unknown>;
  readonly providerMessageId: unknown;
  readonly eventId: string | undefined;
};
const seenByJob: SeenByJob[] = [];

const appFeature = defineFeature("mail-app", (r) => {
  r.requires({ features: ["inbound-mail-foundation"] });
  r.job({
    name: "on-content-fetched",
    trigger: { on: INBOUND_MESSAGE_CONTENT_FETCHED_EVENT_QN },
    runIn: "worker",
    handler: async (payload, { triggerEvent }: JobContext) => {
      const providerMessageId = triggerEvent?.headers?.["providerMessageId"];
      seenByJob.push({ payload, providerMessageId, eventId: triggerEvent?.id });
    },
  });
  // The way an app's own ingest handler does it: inside its transaction.
  r.writeHandler(
    probeWriteHandler(
      "wrap-ingest",
      z.looseObject({}),
      (ctx, payload) => ctx.dispatch.write(ingestMessage, payload),
      ["SystemAdmin"],
    ),
  );
});

const mail = mailStackForSuite({ features: [appFeature], jobs: { consumerLane: "worker" } });

const ORIGINAL = mimeOf("the original");
const FULL = { text: "the complete text", rawMime: ORIGINAL, attachments: [pdf()] };

async function connected() {
  const admin = mailAdmin();
  const accountId = await mail.connect(admin);
  return { admin, accountId, content: (id: string) => mail.contentOf(admin, accountId, id) };
}

/** A mailbox into which one poll brought the mail "m". */
async function imported(received: Partial<RawInboundMessage>) {
  const mailbox = await connected();
  await mail.importMails(mailbox.accountId, { providerMessageId: "m", ...received });
  return { ...mailbox, content: await mailbox.content("m") };
}

const fileRefs = (id: string | undefined) => selectMany(mail.stack.db, fileRefsTable, { id });
const binary = (bytes: number) => ({
  fileName: "scan.bin",
  mimeType: "application/octet-stream",
  data: new Uint8Array(bytes),
});

describe("content stored at import", () => {
  test("text, original and attachment are stored and readable", async () => {
    const { accountId, content } = await imported({ ...FULL, html: "<p>Hello</p>" });
    expect(content).toMatchObject({
      bodyText: "the complete text",
      bodyTextTruncated: false,
      contentState: "complete",
    });
    expect(content?.bodyRef).toMatch(/\.eml$/);
    expect(await mail.files.read(content?.bodyRef ?? "")).toEqual(ORIGINAL);
    expect(content?.attachmentFileIds).toHaveLength(1);
    const [ref] = await fileRefs(content?.attachmentFileIds[0]);
    expect(ref).toMatchObject({
      entityType: "inbound-message",
      entityId: inboundMessageAggregateId(accountId, "m"),
      fieldName: "attachmentFileIds",
    });
  });

  test("an HTML-only mail keeps the HTML as its original", async () => {
    const { content } = await imported({ html: "<p>only html</p>" });
    expect(content?.bodyRef).toMatch(/\.html$/);
    expect(content?.contentState).toBe("complete");
  });

  test("the list carries neither text nor HTML, the stored text is encrypted", async () => {
    const text = "confidential body text";
    const { admin, accountId } = await imported({ text, html: "<p>confidential html</p>" });
    const { rows } = await mail.listMessages(admin, { accountId });
    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toHaveProperty("bodyText");
    expect(rows[0]).not.toHaveProperty("bodyHtml");
    const [stored] = await mail.rowsOf(accountId).messages();
    expect(isPiiCiphertext(stored?.["bodyText"])).toBe(true);
    expect(String(stored?.["bodyText"])).not.toContain(text);
  });

  test("only sanitized HTML is stored, a mail without HTML has none", async () => {
    const html = '<p onclick="steal()">Hello</p><script>alert(1)</script><img src="cid:logo">';
    expect((await imported({ text: "Hello", html })).content?.bodyHtml).toBe("<p>Hello</p>");
    expect((await imported({ text: "Only text" })).content?.bodyHtml).toBeNull();
  });

  test("an original written inside the transaction of an app's handler is stored too", async () => {
    const { admin, accountId, content } = await connected();
    const payload = await mail.ingestPayload(accountId, { providerMessageId: "n", ...FULL });
    const { tenantId } = admin;
    const handlerQn = "mail-app:write:wrap-ingest";
    expect(await mail.dispatchWrite({ handlerQn, payload, tenantId })).toMatchObject({
      isSuccess: true,
      data: { isSuccess: true },
    });
    const stored = await content("n");
    expect(stored?.contentState).toBe("complete");
    expect(stored?.attachmentFileIds).toHaveLength(1);
    expect(await mail.files.read(stored?.bodyRef ?? "")).toEqual(ORIGINAL);
  });

  test("a storage outage answers with its own code and writes nothing", async () => {
    const { admin, accountId } = await connected();
    const payload = await mail.ingestPayload(accountId, { providerMessageId: "t", ...FULL });
    mail.setFileStorageDown(true);
    const { tenantId } = admin;
    const result = await mail.dispatchWrite({ handlerQn: ingestMessage, payload, tenantId });
    expect(result.isSuccess).toBe(false);
    expect(JSON.stringify(result)).toContain(FILE_STORAGE_WRITE_FAILED_CODE);
    expect(await mail.rowsOf(accountId).messages()).toEqual([]);
    expect(await selectMany(mail.stack.db, seenMessageTable, { accountId })).toEqual([]);
  });
});

describe("size limits", () => {
  test("a text beyond 32,000 characters is cut and flagged", async () => {
    const { content } = await imported({ text: "x".repeat(40_000) });
    expect(content?.bodyText).toHaveLength(32_000);
    expect(content?.bodyTextTruncated).toBe(true);
  });

  // "€" takes three UTF-8 bytes: 166,000 stay just under 500,000 bytes. 400,000 characters are
  // 1.2 MB, whose ciphertext would exceed the event's bodyHtml maximum.
  test("multi-byte HTML near the byte cap is kept, beyond it the mail comes without", async () => {
    const html = `<p>${"€".repeat(166_000)}</p>`;
    expect((await imported({ text: "near", html })).content?.bodyHtml).toBe(html);
    const over = await imported({ text: "over", html: `<p>${"€".repeat(400_000)}</p>` });
    expect(over.content).toMatchObject({ bodyText: "over", bodyHtml: null });
  });

  test("an attachment above the 10 MB upload limit is stored, above 25 MB skipped", async () => {
    const twelveMegabytes = 12 * 1024 * 1024;
    const { content } = await imported({ text: "x", attachments: [binary(twelveMegabytes)] });
    expect(content?.skippedAttachments).toEqual([]);
    expect(content?.attachmentFileIds).toHaveLength(1);
    const [ref] = await fileRefs(content?.attachmentFileIds[0]);
    expect(Number(ref?.["size"])).toBe(twelveMegabytes);

    const size = 25 * 1024 * 1024 + 1;
    const skipped = await imported({ text: "x", attachments: [binary(size)] });
    expect(skipped.content?.attachmentFileIds).toEqual([]);
    expect(skipped.content?.skippedAttachments).toEqual([
      { mimeType: "application/octet-stream", size, reason: "too_large" },
    ]);
  });

  // The event holds ciphertext, which is longer than the plaintext limits of the ingest schema.
  test("sender, subject and snippet at their maximum are read back whole", async () => {
    const longest = {
      from: "f".repeat(2000),
      subject: "s".repeat(4000),
      snippet: "n".repeat(4000),
    };
    const { admin, accountId } = await connected();
    await mail.ingest(accountId, { providerMessageId: "long", ...longest });
    const { rows } = await mail.listMessages(admin, { accountId });
    expect(rows).toEqual([expect.objectContaining(longest)]);
  });

  test("200 long quoted addresses are cut to the limit and read back whole", async () => {
    const { admin, accountId } = await connected();
    const addresses = Array.from(
      { length: 200 },
      (_, index) => `"${index}-${'"\\'.repeat(300)}" <a${index}@firma.example>`,
    );
    const received = { providerMessageId: "many", to: addresses, cc: addresses };
    const { to, cc } = normalizeRawInboundMessage(rawMsg(received));
    expect(to.length).toBeGreaterThan(0);
    expect(to.length).toBeLessThan(200);

    await mail.ingest(accountId, received);
    const { rows } = await mail.listMessages(admin, { accountId });
    const readBack = rows.map((row) => [row["to"], row["cc"]].map((l) => JSON.parse(String(l))));
    expect(readBack).toEqual([[to, cc]]);
  });
});

describe("a mail that came in as a snippet", () => {
  test("is completed once, a second poll fetches nothing", async () => {
    const { accountId, content } = await connected();
    await mail.ingest(accountId, { providerMessageId: "snip" });
    expect((await content("snip"))?.contentState).toBe("snippet");
    setInboundFullContent(accountId, rawMsg({ providerMessageId: "snip", ...FULL }));
    const supervisor = mail.supervisor();
    for (const _poll of ["first", "second"]) {
      await supervisor.pollOnce();
      const completed = await content("snip");
      expect(completed).toMatchObject({ bodyText: FULL.text, contentState: "complete" });
      expect(completed?.attachmentFileIds).toHaveLength(1);
      expect(contentFetchesOf(accountId)).toEqual([["snip"]]);
    }
  });

  test("is reached behind more newer anchors than one tick scans", async () => {
    const { admin, accountId, content } = await connected();
    await mail.ingest(accountId, { providerMessageId: "deep" });
    const newer = Temporal.Now.instant().add({ minutes: 1 });
    await insertMany(
      mail.stack.db,
      seenMessageTable,
      Array.from({ length: CONTENT_REFETCH_SCAN_ROWS_PER_TICK + 100 }, (_, index) => ({
        tenantId: admin.tenantId,
        accountId,
        providerMessageId: `newer-${index}`,
        seenAt: newer.add({ milliseconds: index }).toString(),
      })),
    );
    setInboundFullContent(accountId, rawMsg({ providerMessageId: "deep", ...FULL }));
    const supervisor = mail.supervisor();
    await supervisor.pollOnce();
    await supervisor.pollOnce();
    expect((await content("deep"))?.contentState).toBe("complete");
  });

  test.each([
    ["has neither text nor original on the server", [rawMsg({ providerMessageId: "empty" })]],
    ["is gone from the server", []],
  ])("that %s ends as unavailable and is asked for once", async (_case, onServer) => {
    const { accountId, content } = await connected();
    await mail.ingest(accountId, { providerMessageId: "empty" });
    for (const stored of onServer) setInboundFullContent(accountId, stored);
    const supervisor = mail.supervisor();
    await supervisor.pollOnce();
    await supervisor.pollOnce();
    expect((await content("empty"))?.contentState).toBe("unavailable");
    expect(contentFetchesOf(accountId)).toEqual([["empty"]]);
  });

  test("a second attach to a complete mail uploads nothing", async () => {
    const { admin, accountId, content } = await connected();
    const providerMessageId = "twice";
    await mail.ingest(accountId, { providerMessageId });
    setInboundFullContent(accountId, rawMsg({ providerMessageId, ...FULL }));
    await mail.supervisor().pollOnce();
    expect((await content(providerMessageId))?.contentState).toBe("complete");

    // A broken storage makes any upload fail, so success proves the second call never uploaded.
    mail.setFileStorageDown(true);
    const { text: bodyText, rawMime, attachments } = FULL;
    const fetched = { outcome: "fetched", bodyText, rawMime, attachments };
    const second = await mail.dispatchWrite({
      handlerQn: attachMessageContent,
      payload: { accountId, providerMessageId, ...fetched },
      tenantId: admin.tenantId,
    });
    expect(second).toMatchObject({ isSuccess: true, data: { duplicate: true } });
    expect((await content(providerMessageId))?.attachmentFileIds).toHaveLength(1);
  });

  const mailboxes = {
    shared: async () => ({ ...(await connected()), ownerUserId: null }),
    personal: async () => {
      const { owner, accountId } = await mail.connectPersonal();
      return { admin: owner, accountId, ownerUserId: owner.id };
    },
  };
  // The job gets no mail content, so account and message key must be enough to find the stream.
  test.each(["shared", "personal"] as const)(
    "tells a subscribed job whose mail of a %s mailbox was completed",
    async (kind) => {
      const { admin, accountId, ownerUserId } = await mailboxes[kind]();
      await mail.ingest(accountId, { providerMessageId: "sub" });
      setInboundFullContent(accountId, rawMsg({ providerMessageId: "sub", ...FULL }));
      await mail.stack.drainJobs();
      seenByJob.length = 0;
      await mail.supervisor().pollOnce();
      await mail.stack.drainJobs();

      const streamId = inboundMessageAggregateId(accountId, "sub");
      const stream = await loadAggregate(mail.stack.db, streamId, admin.tenantId);
      const type = INBOUND_MESSAGE_CONTENT_FETCHED_EVENT_QN;
      const eventId = stream.find((event) => event.type === type)?.id;
      expect(eventId).toEqual(expect.any(String));
      expect(seenByJob).toEqual([
        {
          payload: expect.objectContaining({
            accountId,
            ownerUserId,
            attachmentFileIds: [expect.any(String)],
          }),
          providerMessageId: "sub",
          eventId,
        },
      ]);
    },
  );
});

describe("events of older versions", () => {
  const upcast = (
    stored: Pick<StoredEvent, "type" | "eventVersion" | "payload">,
    tenantId = testTenantId(1),
  ) => {
    const { registry, db } = mail.stack;
    const event: StoredEvent = {
      id: "1",
      aggregateId: "00000000-0000-4000-8000-0000000000a1",
      aggregateType: "inbound-message",
      tenantId,
      version: 1,
      metadata: { userId: "1" },
      createdAt: Temporal.Now.instant(),
      createdBy: "1",
      ...stored,
    };
    return upcastStoredEvent(event, registry.getEventUpcasters(), { db, tenantId });
  };
  const noContent = {
    bodyText: "",
    bodyTextTruncated: false,
    attachmentFileIds: [],
    skippedAttachments: [],
  };

  test("a v1 received event reads with the content defaults", async () => {
    const payload = {
      accountId: "00000000-0000-4000-8000-0000000000a2",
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
    };
    const type = INBOUND_MESSAGE_RECEIVED_EVENT_QN;
    expect(await upcast({ type, eventVersion: 1, payload })).toMatchObject({
      eventVersion: 4,
      payload: {
        ...noContent,
        bodyHtml: null,
        contentState: "snippet",
        contentUnavailableReason: null,
      },
    });
  });

  test.each([
    [1, {}, null],
    [2, { contentUnavailableReason: "gone_from_server" }, "gone_from_server"],
  ])(
    "a v%i content-fetched event reads without account, owner and unknown reason",
    async (eventVersion, extra, contentUnavailableReason) => {
      const payload = { ...noContent, bodyRef: "", contentState: "unavailable", ...extra };
      const type = INBOUND_MESSAGE_CONTENT_FETCHED_EVENT_QN;
      expect(await upcast({ type, eventVersion, payload })).toMatchObject({
        eventVersion: 4,
        payload: { contentUnavailableReason, accountId: null, ownerUserId: null },
      });
    },
  );
});
