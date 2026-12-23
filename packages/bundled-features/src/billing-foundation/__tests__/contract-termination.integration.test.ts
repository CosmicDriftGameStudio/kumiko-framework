// § 312k: what follows from a declaration, public through /api/write or from the account.

import { describe, expect, test } from "bun:test";
import { inspect } from "node:util";
import {
  configuredPiiSubjectKms,
  PII_CIPHERTEXT_PREFIX,
} from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { expectSuccess, outcomeOf, writtenAt } from "@cosmicdrift/kumiko-testing/helpers";
import { SubscriptionFoundationHandlers } from "../web/constants.ts";
import {
  ACCOUNT_TERMINATION,
  CONTRACT_END_ROW,
  DECLARANT,
  DECLARATION,
  NOW,
  newEmail,
  newIp,
  normalizedReceipt,
  REVOKE_LINK_PARAGRAPH,
  terminationSuite,
} from "./termination-stack.ts";

const { terminateContract, recordContractTermination, requestContractTermination } =
  SubscriptionFoundationHandlers;
const STALE = { currentPeriodEnd: "2026-10-01T00:00:00Z" };
const EXTRAORDINARY = { terminationKind: "extraordinary", reason: "reason-needle-4711" };

const shop = terminationSuite();
const shopForBilling = terminationSuite({ catalog: { purchaseRoles: ["Billing"] } });
const { stack, cancelled, declare, mailsTo, operatorMails } = shop;

type Subscriber = Awaited<ReturnType<typeof shop.subscriber>>;
const atPeriodEnd = ({ subscriptionId }: Subscriber) => [
  { providerSubscriptionId: subscriptionId, when: "period-end" },
];
const immediately = ({ subscriptionId }: Subscriber) => [
  { providerSubscriptionId: subscriptionId, when: "immediately" },
];
const receiptFor = (email: string) => {
  const [receipt, ...more] = mailsTo(email);
  expect(more).toEqual([]);
  if (!receipt) throw new Error(`no receipt for ${email}`);
  return receipt;
};

