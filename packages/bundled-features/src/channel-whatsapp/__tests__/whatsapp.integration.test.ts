import { beforeEach, describe, expect, test } from "bun:test";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import {
  messageReceivedPayloadSchema,
  statusUpdatedPayloadSchema,
  WHATSAPP_MESSAGE_RECEIVED_EVENT_QN,
  WHATSAPP_STATUS_UPDATED_EVENT_QN,
  WHATSAPP_THROTTLED_EVENT_QN,
} from "../events.ts";
import { signMetaBody } from "../meta-signature.ts";
import { readWhatsappMessagePii, readWhatsappStatusPii, readWhatsappThrottledPii } from "../pii.ts";
import {
  metaButtonReplyMessage,
  metaContactMessage,
  metaMediaMessage,
  metaStatus,
  metaTextMessage,
  metaWebhookPayload,
  requestMetaVerification,
} from "../testing.ts";
import {
  type Business,
  handled,
  SENDER,
  SENDER_USER_ID,
  sealedFieldsOf,
  textFromSender,
  VERIFY_TOKEN,
  whatsappSuite,
} from "./whatsapp-stage.ts";

const { stack, kms, newBusiness } = whatsappSuite();
const OTHER_SENDER = "4915100000009";
const RECEIVED = WHATSAPP_MESSAGE_RECEIVED_EVENT_QN;

let business: Business;
beforeEach(async () => {
  business = await newBusiness();
});

const statusOfSender = (wamid: string, status: string, errorCode?: number) =>
  metaStatus({ wamid, status, recipient: SENDER, errorCode });

describe("webhook verification (GET)", () => {
  const verify = (verifyToken: string) =>
    requestMetaVerification(stack.app, {
      tenantId: business.tenantId,
      verifyToken,
      challenge: "1158201444",
    });

  test("the right verify token echoes the challenge as text/plain", async () => {
    const res = await verify(VERIFY_TOKEN);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/plain");
    expect(await res.text()).toBe("1158201444");
  });

  test("a wrong verify token is a 401 and echoes nothing", async () => {
    const res = await verify("wrong");
    expect(res.status).toBe(401);
    expect(await res.text()).not.toContain("1158201444");
  });
});

describe("webhook authentication (POST)", () => {
  test("a wrong signature, a missing signature, an unknown tenant and a malformed tenant id all answer the same 401", async () => {
    const payload = metaWebhookPayload({
      phoneNumberId: business.phoneNumberId,
      messages: [textFromSender("wamid.AUTH")],
    });
    const bodies = new Set<string>();
    for (const changes of [
      { appSecret: "not the secret" },
      { signatureHeader: null },
      { tenantId: userOfNewTenant().tenantId },
      { tenantId: "not-a-uuid" },
    ]) {
      const res = await business.deliver(payload, changes);
      expect(res.status).toBe(401);
      bodies.add(await res.text());
    }
    expect(bodies.size).toBe(1);
    expect(await business.messageEvents("wamid.AUTH")).toEqual([]);

    expect((await business.deliver(payload)).status).toBe(200);
    expect(await business.messageEvents("wamid.AUTH")).toHaveLength(1);
  });

  test("a signed body that is not JSON is a 400", async () => {
    const body = "not json";
    const res = await stack.app.request(`/api/channel-whatsapp/webhook/${business.tenantId}`, {
      method: "POST",
      body,
      headers: { "x-hub-signature-256": signMetaBody(business.appSecret, body) },
    });
    expect(res.status).toBe(400);
  });
});

