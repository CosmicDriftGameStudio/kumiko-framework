import { beforeEach, describe, expect, test } from "bun:test";
import { HostResolutionError } from "@cosmicdrift/kumiko-framework/http";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { createChannelWhatsappFeature } from "../feature.ts";
import {
  createWhatsappClient,
  type WhatsappCallContext,
  type WhatsappRecipient,
} from "../graph-client.ts";
import type { ChannelWhatsappOptions, WhatsappTransport } from "../options.ts";
import { metaMediaMessage } from "../testing.ts";
import { createWhatsappWebhookRoutes } from "../webhook-routes.ts";
import {
  type Business,
  SENDER as CUSTOMER,
  SENDER_USER_ID as CUSTOMER_USER_ID,
  handled,
  whatsappSuite,
} from "./whatsapp-stage.ts";

const { meta, clientOptions, newBusiness } = whatsappSuite();
const client = createWhatsappClient(clientOptions);
const sentWithId = { ok: true as const, wamid: expect.stringMatching(/^wamid\./) };
const refused = <Code extends string>(code: Code) => ({ ok: false as const, code });

let business: Business;
let context: WhatsappCallContext;
let toCustomer: { phoneNumberId: string; to: string };
beforeEach(async () => {
  business = await newBusiness();
  context = business.callContext;
  toCustomer = { phoneNumberId: business.phoneNumberId, to: CUSTOMER };
});

const sentBodies = () => meta.sent.map(({ body }) => body);

describe("sending", () => {
  test("a text send posts to the numbered messages endpoint with the bearer token and returns the wamid", async () => {
    const message = { ...toCustomer, to: `+${CUSTOMER}`, text: "Hallo zurück" };
    const result = await client.sendText(context, message);
    expect(result).toEqual(sentWithId);
    expect(JSON.stringify(result)).not.toContain(business.accessToken);
    expect(meta.sent).toMatchObject([
      {
        phoneNumberId: business.phoneNumberId,
        authorization: `Bearer ${business.accessToken}`,
        body: {
          messaging_product: "whatsapp",
          to: CUSTOMER,
          type: "text",
          text: { body: "Hallo zurück" },
        },
      },
    ]);
  });

  test("template and image-by-link sends carry their parameters", async () => {
    const template = await client.sendTemplate(context, {
      ...toCustomer,
      templateName: "appointment_reminder",
      languageCode: "de",
      bodyParameters: ["Montag", "10:00"],
    });
    const link = "https://example.com/plan.png";
    const media = { ...toCustomer, kind: "image", link, caption: "Lageplan" } as const;
    expect([template, await client.sendMedia(context, media)]).toEqual([sentWithId, sentWithId]);
    const parameters = [
      { type: "text", text: "Montag" },
      { type: "text", text: "10:00" },
    ];
    expect(sentBodies()).toMatchObject([
      {
        type: "template",
        template: {
          name: "appointment_reminder",
          language: { code: "de" },
          components: [{ type: "body", parameters }],
        },
      },
      { type: "image", image: { link, caption: "Lageplan" } },
    ]);
  });

  test("template carries header image and quick-reply payloads in header, body, buttons order", async () => {
    const link = "https://example.com/draft.png";
    const result = await client.sendTemplate(context, {
      ...toCustomer,
      templateName: "draft_approval",
      languageCode: "de",
      bodyParameters: ["Entwurf"],
      headerImageLink: link,
      quickReplyPayloads: ["approve:d1", "reject:d1"],
    });
    expect(result).toEqual(sentWithId);
    const quickReply = (index: string, payload: string) => ({
      type: "button",
      sub_type: "quick_reply",
      index,
      parameters: [{ type: "payload", payload }],
    });
    expect(sentBodies()).toMatchObject([
      {
        template: {
          components: [
            { type: "header", parameters: [{ type: "image", image: { link } }] },
            { type: "body", parameters: [{ type: "text", text: "Entwurf" }] },
            quickReply("0", "approve:d1"),
            quickReply("1", "reject:d1"),
          ],
        },
      },
    ]);
  });

  test("a button message carries its buttons, and an image above the text only when a link is given", async () => {
    const question = {
      ...toCustomer,
      text: "Termin bestätigen?",
      buttons: [
        { payload: "confirm:42", title: "Ja" },
        { payload: "decline:42", title: "Nein" },
      ],
    };
    const link = "https://example.com/a.jpg";
    await client.sendButtons(context, question);
    await client.sendButtons(context, { ...question, headerImageLink: link });

    const interactive = {
      type: "button",
      body: { text: question.text },
      action: {
        buttons: [
          { reply: { id: "confirm:42", title: "Ja" } },
          { reply: { id: "decline:42", title: "Nein" } },
        ],
      },
    };
    const header = { type: "image", image: { link } };
    expect(sentBodies()).toMatchObject([
      { type: "interactive", interactive },
      { type: "interactive", interactive: { ...interactive, header } },
    ]);
    expect(sentBodies()[0]).not.toHaveProperty("interactive.header");
  });
});