describe("a public declaration", () => {
  test("for the admin's address cancels at period end and is receipted", async () => {
    const admin = await shop.subscriber();
    const { requestId } = await declare({ email: admin.email });

    expect(cancelled).toEqual(atPeriodEnd(admin));
    expect((await admin.requested()).map(({ payload }) => payload)).toEqual([
      {
        requestId,
        declarationType: "termination",
        terminationKind: "ordinary",
        channel: "public",
        receivedAtIso: NOW.toString(),
        effectiveAtIso: expect.stringContaining("2026-11-02"),
        providerCancel: "period-end",
      },
    ]);
    const { html } = receiptFor(admin.email);
    expect(html).not.toContain(DECLARANT);
    expect(html).toContain(requestId);
    expect(html).toMatch(/Hallo,[\s\S]*wir bestätigen/);
    expect(html).toContain("Vertragsende: 2. November 2026");
    expect(html).toMatch(CONTRACT_END_ROW);
    expect(operatorMails()).toEqual([]);
  });

  test("looks the same to an unknown and an ambiguous address as to a matched one", async () => {
    const admin = await shop.subscriber();
    const tenants = [crypto.randomUUID(), crypto.randomUUID()];
    const ofTwo = await shop.subscriber({ tenants });
    const matched = await declare({ email: admin.email });
    const matchedMail = receiptFor(admin.email);
    expect(matchedMail.html).toMatch(REVOKE_LINK_PARAGRAPH);
    const expected = normalizedReceipt(matchedMail.html, matched, admin.email);

    const unknownEmail = newEmail();
    const requestIds: string[] = [];
    for (const [email, matchResult] of [
      [unknownEmail, "none"],
      [ofTwo.email, "ambiguous"],
    ] as const) {
      const receipt = await declare({ email });
      const { requestId, receivedAtIso } = receipt;
      expect(Object.keys(receipt).sort()).toEqual(Object.keys(matched).sort());
      const mail = receiptFor(email);
      expect(mail.subject).toBe(matchedMail.subject);
      expect(mail.html).not.toContain("zuruecknehmen");
      expect(mail.html).not.toContain("Vertragsende");
      expect(normalizedReceipt(mail.html, receipt, email)).toBe(expected);
      expect((await shop.unmatched(requestId)).map(({ payload }) => payload)).toEqual([
        {
          requestId,
          declarationType: "termination",
          terminationKind: "ordinary",
          channel: "public",
          receivedAtIso,
          matchResult,
        },
      ]);
      requestIds.push(requestId);
    }

    expect(cancelled).toEqual(atPeriodEnd(admin));
    expect(operatorMails()).toHaveLength(2);
    for (const [index, requestId] of requestIds.entries()) {
      expect(operatorMails()[index]?.html).toContain(requestId);
      expect(operatorMails()[index]?.html).toContain(DECLARANT);
    }
  });

  test("of a member who may not buy is treated as unmatched", async () => {
    const member = await shop.subscriber({ roles: ["User"] });
    await declare({ email: member.email });
    expect(cancelled).toEqual([]);
    expect(operatorMails()).toHaveLength(1);
  });

  test("is answered without waiting for the provider", async () => {
    const admin = await shop.subscriber();
    const hold = shop.holdNextCancel();
    const answer = shop.requestTermination({ email: admin.email });
    const answered = answer.then(() => "answered");
    const reached = hold.reached.then(() => "at the provider");
    expect(await outcomeOf(await shop.requestTermination({ email: newEmail() }))).toBe("200");

    // An answer that waits for the provider would tell a match from a miss by its time.
    const first = await Promise.race([answered, reached]);
    hold.release();
    expect(first).toBe("answered");
    expect(await outcomeOf(await answer)).toBe("200");
    await stack.drainJobs();
    expect(await reached).toBe("at the provider");
    expect(cancelled).toEqual(atPeriodEnd(admin));
  });

  test("of withdrawal goes to the operator, never to the provider", async () => {
    const admin = await shop.subscriber();
    const { requestId } = await declare({ email: admin.email, declarationType: "withdrawal" });

    expect(cancelled).toEqual([]);
    expect((await admin.requested())[0]?.payload).toMatchObject({
      requestId,
      declarationType: "withdrawal",
      providerCancel: "none",
      effectiveAtIso: null,
    });
    receiptFor(admin.email);
    expect(operatorMails()).toHaveLength(1);
    expect(operatorMails()[0]?.html).toContain(DECLARANT);
    expect(operatorMails()[0]?.html).toContain(admin.email);
  });

  test("is recorded and reported to the operator when the provider fails", async () => {
    const admin = await shop.subscriber();
    shop.failing.add("cancel");
    await declare({ email: admin.email });

    const [requested] = await admin.requested();
    expect(requested?.payload).toMatchObject({ providerCancel: "none", effectiveAtIso: null });
    receiptFor(admin.email);
    expect(operatorMails()).toHaveLength(1);
  });

  test.each([
    ["an extraordinary termination", EXTRAORDINARY, {}],
    ["a period that ended before the receipt", {}, STALE],
  ])("names no contract end for %s", async (_case, declaration, subscription) => {
    const admin = await shop.subscriber({}, subscription);
    await declare({ email: admin.email, ...declaration });
    const { html } = receiptFor(admin.email);
    expect(html).not.toContain("Vertragsende");
    expect(html).not.toContain("1. Oktober 2026");
  });

  test("leaves name, address and reason out of the events", async () => {
    const admin = await shop.subscriber({ email: "pii-check@example.com" });
    await declare({ email: admin.email, ...EXTRAORDINARY });
    await declare({ email: "pii-unknown@example.com", ...EXTRAORDINARY });

    const stored = await selectMany(stack.db, eventsTable, {});
    const everything = stored.map((event) => inspect(event, { depth: null })).join("\n");
    expect(everything).toContain("contract-termination-requested");
    expect(everything).toContain("contract-termination-unmatched");
    expect(everything).not.toContain(DECLARANT);
    expect(everything).not.toContain(EXTRAORDINARY.reason);
    expect(everything).not.toContain("pii-check@");
    expect(everything).not.toContain("pii-unknown@");
  });

  test("is refused to a signed-in caller", async () => {
    const admin = await shop.buyer();
    const payload = { ...DECLARATION, email: admin.email, locale: "de" };
    expect((await admin.refusal(requestContractTermination, payload)).httpStatus).toBe(403);
  });

  test("follows the purchase roles of the catalog", async () => {
    const billing = await shopForBilling.subscriber({ roles: ["Billing"] });
    const tenantAdmin = await shopForBilling.subscriber();
    await shopForBilling.declare({ email: billing.email });
    await shopForBilling.declare({ email: tenantAdmin.email });
    expect(shopForBilling.cancelled).toEqual(atPeriodEnd(billing));
  });
});

