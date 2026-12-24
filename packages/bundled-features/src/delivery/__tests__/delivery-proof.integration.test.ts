// The proof of a mandatory mail: its text is sealed before the mail leaves, the page shows it to
// admins of its tenant only and says no more than the log knows, and the log finds the delivery.

import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import type { EnvelopeCipher } from "@cosmicdrift/kumiko-framework/secrets";
import { seedRows, subjectKeysForEachTest, updateRows } from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { storedTenant } from "../../__tests__/account-stage.ts";
import { createAuditFeature } from "../../audit/feature.ts";
import { AuditQueries } from "../../audit/web/constants.ts";
import { USER_STATUS, userTable } from "../../user/schema/user.ts";
import { DeliveryQueries } from "../constants.ts";
import { deliverySendJob } from "../jobs.ts";
import { openProofContent, storeProof } from "../proofs.ts";
import { deliveryAttemptsTable, deliveryProofsTable } from "../tables.ts";
import { PROOF_DETAIL_QUERY, type ProofNote } from "../web/proof-names.ts";
import {
  adminOf,
  categoryTexts,
  deliverySuite,
  mailAddressOf,
  notice,
  REPORT,
} from "./delivery-stage.ts";

type Row = Record<string, unknown>;
type Person = { readonly id: string; readonly tenantId: TenantId };
type Page = Row & { readonly subject: string; readonly text: string; readonly address?: string };
type LogRow = { readonly id: string; readonly notes: readonly ProofNote[] | null };

const PROVEN = "proof:notify:memo";

const provenFeature = defineFeature("proof", (r) => {
  r.requires({ features: ["delivery"] });
  r.translations(categoryTexts({ memos: ["Memos", "Memos with a proof."] }));
  r.notification({ name: "memo", catalog: notice("memos", 24, { proof: {} }) });
});

const NOW = Temporal.Now.instant();
const KEEP_UNTIL = NOW.add({ hours: 24 * 365 * 3 });
const someText = expect.stringMatching(/\S/);

const { stack, cipher, transport, member, notify, runSendJobs, jobContext, mailsTo, attemptsOf } =
  deliverySuite({
    features: [provenFeature, createAuditFeature()],
    delivery: {
      notificationLinkFor: ({ screenId, entityId }) => `https://app.test/${screenId}/${entityId}`,
      notificationSubjectFor: ({ entityId }) => (entityId === "7" ? "Loan 4" : undefined),
    },
  });

/** A logged mail to `person`, sent unless changed; answers with its id. */
async function logged(target: TestStack, person: Person, changes: Row = {}): Promise<string> {
  const id = crypto.randomUUID();
  const attempt = {
    id,
    tenantId: person.tenantId,
    notificationType: PROVEN,
    channel: "email",
    recipientId: person.id,
    recipientAddress: null,
    status: "sent",
    ...changes,
  };
  await seedRows(target.db, deliveryAttemptsTable, [attempt]);
  return id;
}

const keepText = (
  target: TestStack,
  { id: recipientId, tenantId }: Person,
  deliveryAttemptId: string,
  subject: string,
) =>
  storeProof(
    target.db,
    {
      tenantId,
      deliveryAttemptId,
      recipientId,
      notificationType: PROVEN,
      content: {
        subject,
        address: "stored@example.com",
        html: `<p>${subject}</p><p><a href="https://example.com/pay">Pay now</a></p>`,
      },
      keepUntil: KEEP_UNTIL,
    },
    undefined,
  );

const openPage = (target: TestStack, id: string, user: SessionUser) =>
  target.http.queryOk<Page>(PROOF_DETAIL_QUERY, { id }, user);

const proofsOf = (person: Person) =>
  selectMany<{ content: string }>(stack.db, deliveryProofsTable, { recipientId: person.id });

