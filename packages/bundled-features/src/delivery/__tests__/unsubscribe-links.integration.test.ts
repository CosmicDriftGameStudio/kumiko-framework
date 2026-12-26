// The unsubscribe link of a mail: when there is one, on whose origin it points, its pages in the
// language of the mail, how a click that cannot be stored ends, and the event an app can react to.

import { describe, expect, test } from "bun:test";
import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import { localeDe } from "@cosmicdrift/kumiko-locale-de";
import {
  expectSuccess,
  resetBlindIndexKeyForTests,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as jose from "jose";
import {
  addressOptOutAggregateIdForTests,
  hashUnsubscribeAddress,
  MAX_ADDRESS_OPT_OUT_GENERATIONS_FOR_TESTS,
} from "../address-opt-out.ts";
import {
  DELIVERY_RESUBSCRIBE_PATH,
  DELIVERY_UNSUBSCRIBE_PATH,
  DeliveryErrors,
} from "../constants.ts";
import { collectChannels, createDeliveryService } from "../delivery-service.ts";
import { notificationAddressOptOutEntity, notificationAddressOptOutsTable } from "../tables.ts";
import { signAddressUnsubscribeToken } from "../unsubscribe-tokens.ts";
import { DELIVERY_ADDRESS_UNSUBSCRIBED_EVENT } from "../web/public-names.ts";
import {
  configureStageBlindIndexKey,
  deliverySuite,
  mailAddressOf,
  UNSUBSCRIBE_SECRET,
} from "./delivery-stage.ts";

const NEWS = "app:notify:news";
const PLAIN = "app:notify:plain";
const APP_ORIGIN = "https://app.test";
const channel = "email";
const data = { title: "News", body: "Hello" };

const originOf = new Map<TenantId, () => Promise<string | null>>();
const warnings: { msg: string; data: unknown }[] = [];
const recordingLog: Logger = {
  info: () => {},
  debug: () => {},
  error: () => {},
  warn: (msg, details) => void warnings.push({ msg, data: details }),
  child: () => recordingLog,
};
const optOutsSeenByApp: { payload: unknown; tenantId: TenantId | undefined }[] = [];

const { stack, send, transport } = deliverySuite({
  jobs: "worker",
  delivery: {
    unsubscribePage: {
      invalidLinkPath: "/relink",
      changeLink: { path: "/subscribe", labelKey: "app.changeLink" },
    },
  },
  service: () => ({
    log: recordingLog,
    unsubscribeLinks: {
      secret: UNSUBSCRIBE_SECRET,
      baseUrl: APP_ORIGIN,
      tenantOrigin: async ({ tenantId }) => (await originOf.get(tenantId)?.()) ?? null,
    },
  }),
  features: [
    localeDe(),
    defineFeature("app", (r) => {
      r.requires({ features: ["delivery"] });
      r.notification({ name: "news", unsubscribe: true });
      r.notification({ name: "plain" });
      r.job({
        name: "drop-subscriber",
        trigger: { on: DELIVERY_ADDRESS_UNSUBSCRIBED_EVENT },
        runIn: "worker",
        handler: async (payload, ctx) => {
          optOutsSeenByApp.push({ payload, tenantId: ctx.triggeredBy?.tenantId });
        },
      });
    }),
  ],
});

/** A tenant whose own origin the app looks up like this. */
function tenantWith(lookup: () => Promise<string | null> = async () => null): TenantId {
  const { tenantId } = userOfNewTenant([]);
  originOf.set(tenantId, lookup);
  return tenantId;
}

const newAddress = () => `Reader-${crypto.randomUUID()}@external.test`;

const linkIn = (address: string): string | undefined => {
  const mails = transport.sent.filter((mail) => mail.to === address);
  expect(mails).toHaveLength(1);
  return mails[0]?.headers?.["List-Unsubscribe"];
};

/** Mails the news to the address; answers with the unsubscribe link. */
async function mailNews(tenantId: TenantId, address = newAddress(), locale?: string) {
  const language = locale !== undefined && { locale };
  await send(tenantId, NEWS, { route: { email: address }, data, ...language });
  return new URL((linkIn(address) ?? "").slice(1, -1));
}

const post = (path: string, contentType: string, body: string) =>
  stack.app.request(path, { method: "POST", headers: { "content-type": contentType }, body });
const postForm = (path: string, body: Record<string, string>) =>
  post(path, "application/x-www-form-urlencoded", new URLSearchParams(body).toString());
const postJson = (path: string, body: unknown) =>
  post(path, "application/json", JSON.stringify(body));
const oneClick = ({ pathname, search }: URL) =>
  postForm(pathname + search, { "List-Unsubscribe": "One-Click" });

const undoTokenIn = (html: string) => /name="token" value="([^"]+)"/.exec(html)?.[1] ?? "";

