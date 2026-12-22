// The proof page and the log filters: one delivery in full for the own workspace only, never more than
// the log knows, the text gone with the account, and "Nicht angekommen" as one filter.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  resetPiiSubjectKmsForTests,
  seedRows,
  updateRows,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { createConfigFeature } from "../../config/feature.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { createUserFeature } from "../../user/feature.ts";
import { USER_STATUS, userEntity, userTable } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { DeliveryQueries } from "../constants.ts";
import { createDeliveryFeature } from "../feature.ts";
import { openProofContent, storeProof } from "../proofs.ts";
import {
  deliveryAttemptsTable,
  deliveryProofsTable,
  notificationPreferencesTable,
} from "../tables.ts";
import { PROOF_DETAIL_QUERY, type ProofNote } from "../web/proof-names.ts";

type Detail = {
  readonly typeLabel: string;
  readonly recipientLabel: string;
  readonly whenText: string;
  readonly asOfText: string;
  readonly hasAddress: boolean;
  readonly wasSent: boolean;
  readonly hasNextStep: boolean;
  readonly isOnBehalf: boolean;
  readonly onBehalfNote: ProofNote | null;
  readonly hasSubject: boolean;
  readonly subjectNote: ProofNote | null;
  readonly hasContent: boolean;
  readonly subject: string;
  readonly address?: string;
  readonly text: string;
  readonly stepSent: ProofNote;
  readonly stepAccepted: ProofNote;
  readonly stepBounced: ProofNote;
  readonly cameBack: boolean;
  readonly notReadNote: ProofNote;
  readonly keepNote: ProofNote;
  readonly nextStepNote: ProofNote | null;
  readonly canViewAddress: boolean;
};
type LogRow = { readonly id: string; readonly notes: readonly ProofNote[] | null };

const tenantId = testTenantId(961);
const otherTenantId = testTenantId(962);
const PROVEN = "proof-view-probe:notify:memo";
const PLAIN = "proof-view-probe:notify:plain";
const admin = createTestUser({ id: 961, roles: ["TenantAdmin"], tenantId });
const member = createTestUser({ id: 963, roles: ["Member"], tenantId });
const foreignAdmin = createTestUser({ id: 962, roles: ["TenantAdmin"], tenantId: otherTenantId });

const probe = defineFeature("proof-view-probe", (r) => {
  r.systemScope();
  r.requires({ features: ["delivery"] });
  r.translations({
    keys: {
      "delivery.category.deadlines.label": { en: "Deadlines" },
      "delivery.category.deadlines.hint": { en: "Deadlines and approvals." },
    },
  });
  const catalog = {
    kind: "notice",
    category: "deadlines",
    channels: { inApp: "on", email: "on" },
    timeToLiveMinutes: 24 * 60,
  } as const;
  r.notification({ name: "memo", catalog: { ...catalog, proof: {} } });
  r.notification({ name: "plain", catalog });
});

let stack: TestStack;
const ids = {
  arrived: crypto.randomUUID(),
  bounced: crypto.randomUUID(),
  noProof: crypto.randomUUID(),
  deleted: crypto.randomUUID(),
  foreign: crypto.randomUUID(),
  onBehalf: crypto.randomUUID(),
  blocked: crypto.randomUUID(),
  collected: crypto.randomUUID(),
  failedWithText: crypto.randomUUID(),
  waiting: crypto.randomUUID(),
  retried: crypto.randomUUID(),
  inApp: crypto.randomUUID(),
  failedChat: crypto.randomUUID(),
  optedOut: crypto.randomUUID(),
  spamReported: crypto.randomUUID(),
};
let annaId = "";
let thomasId = "";
let goneId = "";

const NOW = Temporal.Now.instant();
const detailOf = (id: string, user = admin) =>
  stack.http.queryOk<Detail>(PROOF_DETAIL_QUERY, { id }, user);

