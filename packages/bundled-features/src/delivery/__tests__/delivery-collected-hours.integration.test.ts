// An app with its own collection times: saving the choice and the send job both count with them.
// A 19 hour notice fits the gaps of 8, 12 and 16 o'clock but not those of the default 9 and 15.

import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  type JobContext,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTzContext } from "@cosmicdrift/kumiko-framework/time/tz-context";
import { localeDe } from "@cosmicdrift/kumiko-locale-de";
import {
  createTestEnvelopeCipher,
  resetBlindIndexKeyForTests,
  seedRow,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  authMailRendererFeatures,
  seedAuthMailTemplates,
} from "../../auth-email-password/__tests__/auth-mail-stack.ts";
import { createInMemoryTransport } from "../../channel-email/types.ts";
import { createChannelInAppFeature } from "../../channel-in-app/feature.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { createConfigAccessorFactory, createConfigFeature } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { collectedMailJob, resolveCollectedMailHours } from "../collected-mail.ts";
import { COLLECTED_MAIL_NOTIFICATION, DeliveryJobs } from "../constants.ts";
import { createDeliveryFeature } from "../feature.ts";
import { deliverySendJob, requireTenantScopedDeps } from "../jobs.ts";
import { mailFooterNoteFor } from "../mail-footer-note.ts";
import { catalogEntryOf } from "../notification-catalog.ts";
import {
  deliveryAttemptsTable,
  deliveryCollectedItemsTable,
  notificationPoliciesTable,
  notificationPreferencesTable,
} from "../tables.ts";
import { createDeliveryTestContext } from "../testing.ts";
import type { DeliveryService } from "../types.ts";
import {
  createDeliveryJobContext,
  createRecordingJobRunner,
  type DispatchedJob,
} from "./delivery-job-context.ts";
import { createPlainFallbackEmailFeature } from "./plain-email-channel.ts";
import { scopedForTest } from "./scoped-delivery-service.ts";

const tenantId: TenantId = testTenantId(941);
const cipher = createTestEnvelopeCipher();
const transport = createInMemoryTransport();
const queued: DispatchedJob[] = [];
const NINETEEN_HOURS = "hours-probe:notify:nineteen";

const probe = defineFeature("hours-probe", (r) => {
  r.systemScope();
  r.requires({ features: ["delivery"] });
  r.translations({
    keys: {
      "delivery.category.updates.label": { en: "Updates" },
      "delivery.category.updates.hint": { en: "Updates." },
    },
  });
  r.notification({
    name: "nineteen",
    catalog: {
      kind: "notice",
      category: "updates",
      channels: { inApp: "on", email: "on" },
      timeToLiveMinutes: 19 * 60,
    },
  });
});

async function startStack(
  collectedMailHours: readonly number[] | undefined,
  { defaultLocale, withUsers = true }: { defaultLocale?: string; withUsers?: boolean } = {},
): Promise<{
  stack: TestStack;
  service: DeliveryService;
}> {
  let service: DeliveryService | undefined;
  const stack = await setupTestStack({
    features: [
      createConfigFeature(),
      ...(withUsers ? [createUserFeature()] : []),
      createTenantFeature(),
      createDeliveryFeature(collectedMailHours === undefined ? {} : { collectedMailHours }),
      createChannelInAppFeature(),
      createPlainFallbackEmailFeature({
        transport,
        resolveEmail: async (userId: string) => `${userId}@mail.test`,
      }),
      ...authMailRendererFeatures(),
      probe,
    ],
    ...(defaultLocale !== undefined && { defaultLocale }),
    extraContext: (deps) => {
      const ctx = createDeliveryTestContext(deps, {
        jobRunner: createRecordingJobRunner(queued) as never, // @cast-boundary test-seam — the service only calls dispatch()
        idempotencyRedis: deps.redis,
        addressCipher: cipher,
        ...(defaultLocale !== undefined && { defaultLocale }),
      });
      service = scopedForTest(ctx.deliveryService);
      const resolver = createConfigResolver();
      return {
        ...ctx,
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(deps.registry, resolver),
      };
    },
  });
  if (withUsers) await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
    notificationPoliciesTable,
    inAppMessagesTable,
  });
  await seedAuthMailTemplates(stack);
  await seedTenant(stack.db, { id: tenantId, key: "hours-acme", name: "Acme" });
  if (service === undefined) throw new Error("the delivery service was not built");
  return { stack, service };
}

async function newMember(stack: TestStack): Promise<string> {
  const { id } = await seedUser(stack.db, {
    email: `hours-${crypto.randomUUID()}@example.com`,
    displayName: "Hours",
    passwordHash: "x",
    emailVerified: true,
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId, roles: ["Member"] });
  return id;
}

const choose = (stack: TestStack, userId: string) =>
  stack.http.write(
    "delivery:write:set-preference",
    { notificationType: NINETEEN_HOURS, channel: "email", mode: "collected" },
    createTestUser({ id: userId, tenantId }),
  );

afterEach(() => {
  setSystemTime();
});

beforeAll(() => {
  configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));
});

afterAll(() => {
  resetBlindIndexKeyForTests();
});