async function expectGermanPage(response: Response, status: number, text = "") {
  expect(response.status).toBe(status);
  expect(response.headers.get("content-type")).toContain("text/html");
  const html = await response.text();
  expect(html).toContain('<html lang="de">');
  expect(html).toContain(text);
  return html;
}

describe("a mail without a link of the framework", () => {
  test("a link supplied by the caller wins", async () => {
    const address = newAddress();
    const own = { ...data, unsubscribeUrl: "https://own.example/u?t=1" };
    await send(tenantWith(), NEWS, { route: { email: address }, data: own });
    expect(linkIn(address)).toBe("<https://own.example/u?t=1>");
  });

  test("a notification without the flag gets none", async () => {
    const address = newAddress();
    await send(tenantWith(), PLAIN, { route: { email: address }, data });
    expect(linkIn(address)).toBeUndefined();
  });

  test("an app without configured links still sends it", async () => {
    const [address, tenantId] = [newAddress(), tenantWith()];
    const { notify } = createDeliveryService({
      db: stack.db,
      registry: stack.registry,
      channels: collectChannels(stack.registry),
    });
    await notify(NEWS, { route: { email: address }, data }, createSystemUser(tenantId), tenantId);
    expect(linkIn(address)).toBeUndefined();
  });

  test("without a blind-index key a bare address is still mailed", async () => {
    const address = newAddress();
    resetBlindIndexKeyForTests();
    try {
      await send(tenantWith(), NEWS, { route: { email: address }, data });
    } finally {
      configureStageBlindIndexKey();
    }
    expect(linkIn(address)).toBeUndefined();
  });
});

describe("the origin of the link", () => {
  test("is the tenant's own, looked up once for all recipients", async () => {
    let lookups = 0;
    const tenantId = tenantWith(async () => {
      lookups += 1;
      return "https://acme.status.example/ignored/path";
    });
    const to = [crypto.randomUUID(), crypto.randomUUID()];
    await send(tenantId, NEWS, { to, data });
    for (const userId of to) {
      const link = linkIn(mailAddressOf(userId));
      expect(link).toStartWith(`<https://acme.status.example${DELIVERY_UNSUBSCRIBE_PATH}?token=`);
    }
    expect(lookups).toBe(1);
  });

  test.each<[string, () => Promise<string | null>, number]>([
    ["has none", async () => null, 0],
    ["cannot be asked", () => Promise.reject(new Error("custom-domain lookup down")), 1],
    ["has an insecure one", async () => "http://acme.insecure.example", 1],
  ])("is the app's when the tenant %s, with one warning that leaks nothing", async (...row) => {
    const [, lookup, expectedWarnings] = row;
    const tenantId = tenantWith(lookup);
    const to = [1, 2, 3].map((index) => `fallback-${index}-${tenantId}`);
    warnings.length = 0;
    await send(tenantId, NEWS, { to, data });
    for (const userId of to) {
      expect(linkIn(mailAddressOf(userId))).toStartWith(
        `<${APP_ORIGIN}${DELIVERY_UNSUBSCRIBE_PATH}?token=`,
      );
    }
    const fallbacks = warnings.filter(({ msg }) => msg.includes("falls back"));
    expect(fallbacks).toHaveLength(expectedWarnings);
    expect(JSON.stringify(fallbacks)).not.toMatch(
      /custom-domain lookup down|acme\.insecure\.example|fallback-/,
    );
  });
});