beforeAll(async () => {
  configurePiiSubjectKms(new InMemoryKmsAdapter());
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createDeliveryFeature({
        notificationLinkFor: (target) => `https://app.test/${target.screenId}/${target.entityId}`,
        notificationSubjectFor: (target) =>
          target.entityId === "7" ? "Kredit Nordstraße 4" : undefined,
      }),
      probe,
    ],
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafePushTables(stack.db, { notificationPreferencesTable });
  const person = async (email: string, displayName: string) =>
    (await seedUser(stack.db, { email, displayName, passwordHash: "x", emailVerified: true })).id;
  annaId = await person("anna@example.com", "Anna Berger");
  thomasId = await person("thomas@example.com", "Thomas Weber");
  goneId = await person("gone@example.com", "Gina Gone");

  const attempt = (id: string, over: Record<string, unknown>): Record<string, unknown> => ({
    id,
    tenantId,
    notificationType: PROVEN,
    channel: "email",
    recipientId: annaId,
    recipientAddress: null,
    status: "sent",
    ...over,
  });
  await seedRows(stack.db, deliveryAttemptsTable, [
    attempt(ids.arrived, {
      confirmed: true,
      targetScreenId: "loan",
      targetEntityId: "7",
    }),
    attempt(ids.bounced, {
      status: "failed",
      error: "undeliverable",
      addressHash: "hash-anna",
    }),
    attempt(ids.noProof, { notificationType: PLAIN, recipientId: thomasId }),
    attempt(ids.deleted, { recipientId: goneId }),
    attempt(ids.foreign, { tenantId: otherTenantId }),
    attempt(ids.onBehalf, { recipientId: thomasId, onBehalfOfUserId: annaId }),
    attempt(ids.blocked, {
      status: "skipped",
      error: "address_blocked",
      addressHash: "hash-blocked",
      recipientId: thomasId,
    }),
    attempt(ids.collected, {
      notificationType: PLAIN,
      status: "skipped",
      error: "collected_into",
      recipientId: thomasId,
    }),
    attempt(ids.failedWithText, { status: "failed", error: "send_failed", recipientId: thomasId }),
    attempt(ids.waiting, { status: "queued", recipientId: thomasId }),
    attempt(ids.retried, { recipientId: thomasId }),
    attempt(ids.inApp, { channel: "inApp", recipientId: null }),
    attempt(ids.failedChat, {
      channel: "chat",
      status: "failed",
      error: "http_404",
      recipientId: null,
    }),
    attempt(ids.optedOut, { status: "skipped", error: "preference_disabled", recipientId: null }),
    attempt(ids.spamReported, {
      status: "failed",
      error: "marked_as_spam",
      recipientId: thomasId,
    }),
  ]);
  const keepUntil = NOW.add({ hours: 24 * 365 * 3 });
  for (const [id, owner, tenant, subject] of [
    [ids.arrived, annaId, tenantId, "Mahnung Nr. 4711"],
    [ids.failedWithText, thomasId, tenantId, "Versuch Nr. 1"],
    [ids.deleted, goneId, tenantId, "Geheim"],
    [ids.foreign, annaId, otherTenantId, "Fremde Mahnung"],
  ] as const) {
    await storeProof(
      stack.db,
      {
        tenantId: tenant,
        deliveryAttemptId: id,
        recipientId: owner,
        notificationType: PROVEN,
        content: {
          subject,
          address: `${subject.split(" ")[0]?.toLowerCase()}@example.com`,
          html: `<p>${subject}</p><p><a href="https://example.com/pay">Jetzt zahlen</a></p>`,
        },
        keepUntil,
      },
      undefined,
    );
  }
});

afterAll(async () => {
  resetPiiSubjectKmsForTests();
  await stack.cleanup();
});