describe("an app with the collection times 8, 12 and 16", () => {
  let stack: TestStack;
  let service: DeliveryService;

  beforeAll(async () => {
    ({ stack, service } = await startStack([8, 12, 16]));
  });
  afterAll(async () => {
    await stack.cleanup();
  });

  test("the choice is saved and the send job holds the item back for the collected mail", async () => {
    const userId = await newMember(stack);
    const saved = await choose(stack, userId);
    expect(saved.ok).toBe(true);

    setSystemTime(new Date("2026-06-10T04:00:00Z"));
    queued.length = 0;
    await service.notify(
      NINETEEN_HOURS,
      { to: userId, data: { title: "Nineteen", body: "Text" } },
      createSystemUser(tenantId),
      tenantId,
    );
    for (const job of queued.filter(
      (entry) => entry.name === DeliveryJobs.send && entry.payload["channelName"] === "email",
    )) {
      await deliverySendJob(job.payload, createDeliveryJobContext({ stack, tenantId, cipher }));
    }
    expect(transport.sent.filter((mail) => mail.to === `${userId}@mail.test`)).toHaveLength(0);
    expect(
      await selectMany(stack.db, deliveryCollectedItemsTable, { recipientId: userId }),
    ).toHaveLength(1);
    const [attempt] = await selectMany<{ status: string; error: string | null }>(
      stack.db,
      deliveryAttemptsTable,
      { recipientId: userId, notificationType: NINETEEN_HOURS, channel: "email" },
    );
    expect(`${attempt?.status}:${attempt?.error}`).toBe("queued:collected");
  });

  test("the footer of an urgent mail says why it comes at once and names the topic", async () => {
    const userId = await newMember(stack);
    expect((await choose(stack, userId)).ok).toBe(true);
    const ctx = createDeliveryJobContext({ stack, tenantId, cipher });
    const { systemDb } = ctx;
    const entry = catalogEntryOf(stack.registry, NINETEEN_HOURS);
    if (systemDb === undefined || entry === undefined) throw new Error("test stack incomplete");
    const note = await mailFooterNoteFor({
      db: requireTenantScopedDeps(ctx, tenantId).db,
      systemDb,
      registry: stack.registry,
      tenantId,
      userId,
      entry,
      notificationType: NINETEEN_HOURS,
      channelName: "email",
      locale: "en",
      settingsUrl: undefined,
      hasUnsubscribeLink: false,
    });
    expect(note?.reason).toBe(
      'You get this email right away because it is urgent. Everything else about "Updates" arrives combined.',
    );
  });

  test("a person in two administrations is told which one the mail comes from, also as a substitute", async () => {
    const userId = await newMember(stack);
    const otherTenant: TenantId = testTenantId(942);
    await seedTenant(stack.db, { id: otherTenant, key: "hours-beta", name: "Beta" });
    await seedTenantMembership(stack.db, { userId, tenantId: otherTenant, roles: ["Member"] });
    const ctx = createDeliveryJobContext({ stack, tenantId, cipher });
    const { systemDb } = ctx;
    const entry = catalogEntryOf(stack.registry, NINETEEN_HOURS);
    if (systemDb === undefined || entry === undefined) throw new Error("test stack incomplete");
    const noteFor = (substituteFor?: string) =>
      mailFooterNoteFor({
        db: requireTenantScopedDeps(ctx, tenantId).db,
        systemDb,
        registry: stack.registry,
        tenantId,
        userId,
        entry,
        notificationType: NINETEEN_HOURS,
        channelName: "email",
        locale: "en",
        settingsUrl: undefined,
        hasUnsubscribeLink: false,
        substituteFor,
      });
    expect((await noteFor())?.reason).toEndWith(" This email comes from Acme.");
    expect((await noteFor("Anna"))?.reason).toBe(
      "You get this email because you are covering for Anna. This email comes from Acme.",
    );
  });

  test("the time of the last collected mail comes only for a person who gets collected mail", async () => {
    const collecting = await newMember(stack);
    const other = await newMember(stack);
    expect((await choose(stack, collecting)).ok).toBe(true);
    for (const recipientId of [collecting, other]) {
      await seedRow(
        stack.db,
        deliveryAttemptsTable,
        {
          id: crypto.randomUUID(),
          tenantId,
          notificationType: COLLECTED_MAIL_NOTIFICATION,
          channel: "email",
          recipientId,
          status: "sent",
        },
        { projectionOnly: "test records a collected mail that went out" },
      );
    }
    const lastOf = async (userId: string) =>
      (
        await stack.http.queryOk<{ collectedMail: { lastAtByTenant: Record<string, string> } }>(
          "delivery:query:notification-settings",
          {},
          createTestUser({ id: userId, tenantId }),
        )
      ).collectedMail.lastAtByTenant;
    expect(Object.keys(await lastOf(collecting))).toEqual([tenantId]);
    expect(await lastOf(other)).toEqual({});
  });

  test("a locked team default of collected still gives an urgent mail the reason it came at once", async () => {
    const userId = await newMember(stack);
    const admin = createTestUser({ id: 9006, roles: ["TenantAdmin"], tenantId });
    expect(
      (
        await stack.http.write(
          "delivery:write:set-policy",
          { category: "updates", channel: "email", mode: "collected", locked: true },
          admin,
        )
      ).ok,
    ).toBe(true);
    const ctx = createDeliveryJobContext({ stack, tenantId, cipher });
    const { systemDb } = ctx;
    const entry = catalogEntryOf(stack.registry, NINETEEN_HOURS);
    if (systemDb === undefined || entry === undefined) throw new Error("test stack incomplete");
    const noteFor = (sentEntry: typeof entry) =>
      mailFooterNoteFor({
        db: requireTenantScopedDeps(ctx, tenantId).db,
        systemDb,
        registry: stack.registry,
        tenantId,
        userId,
        entry: sentEntry,
        notificationType: NINETEEN_HOURS,
        channelName: "email",
        locale: "en",
        settingsUrl: undefined,
        hasUnsubscribeLink: true,
      });
    const note = await noteFor(entry);
    expect(note?.topicLink).toBeUndefined();
    // An operator mail has no team default of its own, but its link would act on the same held topic.
    expect((await noteFor({ ...entry, audience: "operator" }))?.topicLink).toBeUndefined();
    expect(note?.reason).toBe(
      'You get this email right away because it is urgent. Everything else about "Updates" arrives combined.',
    );
  });
});

