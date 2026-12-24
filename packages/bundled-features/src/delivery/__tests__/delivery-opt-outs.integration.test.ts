// Unsubscribe links in mails and what they stop: links for an account and for a bare address, the
// undo of both, and preferences and opt-outs stored under a former name of the notification.

import { describe, expect, test } from "bun:test";
import { createEventStoreExecutor, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import {
  colleagueOf,
  expectSuccess,
  resetBlindIndexKeyForTests,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as jose from "jose";
import { type Account, storedTenant } from "../../__tests__/account-stage.ts";
import {
  addressOptOutAggregateIdForTests,
  hashUnsubscribeAddress,
  MAX_ADDRESS_OPT_OUT_GENERATIONS_FOR_TESTS,
  upsertAddressOptOut,
} from "../address-opt-out.ts";
import {
  DELIVERY_RESUBSCRIBE_PATH,
  DELIVERY_UNSUBSCRIBE_PATH,
  DeliveryErrors,
  DeliveryHandlers,
  DeliveryQueries,
} from "../constants.ts";
import {
  deliveryAttemptsTable,
  notificationAddressOptOutEntity,
  notificationAddressOptOutsTable,
  notificationPreferencesTable,
} from "../tables.ts";
import { signAddressUnsubscribeToken, signUnsubscribeToken } from "../unsubscribe-tokens.ts";
import { upsertPreference } from "../upsert-preference.ts";
import {
  type AttemptRow,
  adminOf,
  configureStageBlindIndexKey,
  deliverySuite,
  mailAddressOf,
  UNSUBSCRIBE_SECRET,
} from "./delivery-stage.ts";

type Row = Record<string, unknown>;

const NEWS = "app:notify:news";
const INVOICE = "app:notify:invoice-ready";
const FORMER_INVOICE = "app:notify:invoice-created";
const channel = "email";
const data = { title: "News", body: "of today" };

/** People whose address cannot be looked up the next time. */
const unresolvableOnce = new Set<string>();
const { stack, send, member, logOf, mailsTo, transport, attemptsOf } = deliverySuite({
  jobs: "none",
  resolveEmail: async (userId) => {
    if (unresolvableOnce.delete(userId)) throw new Error("transient resolve failure");
    return mailAddressOf(userId);
  },
  features: [
    defineFeature("app", (r) => {
      r.requires({ features: ["delivery"] });
      r.notification({ name: "invoice-ready", renamedFrom: [FORMER_INVOICE] });
    }),
  ],
});

const request = (path: string, contentType: string, body: string) =>
  stack.app.request(path, { method: "POST", headers: { "content-type": contentType }, body });
const postForm = (body: string, query = "") =>
  request(`${DELIVERY_UNSUBSCRIBE_PATH}${query}`, "application/x-www-form-urlencoded", body);
const postJson = (path: string, token: string) =>
  request(path, "application/json", JSON.stringify({ token }));

/** The ways a token reaches the unsubscribe route. */
const openPage = (token: string) =>
  stack.app.request(`${DELIVERY_UNSUBSCRIBE_PATH}?token=${encodeURIComponent(token)}`);
const submitPage = (token: string) => postForm(`token=${encodeURIComponent(token)}`);
// RFC 8058: the token in the query, a fixed body.
const oneClick = (token: string) => postForm("List-Unsubscribe=One-Click", `?token=${token}`);
const sendJson = (token: string) => postJson(DELIVERY_UNSUBSCRIBE_PATH, token);
// The "Undo" button: only ever in the body.
const undo = (token: string) => postJson(DELIVERY_RESUBSCRIBE_PATH, token);

const errorCode = async (answer: Response) =>
  ((await answer.json()) as { error?: { code?: string } }).error?.code;

/** Unsubscribes; the undo token is the hidden field of the "Undo" form on the page that follows. */
async function unsubscribe(token: string): Promise<string> {
  const answer = await submitPage(token);
  expect(answer.status).toBe(200);
  const page = await answer.text();
  expect(page).toContain("unsubscribed");
  const undoToken = /<input type="hidden" name="token" value="([^"]+)">/.exec(page)?.[1];
  if (undoToken === undefined) throw new Error("the page carries no undo token");
  return undoToken;
}