describe("proof page", () => {
  test("shows kind, person, the text as plain text and the stages, and never says the mail was read", async () => {
    const detail = await detailOf(ids.arrived);
    expect(detail.typeLabel.length).toBeGreaterThan(0);
    expect(detail.recipientLabel).toBe("Anna Berger");
    expect(detail.hasContent).toBe(true);
    expect(detail.subject).toBe("Mahnung Nr. 4711");
    expect(detail.address).toBe("mahnung@example.com");
    expect(detail.text).toContain("Mahnung Nr. 4711");
    expect(detail.text).not.toContain("https://example.com/pay");
    expect(detail.text).not.toContain("<a");
    expect(detail.stepSent).toEqual({ key: "delivery.proof.sent.yes" });
    expect(detail.stepAccepted).toEqual({ key: "delivery.proof.accepted.yes" });
    expect(detail.stepBounced).toEqual({ key: "delivery.proof.bounced.no" });
    expect(detail.notReadNote).toEqual({ key: "delivery.proof.notRead" });
    expect(detail.keepNote.key).toBe("delivery.proof.keep.until");
    expect(detail.keepNote.params?.["date"]).toBeDefined();
    expect(detail.nextStepNote).toBeNull();
    expect(detail.whenText.length).toBeGreaterThan(0);
    expect(detail.asOfText.length).toBeGreaterThan(0);
    expect(detail.wasSent).toBe(true);
    expect(detail.hasAddress).toBe(true);
  });

  test("a mail that never left says why in one sentence and has no later stages or text", async () => {
    const detail = await detailOf(ids.blocked);
    expect(detail.wasSent).toBe(false);
    expect(detail.stepSent).toEqual({ key: "delivery.proof.sent.skipped.address_blocked" });
    expect(detail.hasContent).toBe(false);
    expect(detail.keepNote).toEqual({ key: "delivery.proof.keep.notSent" });
    expect(detail.hasAddress).toBe(false);
    expect(detail.hasNextStep).toBe(true);
    expect(detail.nextStepNote).toEqual({ key: "delivery.proof.next.blocked" });
    expect(detail.canViewAddress).toBe(true);
  });

  test("a mail that came back offers the address and the next step, and sends nothing", async () => {
    const detail = await detailOf(ids.bounced);
    expect(detail.cameBack).toBe(true);
    expect(detail.stepSent).toEqual({ key: "delivery.proof.sent.yes" });
    expect(detail.stepAccepted).toEqual({ key: "delivery.proof.accepted.yes" });
    expect(detail.stepBounced).toEqual({
      key: "delivery.proof.bounced.yes",
      keyParams: { reason: "delivery.error.undeliverable" },
    });
    expect(detail.nextStepNote).toEqual({ key: "delivery.proof.next.bounced" });
    expect(detail.canViewAddress).toBe(true);
    // The proof was never stored for this attempt: the page says so instead of inventing a text.
    expect(detail.hasContent).toBe(false);
    expect(detail.keepNote.key).toBe("delivery.proof.keep.missing");
  });

  test("a kind of message without proof says that no text is kept", async () => {
    const detail = await detailOf(ids.noProof);
    expect(detail.hasContent).toBe(false);
    expect(detail.address ?? "").not.toContain("@example.com");
    expect(detail.keepNote).toEqual({ key: "delivery.proof.keep.none" });
  });

  test("after the person was forgotten the text is gone, kind, time and result stay", async () => {
    await updateRows(
      stack.db,
      userTable,
      { status: USER_STATUS.Deleted },
      { id: goneId },
      { projectionOnly: "test marks the person as deleted" },
    );
    const detail = await detailOf(ids.deleted);
    expect(detail.hasContent).toBe(false);
    expect(detail.subject).toBe("");
    // Only the masked address stays; the full one went with the text.
    expect(detail.address ?? "").not.toContain("geheim@example.com");
    expect(detail.text).toBe("");
    expect(detail.keepNote).toEqual({ key: "delivery.proof.keep.deleted" });
    expect(detail.stepSent).toEqual({ key: "delivery.proof.sent.yes" });
    expect(detail.typeLabel.length).toBeGreaterThan(0);
  });

  test("a send that failed after the text was sealed shows that text as the attempt's, not as a sent mail", async () => {
    const detail = await detailOf(ids.failedWithText);
    expect(detail.wasSent).toBe(false);
    expect(detail.hasContent).toBe(true);
    expect(detail.subject).toBe("Versuch Nr. 1");
    expect(detail.stepSent.key).toBe("delivery.proof.sent.failed");
    expect(detail.keepNote.key).toBe("delivery.proof.keep.untilNotSent");
    expect(detail.keepNote.params?.["date"]).toBeDefined();
  });

  test("a mail that still waits says the text is saved once it goes out", async () => {
    const detail = await detailOf(ids.waiting);
    expect(detail.hasContent).toBe(false);
    expect(detail.keepNote).toEqual({ key: "delivery.proof.keep.waiting" });
  });

  test("a retried attempt shows the text of the latest try and keeps one proof", async () => {
    const store = (subject: string) =>
      storeProof(
        stack.db,
        {
          tenantId,
          deliveryAttemptId: ids.retried,
          recipientId: thomasId,
          notificationType: PROVEN,
          content: { subject, address: "retry@example.com", text: subject },
          keepUntil: NOW.add({ hours: 24 * 365 * 3 }),
        },
        undefined,
      );
    await store("Erster Text");
    await store("Zweiter Text");
    const rows = await selectMany<{ content: string }>(stack.db, deliveryProofsTable, {
      deliveryAttemptId: ids.retried,
    });
    expect(rows).toHaveLength(1);
    expect((await openProofContent(rows[0]?.content ?? "", { tenantId }, undefined))?.subject).toBe(
      "Zweiter Text",
    );
    expect((await detailOf(ids.retried)).subject).toBe("Zweiter Text");
  });

  test("a substitution names the person it was meant for, on the page and in the list", async () => {
    const detail = await detailOf(ids.onBehalf);
    expect(detail.isOnBehalf).toBe(true);
    expect(detail.onBehalfNote).toEqual({
      key: "delivery.log.onBehalf",
      params: { name: "Anna Berger" },
    });
    const { rows } = await stack.http.queryOk<{ rows: readonly LogRow[] }>(
      DeliveryQueries.log,
      { limit: 50 },
      admin,
    );
    expect(rows.find((row) => row.id === ids.onBehalf)?.notes).toEqual([
      { key: "delivery.log.onBehalf", params: { name: "Anna Berger" } },
    ]);
    expect(rows.find((row) => row.id === ids.arrived)?.notes).toEqual([
      { key: "delivery.log.subject", params: { subject: "Kredit Nordstraße 4" }, muted: true },
    ]);
  });
});