// Without subject keys the text is sealed with the cipher of the app; below it is under those keys.
describe("sealing the text", () => {
  /** A mail to a new person that waits for its send job. */
  async function queuedMail(title: string, type = PROVEN) {
    const person = await member();
    const jobs = await notify(person, { title }, { type });
    expect(jobs).toHaveLength(1);
    expect(await proofsOf(person)).toEqual([]);
    return { person, jobs };
  }

  test("happens before the mail leaves, and only the key opens it", async () => {
    const { person, jobs } = await queuedMail("Reminder 4711");
    await runSendJobs(person.tenantId, jobs);
    expect(mailsTo(person)).toHaveLength(1);

    const proofs = await proofsOf(person);
    expect(proofs).toHaveLength(1);
    const content = proofs[0]?.content ?? "";
    expect(content).not.toContain("Reminder 4711");
    const { tenantId } = person;
    expect(await openProofContent(content, { tenantId }, cipher)).toMatchObject({
      subject: "Reminder 4711",
      address: mailAddressOf(person.id),
      text: expect.stringContaining("Reminder 4711"),
    });
    expect(await openProofContent(content, { tenantId }, undefined)).toBeNull();
  });

  test("happens once although the job runs again after the mail failed", async () => {
    const { person, jobs } = await queuedMail("Second try");
    transport.failNext = { message: "provider down" };
    await expect(runSendJobs(person.tenantId, jobs)).rejects.toThrow();
    expect(await proofsOf(person)).toHaveLength(1);
    expect(mailsTo(person)).toEqual([]);

    await runSendJobs(person.tenantId, jobs);
    expect(await proofsOf(person)).toHaveLength(1);
    expect(mailsTo(person)).toHaveLength(1);
  });

  test("stops the mail when it fails, and the attempt is logged as failed", async () => {
    const { person, jobs } = await queuedMail("Not without a proof");
    const broken: EnvelopeCipher = Object.assign(Object.create(cipher), {
      encrypt: () => {
        throw new Error("key store unavailable");
      },
    });
    const context = { ...jobContext(person.tenantId, { cipher: broken }), finalAttempt: true };
    await expect(deliverySendJob(jobs[0] ?? {}, context)).rejects.toThrow();
    expect(mailsTo(person)).toEqual([]);
    expect(await proofsOf(person)).toEqual([]);
    expect(await attemptsOf(person, PROVEN)).toMatchObject([{ status: "failed" }]);
  });

  test("is left out for a kind of message without a proof", async () => {
    const { person, jobs } = await queuedMail("No proof", REPORT);
    await runSendJobs(person.tenantId, jobs);
    expect(mailsTo(person)).toHaveLength(1);
    expect(await proofsOf(person)).toEqual([]);
  });
});