describe("the pages behind the link", () => {
  const signFor = (address: string, tenantId: TenantId, locale?: string) =>
    signAddressUnsubscribeToken(
      { tenantId, notificationType: NEWS, channel, address, ...(locale && { locale }) },
      UNSUBSCRIBE_SECRET,
    );

  test("confirmation, result and undo speak the language of the mail", async () => {
    const link = await mailNews(tenantWith(), newAddress(), "de");
    expect([...link.searchParams.keys()]).toEqual(["token"]);
    const confirm = await stack.app.request(link.pathname + link.search);
    await expectGermanPage(confirm, 200, "Diese E-Mails nicht mehr erhalten?");

    const token = link.searchParams.get("token") ?? "";
    const done = await postForm(DELIVERY_UNSUBSCRIBE_PATH, { token });
    const page = await expectGermanPage(done, 200, "Diese E-Mails kommen nicht mehr.");
    const undone = await postForm(DELIVERY_RESUBSCRIBE_PATH, { token: undoTokenIn(page) });
    await expectGermanPage(undone, 200, "Diese E-Mails kommen wieder.");
  });

  test("the confirmation masks the address, offers to keep it and names why to click", async () => {
    const link = await mailNews(tenantWith(), "reader@external.test");
    const html = await (await stack.app.request(link.pathname + link.search)).text();
    expect(html).toContain("You are still subscribed with r***@external.test.");
    expect(html).not.toContain("reader@external.test");
    expect(html).toContain("&amp;keep=1");
    expect(html).toContain("Mail scanners open links on their own.");
    expect(html).toContain('<a href="/subscribe">app.changeLink</a>');
  });

  test("a damaged link is sent to the app's page for a new one", async () => {
    const response = await stack.app.request(`${DELIVERY_UNSUBSCRIBE_PATH}?token=damaged`);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/relink");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  test("a token signed without a locale opens the English page", async () => {
    const token = await signFor(newAddress(), tenantWith());
    const response = await stack.app.request(`${DELIVERY_UNSUBSCRIBE_PATH}?token=${token}`);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('<html lang="en">');
    expect(html).toContain("Unsubscribe from these emails?");
  });

  test("an undo beyond the limit says so to a form and to a JSON caller", async () => {
    const [address, tenantId] = [newAddress(), tenantWith()];
    const addressHash = hashUnsubscribeAddress(address) ?? "";
    const lastButOne = MAX_ADDRESS_OPT_OUT_GENERATIONS_FOR_TESTS - 1;
    const optOuts = createEventStoreExecutor(
      notificationAddressOptOutsTable,
      notificationAddressOptOutEntity,
      { entityName: "notification-address-opt-out" },
    );
    expectSuccess(
      await optOuts.create(
        {
          id: addressOptOutAggregateIdForTests(tenantId, addressHash, NEWS, channel, lastButOne),
          addressHash,
          notificationType: NEWS,
          channel,
        },
        createSystemUser(tenantId),
        createTenantDb({ db: stack.db, tenantId }),
      ),
    );
    const token = await signFor(address, tenantId, "de");
    const done = await postForm(DELIVERY_UNSUBSCRIBE_PATH, { token });
    const undo = { token: undoTokenIn(await expectGermanPage(done, 200)) };

    const refused = await postForm(DELIVERY_RESUBSCRIBE_PATH, undo);
    const limit = "Diese Adresse kann hier nicht erneut angemeldet werden.";
    const page = await expectGermanPage(refused, 409, limit);
    expect(page).not.toContain("Bitte später noch einmal versuchen.");

    const json = await postJson(DELIVERY_RESUBSCRIBE_PATH, undo);
    expect(json.status).toBe(409);
    expect(await json.json()).toEqual({ error: { code: DeliveryErrors.resubscribeLimitReached } });
  });

  test("a failing write behind a valid token ends on an error page in its language", async () => {
    // The token verifies, but the event store cannot take this tenant id.
    const tenantId = "not-a-tenant-id" as TenantId;
    const address = newAddress();
    const token = await signFor(address, tenantId, "de");
    await expectGermanPage(await postForm(DELIVERY_UNSUBSCRIBE_PATH, { token }), 500);

    const addressHash = hashUnsubscribeAddress(address) ?? "";
    const target = { tenantId, notificationType: NEWS, channel, addressHash };
    const undo = {
      token: await new jose.SignJWT({ ...target, kind: "address", locale: "de" })
        .setProtectedHeader({ alg: "HS256" })
        .setSubject(addressHash)
        .setIssuer("kumiko:unsubscribe")
        .setAudience("kumiko:resubscribe")
        .setIssuedAt()
        .setExpirationTime("10m")
        .sign(new TextEncoder().encode(UNSUBSCRIBE_SECRET)),
    };
    const failed = await postForm(DELIVERY_RESUBSCRIBE_PATH, undo);
    await expectGermanPage(failed, 500, "Bitte später noch einmal versuchen.");
    const json = await postJson(DELIVERY_RESUBSCRIBE_PATH, undo);
    expect(json.status).toBe(500);
    expect(await json.json()).toEqual({ error: { code: "resubscribe_failed" } });
  });
});

test("an app job gets the opt-out with the address hash only, and no forged one", async () => {
  const [address, tenantId] = [newAddress(), tenantWith()];
  const link = await mailNews(tenantId, address);
  const forged = new URL(link);
  forged.searchParams.set("token", `${link.searchParams.get("token")}x`);
  expect((await oneClick(forged)).status).toBeGreaterThanOrEqual(400);
  await stack.drainJobs();
  const seen = () => optOutsSeenByApp.filter((optOut) => optOut.tenantId === tenantId);
  expect(seen()).toEqual([]);

  expect((await oneClick(link)).status).toBe(200);
  await stack.drainJobs();
  const addressHash = hashUnsubscribeAddress(address);
  expect(addressHash).toBeString();
  expect(seen()).toEqual([{ payload: { addressHash, notificationType: NEWS, channel }, tenantId }]);
  expect(JSON.stringify(seen())).not.toMatch(/reader-|external\.test/i);
});