describe("an app with the default collection times", () => {
  let stack: TestStack;

  beforeAll(async () => {
    ({ stack } = await startStack(undefined));
  });
  afterAll(async () => {
    await stack.cleanup();
  });

  test("the same 19 hour notice cannot be set to collected", async () => {
    const userId = await newMember(stack);
    expect((await choose(stack, userId)).ok).toBe(false);
  });
});

async function collectedMailOf(
  stack: TestStack,
  service: DeliveryService,
  userId: string,
  title: string,
  defaultLocale?: string,
) {
  const systemUser = createSystemUser(tenantId);
  const jobContext = (): JobContext =>
    ({
      ...createDeliveryJobContext({
        stack,
        tenantId,
        cipher,
        ...(defaultLocale !== undefined && { defaultLocale }),
      }),
      systemUser,
      tz: createTzContext({
        tenant: "UTC",
        clock: { now: () => Temporal.Instant.fromEpochMilliseconds(Date.now()) },
      }),
      notify: (type: string, options: Record<string, unknown>) =>
        service.notify(type, options, systemUser, tenantId),
    }) as unknown as JobContext; // @cast-boundary test-seam — the job fields the collected mail reads
  const runQueued = async (name: string) => {
    for (const job of queued.filter((entry) => entry.name === name)) {
      await deliverySendJob(job.payload, jobContext());
    }
  };

  setSystemTime(new Date("2026-06-10T04:00:00Z"));
  queued.length = 0;
  await service.notify(
    NINETEEN_HOURS,
    { to: userId, data: { title, body: "Text" } },
    systemUser,
    tenantId,
  );
  await runQueued(DeliveryJobs.send);

  transport.sent.length = 0;
  setSystemTime(new Date("2026-06-10T08:30:00Z"));
  queued.length = 0;
  await collectedMailJob(jobContext(), [8, 12, 16]);
  await runQueued(DeliveryJobs.send);
  return transport.sent.filter((entry) => entry.to === `${userId}@mail.test`);
}

describe("an app whose default language is German", () => {
  let stack: TestStack;
  let service: DeliveryService;

  beforeAll(async () => {
    localeDe();
    ({ stack, service } = await startStack([8, 12, 16], { defaultLocale: "de" }));
  });
  afterAll(async () => {
    await stack.cleanup();
  });

  test("a person and an administration without a language get the collected mail in German", async () => {
    const userId = await newMember(stack);
    expect((await choose(stack, userId)).ok).toBe(true);
    const [mail] = await collectedMailOf(stack, service, userId, "Neunzehn", "de");
    expect(mail?.subject).toBe("1 neue Mitteilung in Acme");
    expect(mail?.html).toContain("Eingegangen");
  });
});

describe("an app without the user feature", () => {
  let stack: TestStack;
  let service: DeliveryService;

  beforeAll(async () => {
    ({ stack, service } = await startStack([8, 12, 16], { withUsers: false }));
  });
  afterAll(async () => {
    await stack.cleanup();
  });

  test("the collected mail goes out all the same", async () => {
    const userId = crypto.randomUUID();
    await seedTenantMembership(stack.db, { userId, tenantId, roles: ["Member"] });
    expect((await choose(stack, userId)).ok).toBe(true);
    const mails = await collectedMailOf(stack, service, userId, "Nineteen");
    expect(mails).toHaveLength(1);
    expect(mails[0]?.html).toContain("Nineteen");
    expect(
      await selectMany(stack.db, deliveryCollectedItemsTable, { recipientId: userId }),
    ).toHaveLength(0);
  });
});

describe("resolveCollectedMailHours", () => {
  test("lists the hours once and in order", () => {
    expect(resolveCollectedMailHours([15, 9, 9])).toEqual([9, 15]);
  });
});