describe("the page of a delivery", () => {
  subjectKeysForEachTest();
  /** Exactly these fields of the page; others may be there. */
  async function expectPage(id: string, person: Person, expected: Row): Promise<Page> {
    const shown = await openPage(stack, id, adminOf(person));
    const fields = Object.entries(shown).filter(([field]) => field in expected);
    expect(Object.fromEntries(fields)).toEqual(expected);
    return shown;
  }

  test("shows person, plain text, stages and record, never that the mail was read", async () => {
    const anna = await member(undefined, { displayName: "Anna Berger" });
    const target = { targetScreenId: "loan", targetEntityId: "7" };
    const id = await logged(stack, anna, { confirmed: true, ...target });
    await keepText(stack, anna, id, "Reminder 4711");
    const { text } = await expectPage(id, anna, {
      typeLabel: someText,
      recipientLabel: "Anna Berger",
      whenText: someText,
      asOfText: someText,
      hasContent: true,
      subject: "Reminder 4711",
      hasAddress: true,
      address: "stored@example.com",
      wasSent: true,
      stepSent: { key: "delivery.proof.sent.yes" },
      stepAccepted: { key: "delivery.proof.accepted.yes" },
      stepBounced: { key: "delivery.proof.bounced.no" },
      notReadNote: { key: "delivery.proof.notRead" },
      keepNote: { key: "delivery.proof.keep.until", params: { date: someText } },
      nextStepNote: null,
      hasSubject: true,
      subjectNote: {
        key: "delivery.proof.subject",
        params: { subject: "Loan 4" },
        href: `https://app.test/loan/7?notificationTenant=${anna.tenantId}`,
      },
    });
    expect(text).toContain("Reminder 4711");
    expect(text).not.toContain("https://example.com/pay");
    expect(text).not.toContain("<a");
  });

  test.each([
    [
      "a mail that never left says why, and has no text",
      { status: "skipped", error: "address_blocked", addressHash: "hash-blocked" },
      {
        wasSent: false,
        stepSent: { key: "delivery.proof.sent.skipped.address_blocked" },
        hasContent: false,
        hasAddress: false,
        keepNote: { key: "delivery.proof.keep.notSent" },
        hasNextStep: true,
        nextStepNote: { key: "delivery.proof.next.blocked" },
        canViewAddress: true,
      },
    ],
    [
      // No proof was stored for it: the page says so instead of inventing a text.
      "a mail that came back offers the address and the next step",
      { status: "failed", error: "undeliverable", addressHash: "hash-bounced" },
      {
        cameBack: true,
        stepSent: { key: "delivery.proof.sent.yes" },
        stepAccepted: { key: "delivery.proof.accepted.yes" },
        stepBounced: {
          key: "delivery.proof.bounced.yes",
          keyParams: { reason: "delivery.error.undeliverable" },
        },
        nextStepNote: { key: "delivery.proof.next.bounced" },
        canViewAddress: true,
        hasContent: false,
        keepNote: { key: "delivery.proof.keep.missing" },
        // Its call named no page of the app.
        hasSubject: false,
        subjectNote: null,
      },
    ],
    [
      "a mail that still waits says the text is kept once it goes out",
      { status: "queued" },
      { hasContent: false, keepNote: { key: "delivery.proof.keep.waiting" } },
    ],
    [
      "a kind of message without a proof says that no text is kept",
      { notificationType: REPORT },
      { hasContent: false, keepNote: { key: "delivery.proof.keep.none" } },
    ],
  ])("%s", async (_title, attempt, expected) => {
    const person = await member();
    const { address } = await expectPage(await logged(stack, person, attempt), person, expected);
    expect(address ?? "").not.toContain("@example.com");
  });

  test("a send that failed after the text was sealed is not shown as sent", async () => {
    const person = await member();
    const id = await logged(stack, person, { status: "failed", error: "send_failed" });
    await keepText(stack, person, id, "First try");
    const shown = await expectPage(id, person, {
      wasSent: false,
      hasContent: true,
      subject: "First try",
      keepNote: { key: "delivery.proof.keep.untilNotSent", params: { date: someText } },
    });
    expect(shown).toMatchObject({ stepSent: { key: "delivery.proof.sent.failed" } });
  });

  test("once the person is deleted the text is gone; kind, time and result stay", async () => {
    const person = await member();
    const id = await logged(stack, person);
    await keepText(stack, person, id, "Secret");
    await expectPage(id, person, { subject: "Secret" });
    await updateRows(
      stack.db,
      userTable,
      { status: USER_STATUS.Deleted },
      { id: person.id },
      { projectionOnly: "test marks the person as deleted" },
    );
    const { address } = await expectPage(id, person, {
      hasContent: false,
      subject: "",
      text: "",
      keepNote: { key: "delivery.proof.keep.deleted" },
      stepSent: { key: "delivery.proof.sent.yes" },
      typeLabel: someText,
      whenText: someText,
    });
    expect(address ?? "").not.toContain("stored@example.com");
  });

  test("a retried attempt has one proof with the text of its latest try", async () => {
    const person = await member();
    const id = await logged(stack, person);
    await keepText(stack, person, id, "First text");
    await keepText(stack, person, id, "Second text");
    const proofs = await proofsOf(person);
    expect(proofs).toHaveLength(1);
    const stored = await openProofContent(proofs[0]?.content ?? "", person, undefined);
    expect(stored?.subject).toBe("Second text");
    await expectPage(id, person, { subject: "Second text" });
  });

  test("page and log name the person a substitute stood in for", async () => {
    const anna = await member(undefined, { displayName: "Anna Berger" });
    const thomas = await member(undefined, { tenantId: anna.tenantId });
    const id = await logged(stack, thomas, { onBehalfOfUserId: anna.id });
    const onBehalfNote = { key: "delivery.log.onBehalf", params: { name: "Anna Berger" } };
    await expectPage(id, thomas, { isOnBehalf: true, onBehalfNote });
    const log = await stack.http.queryOk<{ rows: LogRow[] }>(
      DeliveryQueries.log,
      { limit: 50 },
      adminOf(anna),
    );
    expect(log.rows.map(({ notes }) => notes)).toEqual([[onBehalfNote]]);
  });
});