const HOUR = 3600;
/** The same token, issued `hoursAgo` and valid for `lifetime` hours. */
function reissued(token: string, hoursAgo: number, lifetime?: number): Promise<string> {
  const issuedAt = Math.floor(Date.now() / 1000) - hoursAgo * HOUR;
  const jwt = new jose.SignJWT({ ...jose.decodeJwt(token) })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt(issuedAt);
  if (lifetime !== undefined) jwt.setExpirationTime(issuedAt + lifetime * HOUR);
  return jwt.sign(new TextEncoder().encode(UNSUBSCRIBE_SECRET));
}

const userToken = ({ id: userId, tenantId }: Account) =>
  signUnsubscribeToken({ userId, tenantId, notificationType: NEWS, channel }, UNSUBSCRIBE_SECRET);
const tokenFor = (tenantId: TenantId, address: string, secret = UNSUBSCRIBE_SECRET) =>
  signAddressUnsubscribeToken({ tenantId, address, notificationType: NEWS, channel }, secret);
const addressToken = ({ id, tenantId }: Account) => tokenFor(tenantId, mailAddressOf(id));

/** What is stored for the person: the preference of their account and opt-outs of the tenant. */
async function storedFor({ id: userId, tenantId }: Account) {
  const preferences = await selectMany<{ enabled: boolean }>(
    stack.db,
    notificationPreferencesTable,
    { tenantId, userId, notificationType: NEWS, channel },
  );
  const optOuts = await selectMany(stack.db, notificationAddressOptOutsTable, {
    tenantId,
    notificationType: NEWS,
    channel,
  });
  return { enabled: preferences.map((row) => row.enabled), addresses: optOuts.length };
}
type Stored = { enabled: boolean[]; addresses: number };
const NOTHING: Stored = { enabled: [], addresses: 0 };

type Kind = [
  name: string,
  tokenOf: (person: Account) => Promise<string>,
  optedOut: Stored,
  undone: Stored,
];
const KINDS: Kind[] = [
  ["account", userToken, { enabled: [false], addresses: 0 }, { enabled: [true], addresses: 0 }],
  ["address", addressToken, { enabled: [], addresses: 1 }, NOTHING],
];

