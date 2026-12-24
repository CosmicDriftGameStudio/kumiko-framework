// With encrypted personal data the address of a recipient is ciphertext in the user table, the
// stored event and the log. The mail still reaches the plain address, until the key is erased.

import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  isPiiCiphertext,
  PII_ERASED_SENTINEL,
} from "@cosmicdrift/kumiko-framework/crypto";
import { fetchOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { resetPiiSubjectKmsForTests, storedEvents } from "@cosmicdrift/kumiko-testing/helpers";
import type { Account } from "../../__tests__/account-stage.ts";
import { TenantQueries } from "../../tenant/web/constants.ts";
import { userTable } from "../../user/schema/user.ts";
import { DELIVERY_ATTEMPT_EVENT, DeliveryQueries } from "../constants.ts";
import { deliveryAttemptsTable } from "../tables.ts";
import { type AttemptRow, adminOf, DEADLINE, deliverySuite } from "./delivery-stage.ts";

const { stack, send, member, transport, attemptsOf } = deliverySuite({
  jobs: "none",
  service: () => ({ tenantUserIdsQuery: TenantQueries.resolveUserIds }),
  resolveEmail: storedEmail,
});

/** The raw column, exactly like an app that reads user.email directly. */
async function storedEmail(id: string): Promise<string> {
  const row = await fetchOne<{ email: string }>(stack.db, userTable, { id });
  if (row === undefined) throw new Error(`no user ${id}`);
  return row.email;
}

let kms: InMemoryKmsAdapter;
beforeEach(() => {
  kms = new InMemoryKmsAdapter();
  configurePiiSubjectKms(kms);
  transport.sent.length = 0;
});
afterEach(resetPiiSubjectKmsForTests);

const erase = (userId: string) => kms.eraseKey({ kind: "user", userId });
const mailedTo = () => transport.sent.map(({ to }) => to).sort();
const data = { title: "Ping", body: "Du wurdest angepingt" };

async function twoMembers() {
  const one = await member();
  const two = await member(undefined, { tenantId: one.tenantId });
  return { one, two };
}

test.each<[string, (one: Account, two: Account) => Parameters<typeof send>[2], both: boolean]>([
  ["one person", (one) => ({ to: one.id, data }), false],
  ["a list of people", (one, two) => ({ to: [one.id, two.id], data }), true],
  ["the whole tenant", (one) => ({ to: { tenant: one.tenantId }, data }), true],
])("a notification to %s reaches the plain addresses", async (_name, messageTo, both) => {
  const { one, two } = await twoMembers();
  const stored = [await storedEmail(one.id), await storedEmail(two.id)];
  expect(stored.map(isPiiCiphertext)).toEqual([true, true]);
  await send(one.tenantId, DEADLINE, messageTo(one, two));
  expect(mailedTo()).toEqual((both ? [one.email, two.email] : [one.email]).sort());
});

test("a person whose key is erased is skipped, the others still get the mail", async () => {
  const { one, two } = await twoMembers();
  await erase(one.id);
  await send(one.tenantId, DEADLINE, { to: { tenant: one.tenantId }, data });
  expect(mailedTo()).toEqual([two.email]);
  expect(await attemptsOf(one)).toMatchObject([{ status: "skipped", error: "no_address" }]);
});

test("event and log keep the address under the key of its recipient only", async () => {
  const person = await member();
  const { tenantId } = person;
  // Somebody without an account, such as the recipient of a share link.
  const guest = { id: `share-token-${crypto.randomUUID()}`, email: "share-recipient@test.com" };
  await send(tenantId, DEADLINE, { to: person.id, data });
  await send(tenantId, DEADLINE, { route: { email: guest.email }, recipientId: guest.id, data });
  expect(mailedTo()).toEqual([person.email, guest.email]);

  const events = await storedEvents(stack.db, { tenantId, type: DELIVERY_ATTEMPT_EVENT });
  const payloads = events.map(({ payload }) => payload);
  const rows = await selectMany<AttemptRow>(stack.db, deliveryAttemptsTable, { tenantId });
  for (const { id, email } of [person, guest]) {
    const sent = { recipientId: id, channel: "email", status: "sent" };
    for (const stored of [payloads, rows]) {
      const ciphertext = expect.stringContaining(`user:${id}`);
      expect(stored).toContainEqual(
        expect.objectContaining({ ...sent, recipientAddress: ciphertext }),
      );
      expect(JSON.stringify(stored)).not.toContain(email);
    }
  }
  const addresses = [...payloads, ...rows]
    .filter(({ channel }) => channel === "email")
    .map(({ recipientAddress }) => isPiiCiphertext(recipientAddress));
  expect(new Set(addresses)).toEqual(new Set([true]));

  const shownRecipients = async () => {
    type Log = { rows: { recipientId: string; recipient: string }[] };
    const filter = { channel: "email" };
    const log = await stack.http.queryOk<Log>(DeliveryQueries.log, filter, adminOf(person));
    return Object.fromEntries(log.rows.map((row) => [row.recipientId, row.recipient]));
  };
  const masked = { [person.id]: "m***@example.com", [guest.id]: "s***@test.com" };
  expect(await shownRecipients()).toEqual(masked);
  await erase(guest.id);
  expect(await shownRecipients()).toEqual({ ...masked, [guest.id]: PII_ERASED_SENTINEL });
  await erase(person.id);
  expect(await shownRecipients()).toEqual({
    [person.id]: PII_ERASED_SENTINEL,
    [guest.id]: PII_ERASED_SENTINEL,
  });
});