describe("who may open it", () => {
  subjectKeysForEachTest();
  const refusal = async (id: string, user: SessionUser) =>
    (await stack.http.queryErr(PROOF_DETAIL_QUERY, { id }, user)).httpStatus;

  async function provenMail() {
    const person = await member(undefined, { displayName: "Anna Berger" });
    const id = await logged(stack, person);
    await keepText(stack, person, id, "Reminder 4711");
    return { person, id };
  }
  const accessLog = async (subjectId: string, reader: SessionUser) =>
    (await stack.http.queryOk<{ rows: Row[] }>(AuditQueries.accessLog, { subjectId }, reader)).rows;

  test("a malformed id and a delivery on another channel are unknown", async () => {
    const person = await member();
    const inApp = await logged(stack, person, { channel: "inApp", recipientId: null });
    expect(await refusal("not-a-uuid", adminOf(person))).toBe(404);
    expect(await refusal(inApp, adminOf(person))).toBe(404);
  });

  test("a member without the admin role is refused", async () => {
    const { person, id } = await provenMail();
    expect(await refusal(id, person)).toBe(403);
  });

  test("the admin of another tenant finds nothing and leaves no access entry", async () => {
    const mine = await provenMail();
    const theirs = await provenMail();
    expect(await refusal(mine.id, adminOf(theirs.person))).toBe(404);
    expect(await refusal(theirs.id, adminOf(mine.person))).toBe(404);
    expect(await accessLog(mine.id, adminOf(mine.person))).toEqual([]);
    expect(await accessLog(theirs.id, adminOf(theirs.person))).toEqual([]);
  });

  test("opening it is logged once with the reader, without address, text or name", async () => {
    const { person, id } = await provenMail();
    const admin = adminOf(person);
    expect((await openPage(stack, id, admin)).address).toBe("stored@example.com");
    const entries = await accessLog(id, admin);
    expect(entries).toHaveLength(1);
    const entry = JSON.stringify(entries);
    for (const secret of ["stored@example.com", "Reminder", "Anna"]) {
      expect(entry).not.toContain(secret);
    }
    expect(entries[0]).toMatchObject({
      actorId: admin.id,
      subjectType: "delivery-proof",
      subjectId: id,
      action: "read",
    });
    expect(entries[0]?.["details"]).toEqual({});
  });
});