describe("who may open it", () => {
  test("a malformed id is an unknown delivery, not a database error", async () => {
    const err = await stack.http.queryErr(PROOF_DETAIL_QUERY, { id: "not-a-uuid" }, admin);
    expect(err.httpStatus).toBe(404);
  });

  test("a delivery on another channel than email has no proof page", async () => {
    const err = await stack.http.queryErr(PROOF_DETAIL_QUERY, { id: ids.inApp }, admin);
    expect(err.httpStatus).toBe(404);
  });

  test("another workspace gets nothing, not even for a known id", async () => {
    const err = await stack.http.queryErr(PROOF_DETAIL_QUERY, { id: ids.foreign }, admin);
    expect(err.httpStatus).toBe(404);
    const foreign = await detailOf(ids.foreign, foreignAdmin);
    expect(foreign.subject).toBe("Fremde Mahnung");
    const reverse = await stack.http.queryErr(
      PROOF_DETAIL_QUERY,
      { id: ids.arrived },
      foreignAdmin,
    );
    expect(reverse.httpStatus).toBe(404);
  });

  test("a simple member may not open it", async () => {
    const err = await stack.http.queryErr(PROOF_DETAIL_QUERY, { id: ids.arrived }, member);
    expect(err.httpStatus).toBe(403);
  });
});

