// Who opened a proof text: one access-log entry per opened text, no address, no subject, no name;
// without the audit feature the page still opens.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { resetPiiSubjectKmsForTests, seedRows } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { createAuditFeature } from "../../audit/feature.ts";
import { AuditQueries } from "../../audit/web/constants.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { createDeliveryFeature } from "../feature.ts";
import { storeProof } from "../proofs.ts";
import { deliveryAttemptsTable, notificationPreferencesTable } from "../tables.ts";
import { PROOF_DETAIL_QUERY } from "../web/proof-names.ts";

type AccessRow = {
  readonly actorId: string;
  readonly subjectType: string;
  readonly subjectId: string;
  readonly action: string;
  readonly details: Record<string, string | number | boolean>;
};

const tenantId = testTenantId(971);
const otherTenantId = testTenantId(972);
const PROVEN = "proof-access-probe:notify:memo";
const admin = createTestUser({ id: 971, roles: ["TenantAdmin"], tenantId });
const foreignAdmin = createTestUser({ id: 972, roles: ["TenantAdmin"], tenantId: otherTenantId });

const probe = defineFeature("proof-access-probe", (r) => {
  r.systemScope();
  r.requires({ features: ["delivery"] });
  r.translations({
    keys: {
      "delivery.category.deadlines.label": { en: "Deadlines" },
      "delivery.category.deadlines.hint": { en: "Deadlines and approvals." },
    },
  });
  r.notification({
    name: "memo",
    catalog: {
      kind: "notice",
      category: "deadlines",
      channels: { inApp: "on", email: "on" },
      timeToLiveMinutes: 24 * 60,
      proof: {},
    },
  });
});

async function seedStack(withAudit: boolean): Promise<{ stack: TestStack; attemptId: string }> {
  const stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      ...(withAudit ? [createAuditFeature()] : []),
      createDeliveryFeature(),
      probe,
    ],
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafePushTables(stack.db, { notificationPreferencesTable });
  const annaId = (
    await seedUser(stack.db, {
      email: "anna@example.com",
      displayName: "Anna Berger",
      passwordHash: "x",
      emailVerified: true,
    })
  ).id;
  const attemptId = crypto.randomUUID();
  await seedRows(stack.db, deliveryAttemptsTable, [
    {
      id: attemptId,
      tenantId,
      notificationType: PROVEN,
      channel: "email",
      recipientId: annaId,
      recipientAddress: null,
      status: "sent",
      confirmed: true,
    },
  ]);
  await storeProof(
    stack.db,
    {
      tenantId,
      deliveryAttemptId: attemptId,
      recipientId: annaId,
      notificationType: PROVEN,
      content: {
        subject: "Mahnung Nr. 4711",
        address: "anna@example.com",
        html: "<p>Mahnung Nr. 4711</p>",
      },
      keepUntil: Temporal.Now.instant().add({ hours: 24 * 365 * 3 }),
    },
    undefined,
  );
  return { stack, attemptId };
}

beforeAll(() => {
  configurePiiSubjectKms(new InMemoryKmsAdapter());
});
afterAll(() => {
  resetPiiSubjectKmsForTests();
});

describe("opening a proof text with the audit feature", () => {
  let stack: TestStack;
  let attemptId: string;
  beforeAll(async () => {
    ({ stack, attemptId } = await seedStack(true));
  });
  afterAll(async () => {
    await stack.cleanup();
  });

  const accessRows = async (): Promise<readonly AccessRow[]> =>
    (
      await stack.http.queryOk<{ rows: readonly AccessRow[] }>(
        AuditQueries.accessLog,
        { subjectId: attemptId },
        admin,
      )
    ).rows;

  test("a call from another workspace opens nothing and leaves no entry", async () => {
    const err = await stack.http.queryErr(PROOF_DETAIL_QUERY, { id: attemptId }, foreignAdmin);
    expect(err.httpStatus).toBe(404);
    expect(await accessRows()).toEqual([]);
  });

  test("opening the text writes exactly one entry with the person who opened it and no address", async () => {
    const detail = await stack.http.queryOk<{ address: string }>(
      PROOF_DETAIL_QUERY,
      { id: attemptId },
      admin,
    );
    // The owner sees the full address; the access log below must not carry it.
    expect(detail.address).toBe("anna@example.com");
    const rows = await accessRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorId: admin.id,
      subjectType: "delivery-proof",
      subjectId: attemptId,
      action: "read",
      details: {},
    });
    expect(JSON.stringify(rows[0])).not.toContain("anna@example.com");
    expect(JSON.stringify(rows[0])).not.toContain("Mahnung");
    expect(JSON.stringify(rows[0])).not.toContain("Anna");
  });
});

describe("opening a proof text without the audit feature", () => {
  let stack: TestStack;
  let attemptId: string;
  beforeAll(async () => {
    ({ stack, attemptId } = await seedStack(false));
  });
  afterAll(async () => {
    await stack.cleanup();
  });

  test("the page opens and shows the text", async () => {
    const detail = await stack.http.queryOk<{ hasContent: boolean; subject: string }>(
      PROOF_DETAIL_QUERY,
      { id: attemptId },
      admin,
    );
    expect(detail.hasContent).toBe(true);
    expect(detail.subject).toBe("Mahnung Nr. 4711");
  });
});