describe("inbound messages", () => {
  test("a text message becomes one message-received event; number and text are ciphertext", async () => {
    const text = "Wann habt ihr offen?";
    const messages = [textFromSender("wamid.TEXT", { text })];
    expect(await business.receive({ messages })).toEqual(handled({ stored: 1 }));

    expect(await business.typesOf("wamid.TEXT")).toEqual([RECEIVED]);
    const payload = await business.messageOf("wamid.TEXT");
    expect(payload).toMatchObject({
      phoneNumberId: business.phoneNumberId,
      messageType: "text",
      timestampIso: "2025-11-05T00:00:00Z",
    });
    expect(sealedFieldsOf(payload)).toEqual(["from", "text"]);
    const raw = JSON.stringify(payload);
    expect(raw).not.toContain(SENDER);
    expect(raw).not.toContain(text);
    expect(await business.readMessage("wamid.TEXT")).toEqual({
      from: `+${SENDER}`,
      fromUserId: null,
      sharedPhone: null,
      text,
      buttonPayload: null,
    });
  });

  test("several messages and a status in one webhook are each stored", async () => {
    const counts = await business.receive({
      messages: [textFromSender("wamid.MULTI1"), textFromSender("wamid.MULTI2")],
      statuses: [statusOfSender("wamid.OUT", "delivered")],
    });
    expect(counts).toEqual(handled({ stored: 3 }));
    expect(await business.messageEvents("wamid.MULTI1")).toHaveLength(1);
    expect(await business.messageEvents("wamid.MULTI2")).toHaveLength(1);
    expect(await business.statusEvents("wamid.OUT", "delivered")).toHaveLength(1);
  });

  test("the same wamid delivered twice answers 200 both times and stores one event", async () => {
    const content = { messages: [textFromSender("wamid.DUP")] };
    expect(await business.receive(content)).toEqual(handled({ stored: 1 }));
    expect(await business.receive(content)).toEqual(handled({ duplicate: 1 }));
    expect(await business.messageEvents("wamid.DUP")).toHaveLength(1);
  });

  test("a failing item answers 500; the redelivery stores no duplicate of the item that worked", async () => {
    // The KMS stays up for the message and is down by the time the status is encrypted.
    const before = kms.keyAccesses;
    await business.receive({ messages: [textFromSender("wamid.PROBE")] });
    const accessesPerMessage = kms.keyAccesses - before;
    const content = {
      messages: [textFromSender("wamid.PARTIAL")],
      statuses: [statusOfSender("wamid.BROKEN", "failed")],
    };
    await kms.failingAfter(accessesPerMessage, async () => {
      for (const _delivery of ["first", "redelivered"]) {
        expect(await business.receive(content)).toMatchObject({ status: 500 });
        expect(await business.messageEvents("wamid.PARTIAL")).toHaveLength(1);
      }
      expect(await business.statusEvents("wamid.BROKEN", "failed")).toEqual([]);
    });
  });

  test("a fractional status error code is dropped by the normalizer instead of failing the delivery", async () => {
    const status = { ...statusOfSender("wamid.FRACTION", "failed"), errors: [{ code: 1.5 }] };
    expect(await business.receive({ statuses: [status] })).toEqual(handled({ stored: 1 }));
    expect(await business.statusOf("wamid.FRACTION", "failed")).toMatchObject({
      status: "failed",
      errorCode: null,
    });
  });

  test("an oversized wamid or phone number id is skipped, an absurd timestamp falls back, an oversized media id is dropped while the mime type is clipped, and the rest of the delivery is stored", async () => {
    const longWamid = `wamid.${"X".repeat(300)}`;
    const counts = await business.receive({
      messages: [
        textFromSender(longWamid),
        textFromSender("wamid.HUGETS", { timestamp: "1e13" }),
        metaMediaMessage({
          from: SENDER,
          wamid: "wamid.LONGMEDIA",
          kind: "image",
          mediaId: "M".repeat(300),
          mimeType: `image/${"x".repeat(300)}`,
        }),
      ],
      statuses: [statusOfSender(longWamid, "sent")],
    });
    expect(counts).toEqual(handled({ stored: 2, skipped: 2 }));
    expect(await business.messageEvents(longWamid)).toEqual([]);
    expect(await business.messageEvents("wamid.HUGETS")).toHaveLength(1);
    const media = await business.messageOf("wamid.LONGMEDIA");
    expect(media["mediaId"]).toBeNull();
    expect(String(media["mimeType"])).toHaveLength(255);

    const longPhoneNumberId = metaWebhookPayload({
      phoneNumberId: "9".repeat(65),
      messages: [textFromSender("wamid.LONGPN")],
    });
    expect((await business.deliver(longPhoneNumberId)).status).toBe(200);
    expect(await business.messageEvents("wamid.LONGPN")).toEqual([]);
  });

  test("a button reply carries payload, title and the wamid it answers", async () => {
    const reply = metaButtonReplyMessage({
      from: SENDER,
      wamid: "wamid.BTN",
      payload: "confirm:42",
      title: "Ja",
      contextWamid: "wamid.QUESTION",
    });
    expect(await business.receive({ messages: [reply] })).toEqual(handled({ stored: 1 }));
    expect(await business.messageOf("wamid.BTN")).toMatchObject({
      messageType: "interactive_button",
      contextWamid: "wamid.QUESTION",
    });
    expect(await business.readMessage("wamid.BTN")).toMatchObject({
      text: "Ja",
      buttonPayload: "confirm:42",
    });
  });

  test("an unexpected webhook shape is answered 200 and stores nothing", async () => {
    const res = await business.deliver({
      object: "whatsapp_business_account",
      entry: [{ changes: [{ value: { messages: [42, { id: "x" }] } }] }],
    });
    expect(res.status).toBe(200);
    expect(await business.messageEvents("x")).toEqual([]);
  });
});

