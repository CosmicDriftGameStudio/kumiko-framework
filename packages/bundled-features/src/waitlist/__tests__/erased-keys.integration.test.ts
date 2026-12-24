import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import { type SessionUser, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { FORGOTTEN_KEYS_CONSUMER_NAME } from "@cosmicdrift/kumiko-framework/pipeline";
import {
  createTenantDb,
  resetBlindIndexKeyForTests,
  resetTestTables,
  setupTestStackForSuite,
  subjectKeysForEachTest,
} from "@cosmicdrift/kumiko-testing/helpers";
import { drainEventConsumers } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { identityFeatures, userDataRightsFeatures } from "../../__tests__/feature-bundles.ts";
import { authMailRendererFeatures } from "../../auth-email-password/__tests__/auth-mail-stack.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createDeliveryFeature } from "../../delivery/index.ts";
import { readableEventsOf } from "../../shared/__tests__/readable-events.ts";
import { seedUser } from "../../user/seeding.ts";
import { waitlistEntryTable } from "../entity.ts";
import { createWaitlistFeature } from "../feature.ts";
import { platformActor, waitlistExecutor } from "../lib.ts";
import { waitlistEntryDeleteHook } from "../user-data-hooks.ts";
import { WaitlistHandlers } from "../web/constants.ts";

const SYSTEM_ADMIN: SessionUser = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
  tenantId: SYSTEM_TENANT_ID,
  roles: ["SystemAdmin"],
};

const stack = setupTestStackForSuite(() => ({
  features: [
    ...identityFeatures(),
    ...userDataRightsFeatures(),
    ...authMailRendererFeatures(),
    createDeliveryFeature(),
    createChannelEmailFeature({
      transport: createInMemoryTransport(),
      resolveEmail: async () => "unused@test.local",
    }),
    createAuthEmailPasswordFeature(),
    createWaitlistFeature(),
  ],
  systemHooks: ["sse", "search", "forgotten-keys"],
}));
subjectKeysForEachTest();
const destroyForgottenKeys = () => drainEventConsumers(stack, [FORGOTTEN_KEYS_CONSUMER_NAME]);

beforeAll(() => configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64")));
afterAll(() => resetBlindIndexKeyForTests());
beforeEach(() => resetTestTables(stack.db, [waitlistEntryTable, eventsTable]));

function systemDb() {
  return createTenantDb({
    db: stack.db,
    tenantId: SYSTEM_TENANT_ID,
    mode: "system",
    reason: "test writes the platform-wide waitlist",
  });
}

async function createEntry(name: string): Promise<string> {
  const created = await waitlistExecutor.create(
    {
      name,
      email: `${name.toLowerCase()}@example.test`,
      message: `${name} wrote this`,
      locale: "en",
      submittedAt: Temporal.Instant.from("2026-01-01T00:00:00Z"),
    },
    platformActor(),
    systemDb(),
  );
  if (!created.isSuccess) throw new Error(`entry create failed: ${created.error.message}`);
  return String(created.data.id);
}

const readable = (id: string) => readableEventsOf(stack.db, id);

describe("an erased waitlist entry", () => {
  test("is unreadable in its events after the person's account was forgotten", async () => {
    const ada = await createEntry("Ada");
    const grace = await createEntry("Grace");
    expect(await readable(ada)).toContain("ada@example.test");
    const user = await seedUser(stack.db, {
      email: "ada@example.test",
      displayName: "Account",
      passwordHash: "hashed",
      emailVerified: true,
    });

    await waitlistEntryDeleteHook(
      { db: systemDb(), registry: stack.registry, tenantId: SYSTEM_TENANT_ID, userId: user.id },
      "delete",
    );
    await destroyForgottenKeys();

    expect(await readable(ada)).not.toMatch(/Ada|ada@/);
    expect(await readable(grace)).toContain("grace@example.test");
  });

  test("is unreadable in its events after the list was purged", async () => {
    const ids = [await createEntry("Ada"), await createEntry("Grace")];

    await stack.http.writeOk(WaitlistHandlers.purge, { confirmCount: 2 }, SYSTEM_ADMIN);
    await destroyForgottenKeys();

    for (const id of ids) expect(await readable(id)).not.toMatch(/Ada|Grace|ada@|grace@/);
  });
});