describe("sending to a business-scoped user id", () => {
  test("a send to a user id puts recipient and no to in the body; to a phone it is the other way round", async () => {
    const { phoneNumberId } = business;
    const toUser = { phoneNumberId, toUserId: CUSTOMER_USER_ID, text: "Hallo" };
    expect(await client.sendText(context, toUser)).toEqual(sentWithId);
    expect(await client.sendText(context, { ...toCustomer, text: "Hallo" })).toEqual(sentWithId);
    const [userBody, phoneBody] = sentBodies();
    expect(userBody).toMatchObject({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      recipient: CUSTOMER_USER_ID,
    });
    expect(userBody).not.toHaveProperty("to");
    expect(phoneBody).toHaveProperty("to");
    expect(phoneBody).not.toHaveProperty("recipient");
  });

  test("a recipient must be a phone or a user id, not both and not neither", () => {
    const accepts = (recipient: WhatsappRecipient) => recipient;
    expect(accepts({ to: CUSTOMER })).toEqual({ to: CUSTOMER });
    expect(accepts({ toUserId: CUSTOMER_USER_ID })).toEqual({ toUserId: CUSTOMER_USER_ID });
    // @ts-expect-error both recipients do not compile
    accepts({ to: CUSTOMER, toUserId: CUSTOMER_USER_ID });
    // @ts-expect-error no recipient does not compile
    accepts({});
  });

  test("requestContactInfo posts the contact request payload to a user id", async () => {
    const result = await client.requestContactInfo(context, {
      phoneNumberId: business.phoneNumberId,
      toUserId: CUSTOMER_USER_ID,
      text: "Please share your number",
      replyToWamid: "wamid.ASKED",
    });
    expect(result).toEqual(sentWithId);
    expect(sentBodies()).toEqual([
      {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        recipient: CUSTOMER_USER_ID,
        context: { message_id: "wamid.ASKED" },
        type: "interactive",
        interactive: {
          type: "request_contact_info",
          body: { text: "Please share your number" },
          action: { name: "request_contact_info" },
        },
      },
    ]);
  });
});