describe("senders without a phone number", () => {
  test("a message with only a business-scoped user id is stored; the id is ciphertext and the reader returns it", async () => {
    const text = "Hallo ohne Nummer";
    const messages = [metaTextMessage({ fromUserId: SENDER_USER_ID, wamid: "wamid.ID", text })];
    expect(await business.receive({ messages })).toEqual(handled({ stored: 1 }));
    const payload = await business.messageOf("wamid.ID");
    expect(payload["from"]).toBeNull();
    expect(sealedFieldsOf(payload)).toEqual(["fromUserId", "text"]);
    expect(JSON.stringify(payload)).not.toContain(SENDER_USER_ID);
    expect(await business.readMessage("wamid.ID")).toEqual({
      from: null,
      fromUserId: SENDER_USER_ID,
      sharedPhone: null,
      text,
      buttonPayload: null,
    });
  });

  test.each([
    ["both carries both", SENDER, SENDER_USER_ID, `+${SENDER}`, SENDER_USER_ID],
    ["a phone and a malformed user id keeps the phone", SENDER, "no id", `+${SENDER}`, null],
    ["an invalid phone and a user id has no phone", "12", SENDER_USER_ID, null, SENDER_USER_ID],
  ])("a message with %s", async (_name, from, fromUserId, readFrom, readUserId) => {
    const messages = [textFromSender("wamid.SENDER", { from, fromUserId })];
    expect(await business.receive({ messages })).toEqual(handled({ stored: 1 }));
    expect(await business.readMessage("wamid.SENDER")).toMatchObject({
      from: readFrom,
      fromUserId: readUserId,
    });
  });

  test("a message with neither a phone nor a valid user id is skipped", async () => {
    const counts = await business.receive({
      messages: [
        metaTextMessage({ wamid: "wamid.NOSENDER1", text: "x" }),
        metaTextMessage({ fromUserId: "bad", wamid: "wamid.NOSENDER2", text: "x" }),
      ],
    });
    expect(counts).toEqual(handled({ skipped: 2 }));
    expect(await business.messageEvents("wamid.NOSENDER1")).toEqual([]);
    expect(await business.messageEvents("wamid.NOSENDER2")).toEqual([]);
  });

  test("a contact shared through the request button is contact_shared with the phone; a forwarded card is other without one", async () => {
    const card = { fromUserId: SENDER_USER_ID, phone: OTHER_SENDER };
    await business.receive({
      messages: [
        metaContactMessage({ ...card, wamid: "wamid.SHARED", origin: "contact_request" }),
        metaContactMessage({ ...card, wamid: "wamid.FORWARDED", origin: "other" }),
      ],
    });
    const shared = await business.messageOf("wamid.SHARED");
    expect(shared["messageType"]).toBe("contact_shared");
    expect(JSON.stringify(shared)).not.toContain(OTHER_SENDER);
    expect(await business.readMessage("wamid.SHARED")).toMatchObject({
      fromUserId: SENDER_USER_ID,
      sharedPhone: `+${OTHER_SENDER}`,
    });
    expect((await business.messageOf("wamid.FORWARDED"))["messageType"]).toBe("other");
    expect((await business.readMessage("wamid.FORWARDED")).sharedPhone).toBeNull();
  });

  test.each([
    ["0151 23456789", "other", null],
    ["0049 151 23456789", "other", null],
    ["+49 (0)151 23456789", "other", null],
    ["+49 151 23456789", "contact_shared", "+4915123456789"],
    ["+1 (650) 555-12.34", "contact_shared", "+16505551234"],
  ])(
    "without wa_id a contact shown as %s is %s with %p",
    async (phone, messageType, sharedPhone) => {
      const contact = metaContactMessage({
        fromUserId: SENDER_USER_ID,
        wamid: "wamid.DISPLAY",
        origin: "contact_request",
        phone,
        waId: null,
      });
      await business.receive({ messages: [contact] });
      expect(await business.messageOf("wamid.DISPLAY")).toMatchObject({ messageType });
      expect(await business.readMessage("wamid.DISPLAY")).toMatchObject({ sharedPhone });
    },
  );

  test("an event stored before the user id fields existed is still readable", async () => {
    await business.receive({ messages: [textFromSender("wamid.LEGACY")] });
    const { fromUserId, sharedPhone, ...legacy } = await business.messageOf("wamid.LEGACY");
    expect([fromUserId, sharedPhone]).toEqual([null, null]);
    expect(messageReceivedPayloadSchema.parse(legacy)).toMatchObject({
      fromUserId: null,
      sharedPhone: null,
    });
    expect(await readWhatsappMessagePii(business.tenantId, legacy)).toMatchObject({
      from: `+${SENDER}`,
      fromUserId: null,
    });
    const status = statusUpdatedPayloadSchema.parse({
      phoneNumberId: business.phoneNumberId,
      wamid: "wamid.LEGACY",
      status: "sent",
      timestampIso: "2025-11-05T00:00:00Z",
      recipient: "ciphertext",
      errorCode: null,
    });
    expect(status.recipientUserId).toBeNull();
  });
});

