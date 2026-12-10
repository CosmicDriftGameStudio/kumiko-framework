// Own stack: the KMS is process-wide, so it must not leak into the plaintext inbox tests.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  isPiiCiphertext,
  PII_ERASED_SENTINEL,
} from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { createTenantDb, resetPiiSubjectKmsForTests } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import type { InAppInboxResult } from "@cosmicdrift/kumiko-types/in-app-notification-types";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { createConfigFeature } from "../../config/feature.ts";
import { configValuesTable } from "../../config/table.ts";
import { createDeliveryFeature } from "../../delivery/feature.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { createChannelInAppFeature } from "../feature.ts";
import { inAppChannel } from "../in-app-channel.ts";
import { deleteExpiredInAppMessages } from "../retention.job.ts";
import { inAppMessagesTable } from "../tables.ts";

const reader = createTestUser({ id: 31, roles: ["User"] });
const kms = new InMemoryKmsAdapter();

let stack: TestStack;
let db: TenantDb;

async function send(userId: string, title: string) {
  await inAppChannel.send(
    userId,
    { notificationType: "probe", title, body: "secret body", data: { note: "secret data" } },
    { db, registry: stack.registry, sseBroker: undefined, tenantId: reader.tenantId },
  );
}

const inbox = () => stack.http.queryOk<InAppInboxResult>("channel-in-app:query:inbox", {}, reader);

beforeAll(async () => {
  resetPiiSubjectKmsForTests();
  configurePiiSubjectKms(kms);
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createDeliveryFeature(),
      createChannelInAppFeature(),
    ],
  });
  db = createTenantDb({ db: stack.db, tenantId: reader.tenantId });
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    inAppMessagesTable,
  });
});

afterAll(async () => {
  await stack.cleanup();
  resetPiiSubjectKmsForTests();
});

describe("in-app message encryption", () => {
  test("stores ciphertext, shows plaintext in the inbox, and is unreadable once the user key is erased", async () => {
    await send(reader.id, "Invoice for Ada");

    const [stored] = await selectMany(db, inAppMessagesTable, { userId: reader.id });
    expect(isPiiCiphertext(String(stored?.["title"]))).toBe(true);
    expect(isPiiCiphertext(String(stored?.["body"]))).toBe(true);
    expect(isPiiCiphertext(String(stored?.["data"]))).toBe(true);

    const shown = await inbox();
    expect(shown.rows[0]?.title).toBe("Invoice for Ada");
    expect(shown.rows[0]?.body).toBe("secret body");

    await kms.eraseKey({ kind: "user", userId: reader.id });
    const afterForget = await inbox();
    expect(afterForget.rows[0]?.title).toBe(PII_ERASED_SENTINEL);
    expect(afterForget.rows[0]?.body).toBe(PII_ERASED_SENTINEL);
  });

  test("a row stored as plaintext before the upgrade is still shown", async () => {
    const legacyUser = createTestUser({ id: 32, roles: ["User"] });
    await db.insertOne(inAppMessagesTable, {
      userId: legacyUser.id,
      notificationType: "probe",
      title: "Old plaintext",
      body: null,
      data: null,
    });

    const shown = await stack.http.queryOk<InAppInboxResult>(
      "channel-in-app:query:inbox",
      {},
      legacyUser,
    );
    expect(shown.rows[0]?.title).toBe("Old plaintext");
  });

  test("the retention job deletes rows older than 12 months and keeps younger ones", async () => {
    const user = createTestUser({ id: 33, roles: ["User"] });
    await send(user.id, "Young");

    const soon = Temporal.Now.instant().add({ hours: 24 * 300 });
    await deleteExpiredInAppMessages(db, soon);
    expect(await selectMany(db, inAppMessagesTable, { userId: user.id })).toHaveLength(1);

    const late = Temporal.Now.instant().add({ hours: 24 * 400 });
    await deleteExpiredInAppMessages(db, late);
    expect(await selectMany(db, inAppMessagesTable, { userId: user.id })).toHaveLength(0);
  });
});