describe("finding a delivery in the log", () => {
  subjectKeysForEachTest();
  /** Mails to Anna and Thomas with every kind of result, and one to Anna in another tenant. */
  async function namedDeliveries() {
    const anna = await member(undefined, { displayName: "Anna Berger" });
    const { tenantId } = anna;
    const thomas = await member(undefined, { tenantId, displayName: "Thomas Weber" });
    const nobody = { tenantId, recipientId: null };
    const failed = { status: "failed" };
    const skipped = { status: "skipped" };
    const deliveries: readonly (readonly [string, Person, Row])[] = [
      ["arrived", anna, {}],
      ["bounced", anna, { ...failed, error: "undeliverable" }],
      ["foreign", anna, { tenantId: await storedTenant(stack), ...failed, error: "send_failed" }],
      ["onBehalf", thomas, { onBehalfOfUserId: anna.id }],
      ["blocked", thomas, { ...skipped, error: "address_blocked" }],
      ["collected", thomas, { ...skipped, error: "collected_into" }],
      ["failed", thomas, { ...failed, error: "send_failed" }],
      ["spam", thomas, { ...failed, error: "marked_as_spam" }],
      ["waiting", thomas, { status: "queued" }],
      ["failedChat", thomas, { ...nobody, ...failed, channel: "chat", error: "http_404" }],
      ["optedOut", thomas, { ...nobody, ...skipped, error: "preference_disabled" }],
    ];
    const names = new Map<string, string>();
    for (const [name, person, changes] of deliveries) {
      names.set(await logged(stack, person, changes), name);
    }
    const found = async (query: Row) => {
      const log = await stack.http.queryOk<{ rows: LogRow[] }>(
        DeliveryQueries.log,
        { limit: 50, ...query },
        adminOf(anna),
      );
      return log.rows.map(({ id }) => names.get(id)).sort();
    };
    return { anna, thomas, found };
  }
  const only = (field: string, value: string) => ({
    filters: [{ field, op: "in", value: [value] }],
  });

  test("a filter shows what did not arrive, a status or a person, and nothing else", async () => {
    const { anna, found } = await namedDeliveries();
    const notArrived = ["blocked", "bounced", "failed", "failedChat"];
    expect(await found(only("status", "notArrived"))).toEqual(notArrived);
    expect(await found(only("status", "sent"))).toStrictEqual(["arrived", "onBehalf"]);
    expect(await found(only("recipientId", anna.id))).toStrictEqual(["arrived", "bounced"]);
  });

  test("the search finds a person by name in the own tenant, within the filter", async () => {
    const { thomas, found } = await namedDeliveries();
    expect(await found({ search: "anna" })).toStrictEqual(["arrived", "bounced"]);
    expect(await found({ search: "nobody-with-this-name" })).toStrictEqual([]);
    expect(await found({ ...only("recipientId", thomas.id), search: "anna" })).toStrictEqual([]);
  });

  test("a start date leaves out what is older", async () => {
    const { found } = await namedDeliveries();
    expect(await found({ from: NOW.add({ hours: 24 }).toString() })).toStrictEqual([]);
    expect(await found({ from: NOW.subtract({ hours: 24 }).toString() })).toHaveLength(10);
  });

  test("the search finds a person behind the 500 newest rows", async () => {
    const olga = await member(undefined, { displayName: "Olga Old" });
    const { tenantId } = olga;
    const thomas = await member(undefined, { tenantId });
    const old = await logged(stack, olga, { createdAt: NOW.subtract({ hours: 24 * 400 }) });
    const newer = Array.from({ length: 501 }, () => ({
      id: crypto.randomUUID(),
      tenantId,
      notificationType: REPORT,
      channel: "email",
      recipientId: thomas.id,
      status: "sent",
      createdAt: NOW,
    }));
    await seedRows(stack.db, deliveryAttemptsTable, newer);
    const { rows } = await stack.http.queryOk<{ rows: LogRow[] }>(
      DeliveryQueries.log,
      { limit: 50, search: "olga" },
      adminOf(olga),
    );
    expect(rows).toMatchObject([{ id: old, recipientId: olga.id }]);
  });
});

describe("an app without the audit feature", () => {
  subjectKeysForEachTest();
  const plain = deliverySuite({ features: [provenFeature] });

  test("opens the page with its text", async () => {
    const person = await plain.member();
    const id = await logged(plain.stack, person);
    await keepText(plain.stack, person, id, "Reminder 4711");
    expect(await openPage(plain.stack, id, adminOf(person))).toMatchObject({
      hasContent: true,
      subject: "Reminder 4711",
    });
  });
});