describe("status callbacks", () => {
  test("statuses are normalized; an unknown status becomes other and nothing crashes", async () => {
    const counts = await business.receive({
      statuses: [
        statusOfSender("wamid.FAILED", "failed", 131026),
        statusOfSender("wamid.NEW", "something_new"),
      ],
    });
    expect(counts).toEqual(handled({ stored: 2 }));
    expect(await business.statusEvents("wamid.FAILED", "failed")).toMatchObject([
      {
        type: WHATSAPP_STATUS_UPDATED_EVENT_QN,
        payload: { status: "failed", errorCode: 131026 },
      },
    ]);
    const unknown = await business.statusOf("wamid.NEW", "other", "something_new");
    expect(unknown).toMatchObject({ status: "other" });
    expect(unknown).not.toHaveProperty("rawStatus");
  });

  test("different unknown statuses of one wamid are each stored; the same unknown status twice once", async () => {
    for (const status of ["warning", "warning", "deleted"]) {
      const content = { statuses: [statusOfSender("wamid.ST", status)] };
      expect(await business.receive(content)).toMatchObject({ status: 200 });
    }
    expect(await business.statusEvents("wamid.ST", "other", "warning")).toHaveLength(1);
    expect(await business.statusEvents("wamid.ST", "other", "deleted")).toHaveLength(1);
  });

  test.each([
    ["phone number", { recipient: SENDER }, `+${SENDER}`, null, "recipient"],
    ["user id", { recipientUserId: SENDER_USER_ID }, null, SENDER_USER_ID, "recipientUserId"],
  ])(
    "the recipient's %s is ciphertext and the status reader returns it",
    async (_name, person, recipient, recipientUserId, sealedField) => {
      const statuses = [metaStatus({ wamid: "wamid.ST", status: "delivered", ...person })];
      expect(await business.receive({ statuses })).toEqual(handled({ stored: 1 }));
      const payload = await business.statusOf("wamid.ST", "delivered");
      expect(sealedFieldsOf(payload)).toEqual([sealedField]);
      expect(JSON.stringify(payload)).not.toContain(SENDER);
      expect(JSON.stringify(payload)).not.toContain(SENDER_USER_ID);
      expect(await business.readStatus("wamid.ST", "delivered")).toEqual({
        recipient,
        recipientUserId,
      });
    },
  );

  test("a status without any recipient cannot be read", async () => {
    await expect(readWhatsappStatusPii(business.tenantId, { status: "delivered" })).rejects.toThrow(
      "no recipient",
    );
  });

  test("the same status is stored once, delivered at the same time or again later", async () => {
    const content = { statuses: [statusOfSender("wamid.ST", "read")] };
    await Promise.all([business.receive(content), business.receive(content)]);
    expect(await business.statusEvents("wamid.ST", "read")).toHaveLength(1);
    expect(await business.receive(content)).toEqual(handled({ duplicate: 1 }));
    expect(await business.statusEvents("wamid.ST", "read")).toHaveLength(1);
  });
});

