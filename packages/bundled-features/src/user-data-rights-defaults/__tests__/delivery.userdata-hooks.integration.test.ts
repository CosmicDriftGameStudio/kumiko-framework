// What delivery keeps about a person: log lines, stored texts, absences, and the holds and address
// blocks an operator set. Forgetting them takes the person out and leaves what others still need.

import { describe, expect, test } from "bun:test";
import { configuredPiiSubjectKms, isPiiCiphertext } from "@cosmicdrift/kumiko-framework/crypto";
import {
  type SessionUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  colleagueOf,
  seedRow,
  seedRowViaEventStore,
  storedEvents,
  subjectKeysForEachTest,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { setAddressBlock } from "../../delivery/address-block.ts";
import { logAttempt } from "../../delivery/attempt-log.ts";
import {
  DELIVERY_ATTEMPT_ADDRESS_ERASED_EVENT,
  DeliveryHandlers,
  DeliveryQueries,
} from "../../delivery/constants.ts";
import {
  createDeliveryFeature,
  deliveryAbsencesTable,
  deliveryAttemptsTable,
  deliveryCollectedItemsTable,
  deliveryHoldsTable,
  deliveryProofsTable,
  notificationAddressBlocksTable,
} from "../../delivery/index.ts";
import { notificationPolicyTenantDestroyHook } from "../../delivery/policy-tenant-destroy.ts";
import { storeProof } from "../../delivery/proofs.ts";
import {
  deliveryAbsenceDeleteHook,
  deliveryAbsenceExportHook,
} from "../hooks/delivery-absence.userdata-hook.ts";
import { deliveryCollectedItemDeleteHook } from "../hooks/delivery-collected-item.userdata-hook.ts";
import {
  addressBlockDeleteHook,
  deliveryHoldDeleteHook,
  deliveryHoldExportHook,
} from "../hooks/delivery-operator.userdata-hook.ts";
import {
  deliveryProofDeleteHook,
  deliveryProofExportHook,
} from "../hooks/delivery-proof.userdata-hook.ts";
import { deliveryAttemptDeleteHook, deliveryAttemptExportHook } from "../index.ts";
import { hooksSuite, newPerson, type Person, peopleAround } from "./hooks-stage.ts";

const { stack, hookContext, destroyContext, rows } = hooksSuite(() => [createDeliveryFeature()]);

describe("log lines", () => {
  const attemptFor = ({ id: recipientId, tenantId }: Person, status: "sent" | "queued" = "sent") =>
    logAttempt(stack.db, stack.registry, {
      tenantId,
      notificationType: "app:notify:ping",
      channel: "email",
      recipientId,
      recipientAddress: "erase-me@example.com",
      status,
      error: null,
      priority: "normal",
    });
  const addressesOf = async ({ id: recipientId, tenantId }: Person) =>
    (await rows(deliveryAttemptsTable, { recipientId, tenantId })).map(
      ({ recipientAddress }) => recipientAddress,
    );

  test("only those of the person in this tenant are exported", async () => {
    const { person, colleague, elsewhere } = peopleAround();
    for (const someone of [person, colleague, elsewhere]) await attemptFor(someone);
    const attempt = {
      notificationType: "app:notify:ping",
      channel: "email",
      status: "sent",
      recipientAddress: "e***@example.com",
      priority: "normal",
      createdAt: expect.anything(),
    };
    expect(await deliveryAttemptExportHook(hookContext(person))).toEqual({
      entity: "delivery-attempt",
      rows: [attempt],
    });
    expect(await deliveryAttemptExportHook(hookContext(newPerson()))).toBeNull();
  });

  test("they stay without the address, which one event each erases", async () => {
    const { person, colleague, elsewhere } = peopleAround();
    const own = await attemptFor(person);
    for (const someone of [person, colleague, elsewhere]) await attemptFor(someone);
    const erasures = (tenantId: TenantId) =>
      storedEvents(stack.db, { tenantId, type: DELIVERY_ATTEMPT_ADDRESS_ERASED_EVENT });
    expect(await addressesOf(person)).toEqual(["e***@example.com", "e***@example.com"]);

    await deliveryAttemptDeleteHook(hookContext(person), "anonymize");
    expect(await addressesOf(person)).toEqual([null, null]);
    expect(await addressesOf(colleague)).toEqual(["e***@example.com"]);
    expect(await addressesOf(elsewhere)).toEqual(["e***@example.com"]);
    const erased = await erasures(person.tenantId);
    expect(erased).toHaveLength(2);
    expect(erased.filter(({ aggregateId }) => aggregateId === own)).toHaveLength(1);

    await deliveryAttemptDeleteHook(hookContext(person), "delete");
    expect(await erasures(person.tenantId)).toHaveLength(2);
  });

  test("one still waiting for a collected mail ends as skipped, a sent one stays sent", async () => {
    const person = newPerson();
    const attempts = { sent: await attemptFor(person), queued: await attemptFor(person, "queued") };
    for (const deliveryAttemptId of Object.values(attempts)) {
      await seedRow(stack.db, deliveryCollectedItemsTable, {
        tenantId: person.tenantId,
        recipientId: person.id,
        deliveryAttemptId,
        notificationType: "app:notify:ping",
        priority: "normal",
        queuedAt: Temporal.Now.instant(),
        content: "sealed",
      });
    }

    await deliveryCollectedItemDeleteHook(hookContext(person), "delete");

    const { tenantId } = person;
    expect(await rows(deliveryCollectedItemsTable, { tenantId })).toEqual([]);
    const statusOf = async (id: string) =>
      (await rows(deliveryAttemptsTable, { id }))[0]?.["status"];
    expect(await statusOf(attempts.queued)).toBe("skipped");
    expect(await statusOf(attempts.sent)).toBe("sent");
  });
});

async function storedProof(
  { id: recipientId, tenantId }: Person,
  body: { text: string } | { html: string } = { text: "The whole contract" },
): Promise<void> {
  const proof = {
    tenantId,
    deliveryAttemptId: crypto.randomUUID(),
    recipientId,
    notificationType: "app:notify:contract",
    content: { subject: "Your contract", address: "person@example.com", ...body },
    keepUntil: Temporal.Now.instant().add({ hours: 24 }),
  };
  await storeProof(stack.db, proof, undefined);
}

describe("stored texts", () => {
  subjectKeysForEachTest();
  const exported = (person: Person) => deliveryProofExportHook(hookContext(person));

  test("are encrypted, and readable in the export of the person only", async () => {
    const { person, colleague } = peopleAround();
    await storedProof(person);
    await storedProof(colleague, { text: "Somebody else's contract" });
    const [stored] = await rows(deliveryProofsTable, { recipientId: person.id });
    expect(isPiiCiphertext(stored?.["content"])).toBe(true);

    const result = await exported(person);
    expect(result?.entity).toBe("delivery-proof");
    expect(result?.rows).toHaveLength(1);
    expect(result?.rows).toMatchObject([{ subject: "Your contract", text: "The whole contract" }]);
  });

  test("that only exist as html are exported as html", async () => {
    const person = newPerson();
    const html = "<p>Your invoice</p>";
    await storedProof(person, { html });
    expect((await exported(person))?.rows).toMatchObject([
      { subject: "Your contract", text: null, html },
    ]);
  });

  test("are left out of the export once the person's key is erased", async () => {
    const person = newPerson();
    await storedProof(person);
    await configuredPiiSubjectKms()?.eraseKey(
      { kind: "user", userId: person.id },
      { requestId: "test", eraseReason: "forgotten" },
    );
    const [row] = (await exported(person))?.rows ?? [];
    expect(row).toMatchObject({ contentOmitted: true });
    expect(row).not.toHaveProperty("subject");
  });

  test("of the person are deleted, those of others stay", async () => {
    const { person, colleague } = peopleAround();
    await storedProof(person);
    await storedProof(colleague);
    await deliveryProofDeleteHook(hookContext(person), "delete");
    expect(await exported(person)).toBeNull();
    expect((await exported(colleague))?.rows).toHaveLength(1);
  });
});

type Absence = { readonly absent: Person; readonly substitute: Person; readonly setBy: Person };

async function storedAbsence({ absent, substitute, setBy }: Absence): Promise<string> {
  const id: string = crypto.randomUUID();
  await seedRowViaEventStore(stack.db, deliveryAbsencesTable, {
    id,
    tenantId: absent.tenantId,
    userId: absent.id,
    substituteUserId: substitute.id,
    startsOn: "2027-03-10",
    endsOn: "2027-03-14",
    setByUserId: setBy.id,
  });
  return id;
}

test("an absence goes with the absent and the substitute, not with who entered it", async () => {
  const { person, colleague } = peopleAround();
  const third = colleagueOf(userOfNewTenant());
  const other = { id: third.id, tenantId: person.tenantId };
  await storedAbsence({ absent: person, substitute: colleague, setBy: other });
  await storedAbsence({ absent: other, substitute: person, setBy: other });
  const kept = await storedAbsence({ absent: other, substitute: colleague, setBy: person });
  const exported = async () => (await deliveryAbsenceExportHook(hookContext(person)))?.rows;
  expect((await exported())?.map(({ role }) => role)).toEqual(["absent", "substitute"]);

  await deliveryAbsenceDeleteHook(hookContext(person), "delete");

  const remaining = await rows(deliveryAbsencesTable, { tenantId: person.tenantId });
  expect(remaining).toHaveLength(1);
  expect(remaining).toMatchObject([{ id: kept, setByUserId: null }]);
  expect(await exported()).toBeUndefined();
});

const newOperator = (): SessionUser => ({
  ...userOfNewTenant(["SystemAdmin"]),
  tenantId: SYSTEM_TENANT_ID,
});
const hold = async (payload: object, operator: SessionUser) =>
  (await stack.http.writeOk<{ id: string }>(DeliveryHandlers.holdDelivery, payload, operator)).id;

describe("what an operator did", () => {
  test("a hold they set and released stays without their id", async () => {
    const operator = newOperator();
    const id = await hold({ everything: true, reason: "Provider incident" }, operator);
    await stack.http.writeOk(DeliveryHandlers.releaseHold, { id, mode: "discard" }, operator);
    const context = hookContext({ id: operator.id, tenantId: newPerson().tenantId });
    const { rows: exported = [] } = (await deliveryHoldExportHook(context)) ?? {};
    expect(exported).toHaveLength(1);
    expect(exported).toMatchObject([{ id, set: true, released: true }]);

    await deliveryHoldDeleteHook(context, "delete");
    expect(await rows(deliveryHoldsTable, { id })).toMatchObject([
      { setByUserId: null, releasedByUserId: null },
    ]);
  });

  test("a hold somebody else released is not exported as released by them", async () => {
    const [setter, releaser] = [newOperator(), newOperator()];
    const id = await hold({ everything: true, reason: "Provider incident" }, setter);
    await stack.http.writeOk(DeliveryHandlers.releaseHold, { id, mode: "discard" }, releaser);
    const exportedFor = async ({ id: operatorId }: SessionUser) =>
      (await deliveryHoldExportHook(hookContext({ id: operatorId, tenantId: SYSTEM_TENANT_ID })))
        ?.rows;
    expect(await exportedFor(setter)).toMatchObject([{ id, set: true, released: false }]);
    expect(await exportedFor(releaser)).toMatchObject([{ id, set: false, released: true }]);
  });

  test("an address block they lifted stays without their id", async () => {
    const operator = newPerson();
    const { tenantId } = operator;
    const context = hookContext(operator);
    const block = { tenantId, addressHash: "hash-of-an-address" };
    await setAddressBlock(context.db, { ...block, active: true, liftedBy: null });
    await setAddressBlock(context.db, { ...block, active: false, liftedBy: operator.id });
    const stored = () => rows(notificationAddressBlocksTable, { tenantId });
    expect(await stored()).toMatchObject([{ liftedBy: operator.id }]);

    await addressBlockDeleteHook(context, "delete");
    expect(await stored()).toMatchObject([{ liftedBy: null, active: false }]);
  });
});

describe("destroying a tenant", () => {
  subjectKeysForEachTest();

  test("empties the reason of a hold on it, other reasons stay", async () => {
    const operator = newOperator();
    const destroyed = newPerson().tenantId;
    const complaint = { heldTenantId: destroyed, reason: "Ms Example complained" };
    const incident = { heldTenantId: newPerson().tenantId, reason: "Provider incident elsewhere" };
    const forgotten = await hold(complaint, operator);
    const kept = await hold(incident, operator);

    await notificationPolicyTenantDestroyHook(destroyContext(destroyed));

    const listed = await stack.http.queryOk<{
      rows: { id: string; reason: string; reasonText: string }[];
    }>(DeliveryQueries.holds, {}, operator);
    const rowOf = (id: string) => listed.rows.find((row) => row.id === id);
    expect(rowOf(forgotten)?.reason).toBe("");
    // Without a word about it: the operator sees no reason, not an internal marker.
    expect(rowOf(forgotten)?.reasonText).not.toContain("erased");
    expect(rowOf(kept)?.reason).toBe(incident.reason);
  });

  test("removes its stored texts and absences, not those of others", async () => {
    const { person, colleague, elsewhere } = peopleAround();
    for (const someone of [person, elsewhere]) {
      await storedProof(someone);
      await storedAbsence({ absent: someone, substitute: colleague, setBy: colleague });
    }

    const { done } = await notificationPolicyTenantDestroyHook(destroyContext(person.tenantId));

    expect(done).toBe(true);
    for (const table of [deliveryProofsTable, deliveryAbsencesTable]) {
      expect(await rows(table, { tenantId: person.tenantId })).toEqual([]);
      expect(await rows(table, { tenantId: elsewhere.tenantId })).toHaveLength(1);
    }
  });
});