describe("unsubscribe links", () => {
  test("opening the link asks for confirmation and stores nothing", async () => {
    const person = await member();
    const answer = await openPage(await userToken(person));
    expect(answer.status).toBe(200);
    const page = await answer.text();
    expect(page).toContain("<form");
    expect(page).toContain('method="post"');
    expect(await storedFor(person)).toEqual(NOTHING);
  });

  describe.each(KINDS)("of an %s", (_kind, tokenOf, optedOut, undone) => {
    test.each([
      ["the form of the page", submitPage],
      ["one click in the mail program", oneClick],
      ["JSON", sendJson],
    ])("%s unsubscribes", async (_title, post) => {
      const person = await member();
      expect((await post(await tokenOf(person))).status).toBe(200);
      expect(await storedFor(person)).toEqual(optedOut);
    });

    test("three clicks at once, and one more later, store one opt-out", async () => {
      const person = await member();
      const token = await tokenOf(person);
      const answers = await Promise.all([submitPage(token), submitPage(token), submitPage(token)]);
      expect(answers.map(({ status }) => status)).toEqual([200, 200, 200]);
      expect((await submitPage(token)).status).toBe(200);
      expect(await storedFor(person)).toEqual(optedOut);
    });

    // The second round runs on a new stream: undoing an address opt-out deletes the first one.
    test("undo restores the state before, as often as it is asked for", async () => {
      const person = await member();
      const token = await tokenOf(person);
      for (const _round of [1, 2]) {
        const undoToken = await unsubscribe(token);
        expect(await storedFor(person)).toEqual(optedOut);
        for (const _click of [1, 2]) {
          const answer = await undo(undoToken);
          expect(answer.status).toBe(200);
          expect(await answer.json()).toMatchObject({ isSuccess: true });
          expect(await storedFor(person)).toEqual(undone);
        }
      }
    });

    test("only a valid undo token in the body undoes", async () => {
      const person = await member();
      const token = await tokenOf(person);
      const undoToken = await unsubscribe(token);
      const inQuery = await stack.app.request(`${DELIVERY_RESUBSCRIBE_PATH}?token=${undoToken}`, {
        method: "POST",
      });
      expect(inQuery.status).toBe(400);
      for (const refused of ["invalid-jwt-token", token, await reissued(undoToken, 2, 1)]) {
        const answer = await undo(refused);
        expect(answer.status).toBe(400);
        expect(await errorCode(answer)).toBe("unsubscribe_token_invalid");
      }
      expect(await storedFor(person)).toEqual(optedOut);
    });

    test("the undo token cannot unsubscribe", async () => {
      const person = await member();
      const undoToken = await unsubscribe(await tokenOf(person));
      await undo(undoToken);
      for (const post of [openPage, submitPage, oneClick, sendJson]) {
        expect((await post(undoToken)).status).toBe(400);
      }
      expect(await storedFor(person)).toEqual(undone);
    });
  });

  test("a link carries no expiry and still works after 30 days", async () => {
    const person = await member();
    const token = await userToken(person);
    expect(jose.decodeJwt(token).exp).toBeUndefined();
    expect((await oneClick(await reissued(token, 30 * 24))).status).toBe(200);
    expect((await storedFor(person)).enabled).toEqual([false]);
  });

  const wrongIssuer = ({ id, tenantId }: Account) =>
    new jose.SignJWT({ tenantId, notificationType: NEWS, channel })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(id)
      .setIssuer("not-kumiko:unsubscribe")
      .setIssuedAt()
      .sign(new TextEncoder().encode(UNSUBSCRIBE_SECRET));
  test.each<[string, (person: Account) => string | Promise<string>]>([
    ["no token at all", () => "invalid-jwt-token"],
    ["expired", async (person) => reissued(await userToken(person), 10 * 365 * 24, 1)],
    ["of another issuer", wrongIssuer],
    ["a session token", (person) => stack.jwt.sign(person)],
    [
      "signed with another secret",
      ({ tenantId }) => tokenFor(tenantId, "a@test.com", "not-the-real-secret-32-characters!!"),
    ],
  ])("a token that is %s is refused in the form of the request", async (_title, tokenOf) => {
    const person = await member();
    const token = await tokenOf(person);
    for (const post of [openPage, submitPage]) {
      const answer = await post(token);
      expect(answer.status).toBe(400);
      expect(answer.headers.get("content-type")).toContain("text/html");
      const page = await answer.text();
      expect(page).toContain("<title>Link no longer valid</title>");
      // Neither the form again nor the words of the JWT library.
      expect(page).not.toMatch(/<form|signature verification failed|claim/);
    }
    for (const post of [oneClick, sendJson]) {
      const answer = await post(token);
      expect(answer.status).toBe(400);
      expect(answer.headers.get("content-type")).toContain("application/json");
      expect(await errorCode(answer)).toBe("unsubscribe_token_invalid");
    }
    expect(await storedFor(person)).toEqual(NOTHING);
  });

  test.each(["GET", "POST"])("%s without a token is refused", async (method) => {
    expect((await stack.app.request(DELIVERY_UNSUBSCRIBE_PATH, { method })).status).toBe(400);
  });

  test.each([
    ["unsubscribeAddress", { addressHash: "x".repeat(32) }],
    ["resubscribeAddress", { addressHash: "x".repeat(32) }],
    ["unsubscribeUser", {}],
    ["resubscribeUser", {}],
  ] as const)("nobody calls %s without a link", async (handler, target) => {
    const person = await member();
    const { code } = await stack.http.writeErr(
      DeliveryHandlers[handler],
      {
        ...("addressHash" in target ? target : { userId: person.id }),
        notificationType: NEWS,
        channel,
      },
      colleagueOf(person, ["Member"]),
    );
    expect(code).toBe("access_denied");
    expect(await storedFor(person)).toEqual(NOTHING);
  });
});