describe("per-sender limit of two messages", () => {
  const send = (wamid: string) => business.receive({ messages: [textFromSender(wamid)] });

  test("the third message of a sender is throttled with a 200; a redelivery and duplicates cost no budget", async () => {
    expect(await send("wamid.LIM1")).toEqual(handled({ stored: 1 }));
    // Meta redelivers the first message several times: none of it may use up the budget.
    for (let redelivery = 0; redelivery < 4; redelivery += 1) {
      expect(await send("wamid.LIM1")).toEqual(handled({ duplicate: 1 }));
    }
    expect(await send("wamid.LIM2")).toEqual(handled({ stored: 1 }));
    expect(await send("wamid.LIM3")).toEqual(handled({ throttled: 1 }));
    // The throttled wamid redelivered stays one throttled event.
    expect(await send("wamid.LIM3")).toMatchObject({ status: 200 });

    expect(await business.typesOf("wamid.LIM1")).toEqual([RECEIVED]);
    expect(await business.typesOf("wamid.LIM2")).toEqual([RECEIVED]);
    expect(await business.typesOf("wamid.LIM3")).toEqual([WHATSAPP_THROTTLED_EVENT_QN]);

    const throttled = await business.messageOf("wamid.LIM3");
    expect(sealedFieldsOf(throttled)).toEqual(["from"]);
    expect(await readWhatsappThrottledPii(business.tenantId, throttled)).toEqual({
      from: `+${SENDER}`,
      fromUserId: null,
    });
    // Each reader is bound to its event's field name: the wrong one fails on the AAD, not silently.
    await expect(business.readMessage("wamid.LIM3")).rejects.toThrow();
    await expect(readWhatsappThrottledPii(business.tenantId, { wamid: "x" })).rejects.toThrow(
      "no sender",
    );
  });

  test("a sender known only by user id is throttled too", async () => {
    const sendAsUser = (wamid: string) =>
      business.receive({
        messages: [metaTextMessage({ fromUserId: SENDER_USER_ID, wamid, text: "x" })],
      });
    await sendAsUser("wamid.LIM1");
    await sendAsUser("wamid.LIM2");
    expect(await sendAsUser("wamid.LIM3")).toEqual(handled({ throttled: 1 }));
    const throttled = await business.messageOf("wamid.LIM3");
    expect(await readWhatsappThrottledPii(business.tenantId, throttled)).toEqual({
      from: null,
      fromUserId: SENDER_USER_ID,
    });
  });

  test("a delivery that fails after the charge and is redelivered costs the sender one unit of budget", async () => {
    await kms.failingAfter(0, async () => {
      expect(await send("wamid.CHG1")).toMatchObject({ status: 500 });
      expect(await send("wamid.CHG1")).toMatchObject({ status: 500 });
    });
    expect(await business.messageEvents("wamid.CHG1")).toEqual([]);

    expect(await send("wamid.CHG1")).toEqual(handled({ stored: 1 }));
    expect(await send("wamid.CHG2")).toEqual(handled({ stored: 1 }));
    expect(await send("wamid.CHG3")).toEqual(handled({ throttled: 1 }));
    expect(await business.typesOf("wamid.CHG1")).toEqual([RECEIVED]);
    expect(await business.typesOf("wamid.CHG2")).toEqual([RECEIVED]);
    expect(await business.typesOf("wamid.CHG3")).toEqual([WHATSAPP_THROTTLED_EVENT_QN]);
  });

  test("two concurrent deliveries of one wamid cost the sender one unit of budget", async () => {
    await Promise.all([send("wamid.CONC1"), send("wamid.CONC1")]);
    expect(await business.messageEvents("wamid.CONC1")).toHaveLength(1);

    await send("wamid.CONC2");
    expect(await business.typesOf("wamid.CONC2")).toEqual([RECEIVED]);
    await send("wamid.CONC3");
    expect(await business.typesOf("wamid.CONC3")).toEqual([WHATSAPP_THROTTLED_EVENT_QN]);
  });

  test("statuses do not count against the sender budget, other senders are unaffected", async () => {
    const statuses = [1, 2, 3, 4, 5].map((item) => statusOfSender(`wamid.ST${item}`, "sent"));
    expect(await business.receive({ statuses })).toEqual(handled({ stored: 5 }));
    await send("wamid.LIM1");
    await send("wamid.LIM2");
    expect(await send("wamid.LIM3")).toEqual(handled({ throttled: 1 }));
    const messages = [textFromSender("wamid.OTHER", { from: OTHER_SENDER })];
    expect(await business.receive({ messages })).toEqual(handled({ stored: 1 }));
    expect(await business.typesOf("wamid.LIM1")).toEqual([RECEIVED]);
    expect(await business.typesOf("wamid.OTHER")).toEqual([RECEIVED]);
  });
});