describe("a send that is refused before the network", () => {
  test("a tenant without credentials", async () => {
    const stranger = { ...context, tenantId: userOfNewTenant().tenantId };
    expect(await client.sendText(stranger, { ...toCustomer, text: "x" })).toEqual(
      refused("missing_credentials"),
    );
    expect(meta.requests).toEqual([]);
  });

  test.each([
    ["invalid_recipient", { to: "not-a-number" }],
    ["invalid_phone_number_id", { phoneNumberId: "../evil" }],
  ] as const)("%s", async (code, changes) => {
    expect(await client.sendText(context, { ...toCustomer, text: "x", ...changes })).toEqual(
      refused(code),
    );
    expect(meta.requests).toEqual([]);
  });

  test("an invalid user id", async () => {
    const { phoneNumberId } = business;
    const message = { phoneNumberId, toUserId: "nope", text: "x" };
    expect(await client.sendText(context, message)).toEqual(refused("invalid_recipient"));
    expect(meta.requests).toEqual([]);
  });

  test("a contact request without text", async () => {
    expect(await client.requestContactInfo(context, { ...toCustomer, text: "" })).toEqual(
      refused("invalid_message"),
    );
    expect(meta.requests).toEqual([]);
  });

  const yes = { payload: "a", title: "Ja" };
  test.each([
    ["no button", { buttons: [] }],
    ["four buttons", { buttons: [yes, yes, yes, yes] }],
    ["a title of 21 characters", { buttons: [{ payload: "a", title: "T".repeat(21) }] }],
    ["an empty payload", { buttons: [{ payload: "", title: "Ja" }] }],
    ["an empty text", { text: "" }],
    ["an http image", { headerImageLink: "http://example.com/a.jpg" }],
    ["an image link that is no URL", { headerImageLink: "not a url" }],
  ])("a button message with %s", async (_name, changes) => {
    const message = { ...toCustomer, text: "x", buttons: [yes], ...changes };
    expect(await client.sendButtons(context, message)).toEqual(refused("invalid_message"));
    expect(meta.requests).toEqual([]);
  });

  test.each([
    ["an invalid name", { templateName: "Not Valid" }],
    ["an invalid language", { languageCode: "deutsch-lang" }],
    ["an empty list of quick replies", { quickReplyPayloads: [] }],
    ["an empty quick reply", { quickReplyPayloads: [""] }],
    ["a quick reply of 257 characters", { quickReplyPayloads: ["p".repeat(257)] }],
    ["eleven quick replies", { quickReplyPayloads: Array.from({ length: 11 }, () => "p") }],
    ["an http image", { headerImageLink: "http://example.com/a.png" }],
    ["an image link that is no URL", { headerImageLink: "not a url" }],
  ])("a template with %s", async (_name, changes) => {
    const message = { ...toCustomer, templateName: "reminder", languageCode: "de", ...changes };
    expect(await client.sendTemplate(context, message)).toEqual(refused("invalid_message"));
    expect(meta.requests).toEqual([]);
  });

  test("a throwing secret store is unreachable, not missing_credentials", async () => {
    if (!context.secrets) throw new Error("secrets context not initialised");
    const get = async () => {
      throw new Error("secret store down");
    };
    const failing = { ...context, secrets: { ...context.secrets, get } };
    expect(await client.sendText(failing, { ...toCustomer, text: "x" })).toEqual(
      refused("unreachable"),
    );
    expect(await client.fetchMedia(failing, "MEDIA1")).toEqual(refused("unreachable"));
    expect(meta.requests).toEqual([]);
  });
});

describe("a send that fails on the way", () => {
  const sendThrough = (transport: WhatsappTransport) =>
    createWhatsappClient({ transport }).sendText(context, { ...toCustomer, text: "Hallo" });

  const errorWithCode = (code: string) => Object.assign(new Error("fetch failed"), { code });

  test("a rejection of Meta carries both of its codes", async () => {
    meta.rejectNextSend({ httpStatus: 400, metaCode: 131047 });
    expect(await client.sendText(context, { ...toCustomer, text: "x" })).toEqual({
      ...refused("rejected"),
      httpStatus: 400,
      metaCode: 131047,
    });
  });

  test.each([
    ["ECONNREFUSED", errorWithCode("ECONNREFUSED"), "unreachable"],
    ["ENOTFOUND", errorWithCode("ENOTFOUND"), "unreachable"],
    ["HostResolutionError", new HostResolutionError("no address"), "unreachable"],
    ["ECONNRESET", errorWithCode("ECONNRESET"), "connection_lost"],
    ["an error without a code", new Error("fetch failed"), "connection_lost"],
    ["TimeoutError", new DOMException("timed out", "TimeoutError"), "timeout"],
  ] as const)("%s", async (_name, error, code) => {
    expect(await sendThrough(() => Promise.reject(error))).toEqual(refused(code));
  });

  test("a socket closed after the request arrived is connection_lost", async () => {
    const server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        data(socket) {
          socket.end();
        },
      },
    });
    try {
      const url = `http://127.0.0.1:${server.port}/`;
      expect(await sendThrough((_url, init) => fetch(url, init))).toEqual(
        refused("connection_lost"),
      );
    } finally {
      server.stop(true);
    }
  });
});