describe("limits of the public declaration", () => {
  const declareFourTimes = async (emails: readonly string[]) => {
    for (const email of emails) {
      expect(await outcomeOf(await shop.requestTermination({ email }))).toBe("200");
    }
  };
  const fourTimes = (email: string) => [email, email, email, email];

  test("the sixth from one address is refused, another address is not", async () => {
    const ip = newIp();
    for (const email of [newEmail(), newEmail(), newEmail(), newEmail(), newEmail()]) {
      expect(await outcomeOf(await shop.requestTermination({ email }, { ip }))).toBe("200");
    }
    const sixth = await shop.requestTermination({ email: newEmail() }, { ip });
    expect(await outcomeOf(sixth)).toBe("429 rate_limited");
    expect(await outcomeOf(await shop.requestTermination({ email: newEmail() }))).toBe("200");
  });

  test("a recipient gets three receipts a day; the operator hears of the fourth", async () => {
    const email = newEmail();
    await declareFourTimes(fourTimes(email));
    await stack.drainJobs();

    expect(mailsTo(email)).toHaveLength(3);
    expect(operatorMails()).toHaveLength(4);
    const withheld = operatorMails().filter(({ html }) =>
      html.includes("Keine Eingangsbestätigung"),
    );
    expect(withheld).toHaveLength(1);
  });

  test("a matched recipient is limited like an unmatched one", async () => {
    const { email } = await shop.subscriber();
    await declareFourTimes(fourTimes(email));
    await stack.drainJobs();
    expect(mailsTo(email)).toHaveLength(3);
  });

  test("case and plus tags do not make another recipient", async () => {
    const variants = ["Foo@Example.com", "foo@example.com", "FOO+news@EXAMPLE.COM"];
    await declareFourTimes([...variants, "foo@example.com"]);
    await stack.drainJobs();
    const received = shop.mails.map(({ to }) => to.toLowerCase().replace("+news", ""));
    expect(received.filter((to) => to === "foo@example.com")).toHaveLength(3);
  });

  test("the counter in Redis does not name the recipient", async () => {
    const email = "secretlocal@example.com";
    expect(await outcomeOf(await shop.requestTermination({ email }))).toBe("200");
    const { redis, keyPrefix } = stack.redis;
    const keys = await redis.keys(`${keyPrefix}kumiko:rl:termination-receipt:*`);
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.join("\n")).not.toMatch(/secretlocal|example\.com/i);
  });
});

test("free text of the declarant reaches the operator, never the receipt", async () => {
  const email = newEmail();
  await declare({
    email,
    terminationKind: "extraordinary",
    customerReference: "ref-needle-4711",
    contractReference: "contract-needle-4711",
    reason: "reason-needle-4711 http://evil.example",
  });
  expect(receiptFor(email).html).not.toMatch(
    /Zebra|ref-needle|contract-needle|reason-needle|evil\.example/,
  );
  const notices = operatorMails().map(({ html }) => html);
  expect(notices.join("\n")).toContain("reason-needle-4711");
  expect(notices.join("\n")).toContain("contract-needle-4711");
});

