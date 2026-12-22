// Forgetting a person: the stored texts of their mails go, the log line stays, and absences that name
// them as absent or as substitute are forgotten while the days of an absence somebody else entered stay.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  isPiiCiphertext,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  buildEntityTable,
  createTenantDataDestroyDb,
  createTenantDb,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import type { TenantDataHookCtx } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import {
  resetPiiSubjectKmsForTests,
  resetTestTables,
  seedRowViaEventStore,
} from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { createConfigFeature } from "../../config/index.ts";
import {
  createDeliveryFeature,
  deliveryAbsenceEntity,
  deliveryAbsencesTable,
  deliveryProofsTable,
} from "../../delivery/index.ts";
import { notificationPolicyTenantDestroyHook } from "../../delivery/policy-tenant-destroy.ts";
import { storeProof } from "../../delivery/proofs.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import {
  deliveryAbsenceDeleteHook,
  deliveryAbsenceExportHook,
} from "../hooks/delivery-absence.userdata-hook.ts";
import {
  deliveryProofDeleteHook,
  deliveryProofExportHook,
} from "../hooks/delivery-proof.userdata-hook.ts";

const TENANT = "00000000-0000-4000-8000-0000000000c1";
const PERSON = "cccccccc-cccc-4ccc-8ccc-000000000001";
const OTHER = "cccccccc-cccc-4ccc-8ccc-000000000002";
const THIRD = "cccccccc-cccc-4ccc-8ccc-000000000003";

let stack: TestStack;
let kms: InMemoryKmsAdapter;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [createConfigFeature(), createTenantFeature(), createDeliveryFeature()],
  });
});

afterAll(async () => {
  resetPiiSubjectKmsForTests();
  await stack.cleanup();
});

// Fresh keys per test, so the rows of the earlier tests must go with them (their ciphertext is orphaned).
beforeEach(async () => {
  await resetTestTables(stack.db, [eventsTable, deliveryProofsTable, deliveryAbsencesTable]);
  kms = new InMemoryKmsAdapter();
  configurePiiSubjectKms(kms);
});

function ctx(userId: string) {
  return {
    db: createTenantDb({ db: stack.db, tenantId: TENANT, mode: "tenant" }),
    registry: stack.registry,
    tenantId: TENANT,
    userId,
  };
}

let attemptCounter = 0;
async function proofFor(
  recipientId: string,
  subject: string,
  body: { text?: string; html?: string } = { text: `text of ${subject}` },
): Promise<void> {
  attemptCounter += 1;
  await storeProof(
    stack.db,
    {
      tenantId: TENANT,
      deliveryAttemptId: `dddddddd-dddd-4ddd-8ddd-${attemptCounter.toString().padStart(12, "0")}`,
      recipientId,
      notificationType: "app:notify:contract",
      content: { subject, address: "person@example.com", ...body },
      keepUntil: Temporal.Now.instant().add({ hours: 24 }),
    },
    undefined,
  );
}

describe("delivery-proof userData-hooks", () => {
  test("export shows the readable text of the person's own proofs only", async () => {
    await proofFor(PERSON, "Your contract");
    await proofFor(OTHER, "Somebody else's contract");

    const stored = await selectMany<{ content: string }>(stack.db, deliveryProofsTable, {
      recipientId: PERSON,
    });
    expect(isPiiCiphertext(stored[0]?.content)).toBe(true);

    const result = await deliveryProofExportHook(ctx(PERSON));
    expect(result?.entity).toBe("delivery-proof");
    expect(result?.rows).toHaveLength(1);
    expect(result?.rows[0]).toMatchObject({
      subject: "Your contract",
      text: "text of Your contract",
    });
  });

  test("a proof that only has html exports the html", async () => {
    await proofFor(PERSON, "Your invoice", { html: "<p>Your invoice</p>" });

    const result = await deliveryProofExportHook(ctx(PERSON));
    expect(result?.rows[0]).toMatchObject({
      subject: "Your invoice",
      text: null,
      html: "<p>Your invoice</p>",
    });
  });

  test("an erased key leaves the text out of the export", async () => {
    await proofFor(PERSON, "Your contract");
    await kms.eraseKey({ kind: "user", userId: PERSON });

    const result = await deliveryProofExportHook(ctx(PERSON));
    expect(result?.rows[0]).toMatchObject({ contentOmitted: true });
    expect(result?.rows[0]).not.toHaveProperty("subject");
  });

  test("delete removes the person's proofs and leaves other people's", async () => {
    await proofFor(PERSON, "Your contract");
    await proofFor(OTHER, "Somebody else's contract");

    await deliveryProofDeleteHook(ctx(PERSON), "delete");

    expect(await deliveryProofExportHook(ctx(PERSON))).toBeNull();
    expect(await deliveryProofExportHook(ctx(OTHER))).not.toBeNull();
  });
});

describe("delivery-absence userData-hooks", () => {
  async function seedAbsence(
    id: string,
    userId: string,
    substituteUserId: string,
    setByUserId: string | null,
  ): Promise<void> {
    await seedRowViaEventStore(stack.db, buildEntityTable(deliveryAbsenceEntity), {
      id,
      tenantId: TENANT,
      userId,
      substituteUserId,
      startsOn: "2027-03-10",
      endsOn: "2027-03-14",
      setByUserId,
    });
  }

  test("delete forgets absences naming the person as absent or substitute and strips the name from the rest", async () => {
    await seedAbsence("eeeeeeee-eeee-4eee-8eee-000000000001", PERSON, OTHER, THIRD);
    await seedAbsence("eeeeeeee-eeee-4eee-8eee-000000000002", THIRD, PERSON, THIRD);
    await seedAbsence("eeeeeeee-eeee-4eee-8eee-000000000003", THIRD, OTHER, PERSON);

    const exported = await deliveryAbsenceExportHook(ctx(PERSON));
    expect(exported?.rows.map((row) => row["role"]).sort()).toEqual(["absent", "substitute"]);

    await deliveryAbsenceDeleteHook(ctx(PERSON), "delete");

    const remaining = await selectMany<{ id: string; setByUserId: string | null }>(
      stack.db,
      deliveryAbsencesTable,
      {},
    );
    expect(remaining.map((row) => row.id)).toEqual(["eeeeeeee-eeee-4eee-8eee-000000000003"]);
    expect(remaining[0]?.setByUserId).toBeNull();
    expect(await deliveryAbsenceExportHook(ctx(PERSON))).toBeNull();
  });
});

describe("tenant deletion", () => {
  test("removes the proofs and absences of that tenant", async () => {
    await proofFor(PERSON, "Your contract");
    await seedRowViaEventStore(stack.db, buildEntityTable(deliveryAbsenceEntity), {
      id: "eeeeeeee-eeee-4eee-8eee-000000000009",
      tenantId: TENANT,
      userId: PERSON,
      substituteUserId: OTHER,
      startsOn: "2027-03-10",
      endsOn: "2027-03-14",
      setByUserId: null,
    });

    const ctx: TenantDataHookCtx = {
      db: createTenantDataDestroyDb({
        db: stack.db,
        tenantId: TENANT,
        grants: { unsafeRaw: { reason: "test: destroy hook of delivery", grants: ["unsafeRaw"] } },
      }),
      registry: stack.registry,
      tenantId: TENANT,
    };
    const result = await notificationPolicyTenantDestroyHook(ctx);

    expect(result.done).toBe(true);
    expect(await selectMany(stack.db, deliveryProofsTable, { tenantId: TENANT })).toHaveLength(0);
    expect(await selectMany(stack.db, deliveryAbsencesTable, { tenantId: TENANT })).toHaveLength(0);
  });
});