describe("log filters and search", () => {
  const idsOf = async (payload: Record<string, unknown>) =>
    (
      await stack.http.queryOk<{ rows: readonly LogRow[] }>(
        DeliveryQueries.log,
        { limit: 50, ...payload },
        admin,
      )
    ).rows.map((row) => row.id);

  test("the filter for messages that did not arrive shows what failed, came back or was blocked, not what arrived or is merely collected", async () => {
    const found = await idsOf({
      filters: [{ field: "status", op: "in", value: ["notArrived"] }],
    });
    expect(new Set(found)).toEqual(
      new Set([ids.bounced, ids.blocked, ids.failedWithText, ids.failedChat]),
    );
  });

  test("the result filter by plain status and the person filter narrow the list", async () => {
    const sent = await idsOf({ filters: [{ field: "status", op: "in", value: ["sent"] }] });
    expect(sent).toContain(ids.arrived);
    expect(sent).not.toContain(ids.bounced);
    const ofAnna = await idsOf({ filters: [{ field: "recipientId", op: "in", value: [annaId] }] });
    expect(new Set(ofAnna)).toEqual(new Set([ids.arrived, ids.bounced]));
  });

  test("the search finds a person by name and never leaks another workspace", async () => {
    const found = await idsOf({ search: "anna" });
    expect(new Set(found)).toEqual(new Set([ids.arrived, ids.bounced]));
    expect(found).not.toContain(ids.foreign);
    expect(await idsOf({ search: "niemand-mit-diesem-namen" })).toEqual([]);
  });

  test("a search cannot replace a person filter already set", async () => {
    // Thomas stood in for Anna: searching "anna" inside Thomas's rows must not bring Anna's own rows back.
    const found = await idsOf({
      filters: [{ field: "recipientId", op: "in", value: [thomasId] }],
      search: "anna",
    });
    expect(found).toEqual([]);
  });

  test("the date range narrows the list", async () => {
    const tomorrow = NOW.add({ hours: 24 }).toString();
    expect(await idsOf({ from: tomorrow })).toEqual([]);
    expect((await idsOf({ from: NOW.subtract({ hours: 24 }).toString() })).length).toBeGreaterThan(
      0,
    );
  });
});

describe("search in a long log", () => {
  test("finds a person whose only delivery is older than the 500 newest rows", async () => {
    const { id: oldId } = await seedUser(stack.db, {
      email: "olga@example.com",
      displayName: "Olga Alt",
      passwordHash: "x",
      emailVerified: true,
    });
    const rowOf = (recipientId: string, createdAt: Temporal.Instant) => ({
      id: crypto.randomUUID(),
      tenantId,
      notificationType: PLAIN,
      channel: "email",
      recipientId,
      recipientAddress: null,
      status: "sent",
      createdAt,
    });
    await seedRows(stack.db, deliveryAttemptsTable, [
      rowOf(oldId, NOW.subtract({ hours: 24 * 400 })),
      ...Array.from({ length: 501 }, () => rowOf(thomasId, NOW)),
    ]);

    const { rows } = await stack.http.queryOk<{ rows: readonly { recipientId: string }[] }>(
      DeliveryQueries.log,
      { limit: 50, search: "olga" },
      admin,
    );

    expect(rows.map((row) => row.recipientId)).toEqual([oldId]);
  });
});

describe("the proof page says what the mail concerns", () => {
  test("the record is named and linked to the page the app has for it", async () => {
    const detail = await detailOf(ids.arrived);
    expect(detail.hasSubject).toBe(true);
    expect(detail.subjectNote).toEqual({
      key: "delivery.proof.subject",
      params: { subject: "Kredit Nordstraße 4" },
      href: `https://app.test/loan/7?notificationTenant=${admin.tenantId}`,
    });
  });

  test("a mail whose call named no page has no such field", async () => {
    const detail = await detailOf(ids.bounced);
    expect(detail.hasSubject).toBe(false);
    expect(detail.subjectNote).toBeNull();
  });
});