describe("opt-out of an address", () => {
  const reader = "reader@test.com";
  const toReader = { route: { email: reader }, data };

  test("stops this notification in this tenant, unless it is critical", async () => {
    const tenantId = await storedTenant(stack);
    const elsewhere = await storedTenant(stack);
    await send(tenantId, NEWS, toReader);
    expect(await logOf(tenantId)).toEqual(["email sent"]);
    // Trimmed and in lower case before it is hashed.
    await unsubscribe(await tokenFor(tenantId, `  ${reader.toUpperCase()}  `));

    await send(tenantId, NEWS, toReader);
    expect(await logOf(tenantId)).toEqual(["email sent", "email skipped:unsubscribed"]);
    const [skipped] = await attemptsWith(tenantId, "unsubscribed");
    expect(skipped?.recipientAddress).toBeNull();

    await send(tenantId, "app:notify:other", toReader);
    expect(await logOf(tenantId, { notificationType: "app:notify:other" })).toEqual(["email sent"]);
    await send(elsewhere, NEWS, toReader);
    expect(await logOf(elsewhere)).toEqual(["email sent"]);
    await send(tenantId, NEWS, { ...toReader, priority: "critical" });
    expect(await logOf(tenantId, { priority: "critical" })).toEqual(["email sent"]);
  });

  test("also holds for the account with this address, on this channel only", async () => {
    const person = await member();
    const other = await member(undefined, { tenantId: person.tenantId });
    await unsubscribe(await addressToken(person));
    await send(person.tenantId, NEWS, { to: [person.id, other.id], data });
    expect(mailsTo(person)).toEqual([]);
    expect(mailsTo(other)).toHaveLength(1);
    expect(await logOf(person.tenantId, { recipientId: person.id })).toEqual([
      "email skipped:unsubscribed",
      "inApp sent",
    ]);
    const [skipped] = await attemptsOf(person, NEWS);
    expect(skipped?.recipientAddress ?? "").not.toContain(mailAddressOf(person.id));
    await send(person.tenantId, NEWS, { to: person.id, data, priority: "critical" });
    expect(mailsTo(person)).toHaveLength(1);
  });

  test("is still checked when the first lookup of the address fails", async () => {
    const person = await member();
    await unsubscribe(await addressToken(person));
    unresolvableOnce.add(person.id);
    await send(person.tenantId, NEWS, { to: person.id, data });
    expect(unresolvableOnce.has(person.id)).toBe(false);
    expect(mailsTo(person)).toEqual([]);
    expect(await logOf(person.tenantId, { channel })).toEqual(["email skipped:unsubscribed"]);
  });

  test("the link carries the hash of the address, never the address", async () => {
    const link = jose.decodeJwt(await tokenFor(await storedTenant(stack), reader));
    expect(link["kind"]).toBe("address");
    expect(typeof link["addressHash"]).toBe("string");
    expect(JSON.stringify(link)).not.toContain(reader);
  });

  test("the last possible undo is a conflict, the opt-out stays", async () => {
    const person = await member();
    const { tenantId } = person;
    const addressHash = hashOf(mailAddressOf(person.id));
    const id = addressOptOutAggregateIdForTests(
      tenantId,
      addressHash,
      NEWS,
      channel,
      MAX_ADDRESS_OPT_OUT_GENERATIONS_FOR_TESTS - 1,
    );
    const optOuts = createEventStoreExecutor(
      notificationAddressOptOutsTable,
      notificationAddressOptOutEntity,
      { entityName: "notification-address-opt-out" },
    );
    const optOut = { id, addressHash, notificationType: NEWS, channel };
    expectSuccess(await optOuts.create(optOut, adminOf(person), tenantDbOf(tenantId)));

    const token = await addressToken(person);
    const answer = await undo(await unsubscribe(token));
    expect(answer.status).toBe(409);
    expect(await errorCode(answer)).toBe(DeliveryErrors.resubscribeLimitReached);
    await unsubscribe(token);
    expect((await storedFor(person)).addresses).toBe(1);
  });
});

