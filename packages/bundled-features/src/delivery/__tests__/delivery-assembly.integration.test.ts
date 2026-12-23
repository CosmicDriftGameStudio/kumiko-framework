// The pieces of the delivery admin together: the sender of a Verwaltung in real mails, the proof on
// direct sending, the substitute title in the app list, and who shows up in the absence forms.

import { beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  type SessionUser,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { localeDe } from "@cosmicdrift/kumiko-locale-de";
import { outcomeOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { Account } from "../../__tests__/account-stage.ts";
import { InAppQueries } from "../../channel-in-app/constants.ts";
import { DeliveryHandlers, DeliveryQueries } from "../constants.ts";
import { openProofContent } from "../proofs.ts";
import { SenderConfigKeys } from "../sender-settings.ts";
import { deliveryProofsTable } from "../tables.ts";
import { adminOf, DEADLINE, deliverySuite, enterAbsence, LOGIN, notice } from "./delivery-stage.ts";

const PROVEN = "assembly:notify:proven";
const probe = defineFeature("assembly", (r) => {
  r.requires({ features: ["delivery"] });
  r.notification({
    name: "proven",
    catalog: notice("deadlines", 24, { channels: { email: "on" }, proof: {} }),
  });
});
const { stack, cipher, send, member, mailsTo } = deliverySuite({
  features: [localeDe(), probe],
  defaultLocale: "de",
});

beforeEach(() => {
  setSystemTime(new Date("2026-12-20T12:00:00Z"));
});

const sendMail = ({ id: to, tenantId }: Account, type: string, title = "Frist läuft ab") =>
  send(tenantId, type, { to, data: { title, body: "Bis Freitag" }, immediate: true });
const named = (displayName: string, colleague?: Account) =>
  member(undefined, { displayName, ...(colleague && { tenantId: colleague.tenantId }) });
const listFor = async <TRow>(user: SessionUser, query: string, input: object = {}) =>
  (await stack.http.queryOk<{ rows: readonly TRow[] }>(query, input, user)).rows;

describe("sender of a Verwaltung", () => {
  const { senderName, replyTo } = SenderConfigKeys;
  const setSender = async (as: SessionUser, key: string, value: string) =>
    outcomeOf(await stack.http.write("config:write:set", { key, value, scope: "tenant" }, as));
  const SENDER = { fromName: "Hausverwaltung Berger", replyTo: "post@berger.example" };
  async function nameSender(admin: SessionUser) {
    expect(await setSender(admin, senderName, SENDER.fromName)).toBe("200");
    expect(await setSender(admin, replyTo, SENDER.replyTo)).toBe("200");
  }

  test("a name with an @ or a line break is refused, a plain name is stored", async () => {
    const admin = userOfNewTenant();
    expect(await setSender(admin, senderName, "a@b.de")).toStartWith("4");
    expect(await setSender(admin, senderName, "Berger\nBcc: x")).toStartWith("4");
    expect(await setSender(admin, replyTo, "keine adresse")).toStartWith("4");
    await nameSender(admin);
  });

  test("is on its normal mails, not on security mails or those of another Verwaltung", async () => {
    const ben = await named("Ben Weber");
    const stranger = await named("Fritz Fremd");
    await nameSender(adminOf(ben));

    await sendMail(ben, DEADLINE);
    await sendMail(ben, LOGIN);
    await sendMail(stranger, DEADLINE);

    const senders = (person: Account) =>
      mailsTo(person).map((mail) => ({ fromName: mail.fromName, replyTo: mail.replyTo }));
    const ofTheApp = { fromName: undefined, replyTo: undefined };
    expect(senders(ben)).toEqual([SENDER, ofTheApp]);
    expect(senders(stranger)).toEqual([ofTheApp]);
  });

  test("the test mail goes only to the person who pressed the button", async () => {
    const ben = await named("Ben Weber");
    const chief = await member(undefined, { tenantId: ben.tenantId, roles: ["TenantAdmin"] });
    await nameSender(chief);

    await stack.http.writeOk(DeliveryHandlers.sendSenderTest, { to: ben.id }, chief);

    expect(mailsTo(ben)).toEqual([]);
    expect(mailsTo(chief)).toMatchObject([{ fromName: SENDER.fromName }]);
  });
});

test("a mail sent at once keeps its sealed text, readable only when opened", async () => {
  const ben = await named("Ben Weber");
  await sendMail(ben, PROVEN, "Mahnung Nr. 4711");

  const proofs = await selectMany<{ content: string }>(stack.db, deliveryProofsTable, {
    recipientId: ben.id,
  });

  expect(proofs).toHaveLength(1);
  const content = proofs[0]?.content ?? "";
  expect(content).not.toContain("Mahnung Nr. 4711");
  const opened = await openProofContent(content, { tenantId: ben.tenantId }, cipher);
  expect(JSON.stringify(opened)).toContain("Mahnung Nr. 4711");
});

test("the substitute gets the mail, and the app list names the absent person", async () => {
  const anna = await named("Anna Berger");
  const ben = await named("Ben Weber", anna);
  await enterAbsence(stack, anna, ben, "2026-12-20", "2026-12-31");

  await sendMail(anna, DEADLINE);

  expect(mailsTo(ben)).toHaveLength(1);
  const inbox = await listFor<{ title: string }>(ben, InAppQueries.inbox);
  expect(inbox.map(({ title }) => title)).toEqual([
    expect.stringContaining("Vertretung für Anna Berger"),
  ]);
});

describe("absences", () => {
  const optionsFor = async (user: SessionUser, input: object) =>
    (await listFor<{ value: string }>(user, DeliveryQueries.absenceOptions, input)).map(
      ({ value }) => value,
    );
  const namesFor = async (user: SessionUser) =>
    (await listFor<{ personName: string }>(user, DeliveryQueries.absences)).map(
      ({ personName }) => personName,
    );

  test("a leader reaches nobody of the platform, and another leader sees nothing", async () => {
    const anna = await named("Anna Berger");
    const ben = await named("Ben Weber", anna);
    const operator = await member(undefined, { tenantId: SYSTEM_TENANT_ID });
    const leader = adminOf(anna);
    await enterAbsence(stack, anna, ben, "2026-12-24", "2026-12-31");

    const people = await optionsFor(leader, { kind: "person" });
    expect(people.sort()).toEqual([anna.id, ben.id].sort());
    const substitute = { kind: "substitute", userId: anna.id };
    expect(await optionsFor(leader, substitute)).toEqual([ben.id]);

    const refused = await stack.http.writeErr(
      DeliveryHandlers.createAbsence,
      {
        userId: anna.id,
        substituteUserId: operator.id,
        startsOn: "2027-01-05",
        endsOn: "2027-01-06",
      },
      leader,
    );
    expect(refused.httpStatus).toBe(422);
    expect(await namesFor(leader)).toEqual(["Anna Berger"]);
    expect(await namesFor(userOfNewTenant())).toEqual([]);
  });

  test("a member does not learn who last represented somebody else", async () => {
    const anna = await named("Anna Berger");
    const ben = await named("Ben Weber", anna);
    const carl = await named("Carl Meier", anna);
    await enterAbsence(stack, anna, carl, "2026-12-24", "2026-12-31");
    const substitute = { kind: "substitute", userId: anna.id };

    // The last substitute comes first, for the leader only.
    expect(await optionsFor(adminOf(anna), substitute)).toEqual([carl.id, ben.id]);
    expect(await optionsFor(ben, substitute)).toEqual([ben.id, carl.id]);
  });

  test("a member among 200 foreign entries still sees their own", async () => {
    const ben = await named("Ben Weber");
    const carl = await named("Carl Meier", ben);
    const dora = await named("Dora Klein", ben);
    for (let entry = 0; entry < 200; entry += 1) {
      const day = Temporal.PlainDate.from("2027-01-01").add({ days: entry * 2 });
      await enterAbsence(stack, carl, dora, day.toString(), day.toString());
    }
    await enterAbsence(stack, ben, dora, "2026-12-24", "2026-12-31");

    expect(await namesFor(ben)).toEqual(["Ben Weber"]);
  });
});