describe("media", () => {
  /** Meta names a media URL; `download` answers what is asked there. */
  const mediaServedBy =
    (download: () => Response): WhatsappTransport =>
    async (url) =>
      url.includes("graph.facebook.com")
        ? Response.json({ url: "https://lookaside.fbsbx.com/media/MEDIA1" })
        : download();

  test("an image message is fetched by media id with the token on both requests", async () => {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const image = { mediaId: "MEDIA1", mimeType: "image/jpeg" };
    meta.seedMedia(image.mediaId, { bytes, mimeType: image.mimeType });
    const messages = [
      metaMediaMessage({ from: CUSTOMER, wamid: "wamid.IMG", kind: "image", ...image }),
    ];
    expect(await business.receive({ messages })).toEqual(handled({ stored: 1 }));
    expect(await business.messageOf("wamid.IMG")).toMatchObject({ messageType: "image", ...image });

    const media = await client.fetchMedia(context, image.mediaId);
    expect(media).toEqual({ ok: true, bytes, mimeType: image.mimeType });
    const authorization = `Bearer ${business.accessToken}`;
    expect(meta.requests).toMatchObject([{ authorization }, { authorization }]);
  });

  test("a media URL outside the allowlist is refused before the token is sent", async () => {
    const bytes = new Uint8Array([9]);
    meta.seedMedia("MEDIA2", { bytes, mimeType: "image/png", host: "evil.example" });
    expect(await client.fetchMedia(context, "MEDIA2")).toEqual(refused("host_not_allowed"));
    expect(meta.requests).toHaveLength(1);
    expect(meta.requests[0]?.url).not.toContain("evil.example");
  });

  test("a body larger than mediaMaxBytes without content-length is too_large and the stream is cancelled", async () => {
    let cancelled = false;
    const endless = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull: (controller) => controller.enqueue(new Uint8Array(40)),
          cancel() {
            cancelled = true;
          },
        }),
      );
    const limited = createWhatsappClient({ transport: mediaServedBy(endless), mediaMaxBytes: 100 });
    expect(await limited.fetchMedia(context, "MEDIA1")).toEqual(refused("too_large"));
    expect(cancelled).toBe(true);
  });

  test("a redirecting media download is blocked and the redirect target is never requested", async () => {
    const requested: { url: string; redirect: RequestInit["redirect"] }[] = [];
    const headers = { location: "https://evil.example/steal" };
    const answer = mediaServedBy(() => new Response(null, { status: 302, headers }));
    const redirecting = createWhatsappClient({
      transport: (url, init) => {
        requested.push({ url, redirect: init.redirect });
        return answer(url, init);
      },
    });
    expect(await redirecting.fetchMedia(context, "MEDIA1")).toEqual(refused("redirect_blocked"));
    expect(requested).toEqual([
      { url: expect.stringContaining("https://graph.facebook.com/"), redirect: "manual" },
      { url: "https://lookaside.fbsbx.com/media/MEDIA1", redirect: "manual" },
    ]);
  });

  test("an invalid media id never reaches the network", async () => {
    expect(await client.fetchMedia(context, "../../etc")).toEqual(refused("invalid_media_id"));
    expect(meta.requests).toEqual([]);
  });
});

describe("boot validation", () => {
  test.each([
    [{ apiBaseUrl: "not a url" }, "not a valid URL"],
    [{ apiBaseUrl: "https://graph.example.net" }, "not in allowedHosts"],
    [{ apiBaseUrl: "http://graph.facebook.com" }, "must use https"],
    [{ apiVersion: "latest" }, "apiVersion"],
    [{ rateLimit: { disabled: true as const, reason: "no limit" } }, "cannot be disabled"],
    [{ senderRateLimits: [{ limit: 0, windowSeconds: 60 }] }, "positive integer"],
    [{ apiBaseUrl: "https://graph.facebook.com:8443" }, "must not carry a port"],
    [{ timeoutMs: 0 }, "timeoutMs"],
    [{ timeoutMs: Number.NaN }, "timeoutMs"],
    [{ mediaMaxBytes: -1 }, "mediaMaxBytes"],
  ] satisfies [ChannelWhatsappOptions, string][])("%o is refused", (options, message) => {
    expect(() => createChannelWhatsappFeature(options)).toThrow(message);
    expect(() => createWhatsappClient(options)).toThrow(message);
  });

  test.each([
    [
      "http when explicitly allowed",
      { apiBaseUrl: "http://graph.facebook.com", requireHttps: false },
    ],
    [
      "no limit without sender limits",
      { senderRateLimits: [], rateLimit: { disabled: true, reason: "behind an edge limiter" } },
    ],
  ] satisfies [string, ChannelWhatsappOptions][])("accepts %s", (_name, options) => {
    expect(() => createChannelWhatsappFeature(options)).not.toThrow();
  });

  test("the webhook path must carry :tenantId", () => {
    expect(() => createWhatsappWebhookRoutes({ path: "/api/whatsapp/hook" })).toThrow(":tenantId");
  });
});