test("two runs recording one declaration cancel and record once", async () => {
  const admin = await shop.subscriber();
  const requestId = generateId();
  const payload = { requestId, ...ACCOUNT_TERMINATION, channel: "public", when: "period-end" };
  const record = () =>
    stack.dispatcher.write(recordContractTermination, payload, createSystemUser(admin.tenantId));

  // The first run stands at the provider, past its early check for an existing record; the second
  // waits for the lock the first one holds and then finds the record.
  const hold = shop.holdNextCancel();
  const first = record();
  await hold.reached;
  const second = record();
  hold.release();
  expectSuccess(await first);
  expectSuccess(await second);
  await stack.drainJobs();

  expect(cancelled).toEqual(atPeriodEnd(admin));
  expect(await admin.requested()).toHaveLength(1);
});

describe("a declaration from the account", () => {
  const WITHDRAWAL = { ...ACCOUNT_TERMINATION, declarationType: "withdrawal" };
  const terminate = async (admin: Subscriber, declaration = ACCOUNT_TERMINATION) => {
    const result = await admin.write(terminateContract, declaration);
    await stack.drainJobs();
    return result;
  };
  const subscriberSince = (days: number) =>
    writtenAt(NOW.subtract({ hours: 24 * days }), () => shop.subscriber());

  test("cancels at period end and is receipted to the caller", async () => {
    const admin = await shop.subscriber();
    expect(await terminate(admin)).toMatchObject({
      providerCancel: "period-end",
      effectiveAtIso: expect.stringContaining("2026-11-02"),
    });

    expect(cancelled).toEqual(atPeriodEnd(admin));
    expect((await admin.requested())[0]?.payload).toMatchObject({
      channel: "account",
      providerCancel: "period-end",
    });
    // The address is stored encrypted and has to arrive in clear.
    const { html, text } = receiptFor(admin.email);
    expect(html).not.toContain(PII_CIPHERTEXT_PREFIX);
    expect(text).not.toContain(PII_CIPHERTEXT_PREFIX);
    expect(html).toContain("Contract ends: November 2, 2026");
    expect(operatorMails()).toEqual([]);
  });

  test("names no contract end when the period ended before", async () => {
    const admin = await shop.subscriber({}, STALE);
    await terminate(admin);
    expect(receiptFor(admin.email).html).not.toContain("Contract ends");
  });

  test("of withdrawal cancels at once and tells the operator", async () => {
    const admin = await shop.subscriber();
    expect((await terminate(admin, WITHDRAWAL))["providerCancel"]).toBe("immediately");
    expect(cancelled).toEqual(immediately(admin));
    receiptFor(admin.email);
    expect(operatorMails()).toHaveLength(1);
  });

  test("of withdrawal still cancels at once after 13 days", async () => {
    const admin = await subscriberSince(13);
    expect((await terminate(admin, WITHDRAWAL))["providerCancel"]).toBe("immediately");
    expect(cancelled).toEqual(immediately(admin));
  });

  test("of withdrawal after 15 days cancels at period end and says so", async () => {
    const admin = await subscriberSince(15);
    expect(await terminate(admin, WITHDRAWAL)).toMatchObject({
      providerCancel: "period-end",
      effectiveAtIso: expect.stringContaining("2026-11-02"),
    });
    expect(cancelled).toEqual(atPeriodEnd(admin));
    expect(operatorMails()).toHaveLength(1);
    expect(operatorMails()[0]?.html).toContain("Withdrawal after the withdrawal period");
  });

  test("is refused without a purchase role", async () => {
    const member = await shop.subscriber({ roles: ["User"] });
    const refusal = await member.refusal(terminateContract, ACCOUNT_TERMINATION);
    expect(refusal.httpStatus).toBe(403);
    expect(cancelled).toEqual([]);
  });

  test("fails for an account whose key was erased, without any mail", async () => {
    const { user, refusal } = await shop.subscriber();
    await configuredPiiSubjectKms()?.eraseKey(
      { kind: "user", userId: user.id },
      { requestId: "contract-termination", userId: user.id, eraseReason: "test" },
    );
    await refusal(terminateContract, ACCOUNT_TERMINATION);
    await stack.drainJobs();
    expect(shop.mails).toEqual([]);
  });
});