const tenantDbOf = (tenantId: TenantId) => createTenantDb({ db: stack.db, tenantId });
const attemptsWith = (tenantId: TenantId, error: string) =>
  selectMany<AttemptRow>(stack.db, deliveryAttemptsTable, { tenantId, error });

function hashOf(address: string): string {
  const hash = hashUnsubscribeAddress(address);
  if (hash === undefined) throw new Error("no blind-index key configured");
  return hash;
}

describe("a renamed notification", () => {
  const choose = (person: Account, notificationType: string, enabled: boolean) =>
    stack.http.writeOk<Row>(
      DeliveryHandlers.setPreference,
      { notificationType, channel, enabled },
      person,
    );
  /** The preference as it was stored before the rename. */
  const chosenBefore = async (person: Account, enabled: boolean) => {
    const { id: userId, tenantId } = person;
    const row = { tenantId, userId, notificationType: FORMER_INVOICE, channel, enabled };
    expectSuccess(await upsertPreference(tenantDbOf(tenantId), person, row));
  };
  const reported = async (person: Account) => {
    const { rows } = await stack.http.queryOk<{ rows: Row[] }>(
      DeliveryQueries.preferences,
      {},
      person,
    );
    return rows
      .filter((row) => row["channel"] === channel)
      .map((row) => [row["notificationType"], row["enabled"]]);
  };

  test("declares its former name", () => {
    const declared = stack.registry.getAllNotifications().get(INVOICE);
    expect(declared?.renamedFrom).toEqual([FORMER_INVOICE]);
  });

  test("a preference under the former name counts and is reported under the new", async () => {
    const person = await member();
    await chosenBefore(person, false);
    expect(await reported(person)).toEqual([[INVOICE, false]]);
    await send(person.tenantId, INVOICE, { to: person.id, data });
    expect(mailsTo(person)).toEqual([]);

    await choose(person, INVOICE, true);
    expect(await reported(person)).toEqual([[INVOICE, true]]);
    await send(person.tenantId, INVOICE, { to: person.id, data });
    expect(mailsTo(person)).toHaveLength(1);
  });

  test("a preference set with the former name is stored under the new", async () => {
    const person = await member();
    expect(await choose(person, FORMER_INVOICE, false)).toMatchObject({
      notificationType: INVOICE,
    });
    expect(await reported(person)).toEqual([[INVOICE, false]]);
  });

  test("an address opt-out under the former name holds until it is undone", async () => {
    const person = await member();
    const { tenantId } = person;
    const address = "renamed@test.com";
    const addressHash = hashOf(address);
    const optOut = { tenantId, addressHash, notificationType: FORMER_INVOICE, channel };
    expectSuccess(await upsertAddressOptOut(tenantDbOf(tenantId), person, optOut));
    const mailsAfterSend = async () => {
      await send(tenantId, INVOICE, { route: { email: address }, data });
      return transport.sent.filter((mail) => mail.to === address).length;
    };
    expect(await mailsAfterSend()).toBe(0);
    expectSuccess(
      await stack.dispatcher.write(
        DeliveryHandlers.resubscribeAddress,
        { addressHash, notificationType: INVOICE, channel },
        createSystemUser(tenantId, ["SystemAdmin"]),
      ),
    );
    expect(await mailsAfterSend()).toBe(1);
  });
});

test("without a blind-index key no link for an address is signed", async () => {
  const tenantId = await storedTenant(stack);
  resetBlindIndexKeyForTests();
  try {
    await expect(tokenFor(tenantId, "a@test.com")).rejects.toThrow(/blind-index key/);
  } finally {
    configureStageBlindIndexKey();
  }
});
