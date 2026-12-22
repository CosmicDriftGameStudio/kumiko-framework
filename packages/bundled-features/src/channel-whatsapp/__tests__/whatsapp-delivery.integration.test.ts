import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  configureBlindIndexKey,
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
} from "@cosmicdrift/kumiko-framework/crypto";
import { createSystemDbView, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  type JobContext,
  type NotifyJobDispatcher,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createComplianceProfilesFeature } from "../../compliance-profiles/index.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { configValuesTable } from "../../config/table.ts";
import { scopedForTest } from "../../delivery/__tests__/scoped-delivery-service.ts";
import { hashUnsubscribeAddress, upsertAddressOptOut } from "../../delivery/address-opt-out.ts";
import { DeliveryHandlers, DeliveryJobs } from "../../delivery/constants.ts";
import { collectChannels, createDeliveryService } from "../../delivery/delivery-service.ts";
import { createDeliveryFeature } from "../../delivery/feature.ts";
import { deliverySendJob } from "../../delivery/jobs.ts";
import {
  deliveryAttemptsTable,
  deliveryHoldsTable,
  notificationAddressBlocksTable,
  notificationAddressOptOutsTable,
  notificationPoliciesTable,
  notificationPreferencesTable,
} from "../../delivery/tables.ts";
import type { DeliveryService } from "../../delivery/types.ts";
import { createSecretsFeature } from "../../secrets/feature.ts";
import { createSecretsContext } from "../../secrets/secrets-context.ts";
import { tenantSecretsTable } from "../../secrets/table.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { WHATSAPP_SECRET_KEYS } from "../constants.ts";
import { createChannelWhatsappFeature } from "../feature.ts";
import {
  createInMemoryMeta,
  deliverMetaWebhook,
  metaStatus,
  metaWebhookPayload,
} from "../testing.ts";
import { createWhatsappWebhookRoutes } from "../webhook-routes.ts";

const tenantA = testTenantId(901);
const tenantB = testTenantId(902);
const adminA = createTestUser({ roles: ["TenantAdmin"], tenantId: tenantA });
const adminB = createTestUser({ roles: ["TenantAdmin"], tenantId: tenantB });
const operator = createTestUser({ roles: ["SystemAdmin"], tenantId: SYSTEM_TENANT_ID });
const PHONE_NUMBER_ID = "109876543210";
const PHONE_NUMBER_ID_B = "109876543299";
const APP_SECRET_A = "app-secret-a";
const APP_SECRET_B = "app-secret-b";
const ORDER = "shop:notify:order";
const PLAIN = "shop:notify:plain";
const TIMED = "shop:notify:timed";
const PERSON_PHONE = "+4915100000042";
const ROUTE_PHONE = "+4915100000043";

const meta = createInMemoryMeta();
const silentLog: Logger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
  child: () => silentLog,
};

const shop = defineFeature("shop", (r) => {
  r.requires({ features: ["delivery"] });
  r.translations({
    keys: {
      "delivery.category.orders.label": { en: "Orders" },
      "delivery.category.orders.hint": { en: "Orders and their state." },
    },
  });
  r.notification({ name: "plain" });
  r.notification({
    name: "timed",
    catalog: {
      kind: "notice",
      category: "orders",
      channels: { whatsapp: "on" },
      timeToLiveMinutes: 60,
    },
    templates: {
      whatsapp: () => ({
        title: "Order",
        template: { name: "order_shipped", language: "pt_BR" },
      }),
    },
  });
  r.notification({
    name: "order",
    templates: {
      whatsapp: (data) => ({
        title: "Order",
        template: {
          name: "order_shipped",
          language: "pt_BR",
          parameters: [String(data["orderNumber"])],
        },
      }),
    },
  });
});

type Dispatched = { name: string; payload: Record<string, unknown>; done?: boolean };
type AttemptRow = {
  readonly id: string;
  readonly tenantId: string;
  readonly channel: string;
  readonly status: string;
  readonly error: string | null;
  readonly confirmed: boolean | null;
};

const dispatched: Dispatched[] = [];
const delays: number[] = [];
const cipher = createTestEnvelopeCipher();

let stack: TestStack;
let service: DeliveryService;
let secrets: ReturnType<typeof createSecretsContext>;
let counter = 0;

beforeAll(async () => {
  resetPiiSubjectKmsForTests();
  configurePiiSubjectKms(new InMemoryKmsAdapter());
  configureBlindIndexKey(Buffer.alloc(32, 9).toString("base64"));
  const masterKeyProvider = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createSecretsFeature(),
      createUserFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createDeliveryFeature(),
      createChannelWhatsappFeature({
        transport: meta.transport,
        delivery: {
          phoneNumberId: async (_db, { tenantId }) =>
            tenantId === tenantB ? PHONE_NUMBER_ID_B : PHONE_NUMBER_ID,
          resolvePhone: async () => PERSON_PHONE,
        },
      }),
      shop,
    ],
    extraRoutes: [...createWhatsappWebhookRoutes()],
    masterKeyProvider,
    extraContext: ({ db, registry }) => ({
      secrets: createSecretsContext({ db, masterKeyProvider, registry }),
    }),
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity, "tenant");
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    tenant_secrets: tenantSecretsTable,
    notificationPreferencesTable,
    notificationPoliciesTable,
    notificationAddressOptOutsTable,
    notificationAddressBlocksTable,
    deliveryHoldsTable,
  });
  secrets = createSecretsContext({ db: stack.db, masterKeyProvider, registry: stack.registry });
  for (const [admin, appSecret] of [
    [adminA, APP_SECRET_A],
    [adminB, APP_SECRET_B],
  ] as const) {
    for (const [key, value] of [
      [WHATSAPP_SECRET_KEYS.accessToken, "EAAtest-access-token"],
      [WHATSAPP_SECRET_KEYS.appSecret, appSecret],
      [WHATSAPP_SECRET_KEYS.verifyToken, "verify"],
    ] as const) {
      await stack.http.writeOk("secrets:write:set", { key, value }, admin);
    }
  }
  const runner: NotifyJobDispatcher = {
    async dispatch(name, payload) {
      dispatched.push({ name, payload });
      return "stub-job-id";
    },
  };
  service = scopedForTest(
    createDeliveryService({
      db: stack.db,
      registry: stack.registry,
      channels: collectChannels(stack.registry),
      jobRunner: runner as never, // @cast-boundary test-seam — the service only calls dispatch()
      addressCipher: cipher,
    }),
  );
});

afterAll(async () => {
  await stack.cleanup();
  resetBlindIndexKeyForTests();
  resetPiiSubjectKmsForTests();
});

function jobContext(tenantId: TenantId): JobContext {
  return {
    canDefer: true,
    defer: (delayMs: number) => {
      delays.push(delayMs);
      return { kind: "job-deferral", delayMs } as const;
    },
    db: stack.db,
    registry: stack.registry,
    services: { secrets, extensions: {}, configEncryption: cipher },
    lifecycle: {},
    obs: { log: silentLog },
    systemDb: createSystemDbView(
      createTenantDb({
        db: stack.db,
        tenantId,
        mode: "system",
        reason: "test: job context mirrors the systemScope() grant",
        grants: { unsafeRaw: { reason: "test: job context", grants: ["unsafeRaw"] } },
      }),
    ),
  } as unknown as JobContext; // @cast-boundary test-seam — fields the delivery jobs read
}

async function runSendJobs(tenantId: TenantId): Promise<void> {
  for (const job of dispatched.filter(
    (entry) =>
      entry.name === DeliveryJobs.send && !entry.done && entry.payload["tenantId"] === tenantId,
  )) {
    const deferredBefore = delays.length;
    await deliverySendJob(job.payload, jobContext(tenantId));
    job.done = delays.length === deferredBefore;
  }
}

async function attemptsOf(tenantId: TenantId): Promise<readonly AttemptRow[]> {
  return selectMany<AttemptRow>(
    stack.db,
    deliveryAttemptsTable,
    { notificationType: ORDER, tenantId },
    { orderBy: { col: "createdAt", direction: "asc" } },
  );
}

function notifyRoute(tenantId: TenantId, phone: string) {
  return service.notify(
    ORDER,
    { route: { whatsapp: phone }, data: { orderNumber: "A-1" } },
    createSystemUser(tenantId),
    tenantId,
  );
}

async function newMember(tenantId: TenantId): Promise<string> {
  counter += 1;
  const { id } = await seedUser(stack.db, {
    email: `wa-${counter}@example.com`,
    displayName: `Member ${counter}`,
    passwordHash: "x",
    emailVerified: true,
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId, roles: ["Member"] });
  return id;
}

// A fresh tenant-scoped attempt per test: the rows of earlier tests stay in the same table.
async function sendOne(tenantId: TenantId, phone = ROUTE_PHONE): Promise<AttemptRow> {
  const before = (await attemptsOf(tenantId)).map((row) => row.id);
  await notifyRoute(tenantId, phone);
  await runSendJobs(tenantId);
  const created = (await attemptsOf(tenantId)).filter((row) => !before.includes(row.id));
  expect(created).toHaveLength(1);
  return created[0] as AttemptRow; // @cast-boundary test-seam — length asserted above
}

async function attemptById(id: string): Promise<AttemptRow | undefined> {
  return (await selectMany<AttemptRow>(stack.db, deliveryAttemptsTable, { id }))[0];
}

function statusWebhook(
  tenantId: TenantId,
  appSecret: string,
  status: {
    wamid: string;
    status: string;
    callbackData?: string;
    errorCode?: number;
    recipientUserId?: string;
  },
) {
  return deliverMetaWebhook(stack.app, {
    tenantId,
    appSecret,
    payload: metaWebhookPayload({
      phoneNumberId: PHONE_NUMBER_ID,
      statuses: [
        metaStatus({
          ...status,
          ...(status.recipientUserId === undefined && { recipient: ROUTE_PHONE }),
        }),
      ],
    }),
  });
}

describe("whatsapp as a delivery channel", () => {
  test("a message lands in the delivery log with channel whatsapp and carries the attempt id", async () => {
    const attempt = await sendOne(tenantA);
    expect(attempt).toMatchObject({ channel: "whatsapp", status: "sent" });
    const sentMessage = meta.sent.at(-1);
    expect(sentMessage?.phoneNumberId).toBe(PHONE_NUMBER_ID);
    expect(sentMessage?.body).toMatchObject({
      type: "template",
      biz_opaque_callback_data: attempt.id,
      template: { name: "order_shipped", language: { code: "pt_BR" } },
    });
  });

  test("a throttled template waits and leaves after the pause without a failed entry", async () => {
    meta.rejectNextSend({ httpStatus: 400, metaCode: 130429 });
    const sentBefore = meta.sent.length;
    const delaysBefore = delays.length;
    const attempt = await sendOne(tenantA);
    expect(delays.slice(delaysBefore)).toEqual([5 * 60_000]);
    expect(meta.sent).toHaveLength(sentBefore);
    expect(attempt).toMatchObject({ status: "queued", error: null });

    await runSendJobs(tenantA);
    expect(meta.sent).toHaveLength(sentBefore + 1);
    expect(await attemptById(attempt.id)).toMatchObject({ status: "sent" });
  });

  test("a send whose validity ends while it is deferred ends as expired", async () => {
    meta.rejectNextSend({ httpStatus: 429, metaCode: 80007 });
    const sentBefore = meta.sent.length;
    await service.notify(
      TIMED,
      { route: { whatsapp: ROUTE_PHONE }, data: {} },
      createSystemUser(tenantA),
      tenantA,
    );
    await runSendJobs(tenantA);
    try {
      setSystemTime(new Date(Date.now() + 61 * 60_000));
      await runSendJobs(tenantA);
    } finally {
      setSystemTime();
    }
    expect(meta.sent).toHaveLength(sentBefore);
    const timed = await selectMany<AttemptRow>(stack.db, deliveryAttemptsTable, {
      notificationType: TIMED,
      tenantId: tenantA,
    });
    expect(timed).toEqual([expect.objectContaining({ status: "skipped", error: "expired" })]);
  });

  test("each tenant sends from its own number", async () => {
    await sendOne(tenantA);
    expect(meta.sent.at(-1)?.phoneNumberId).toBe(PHONE_NUMBER_ID);
    await sendOne(tenantB);
    expect(meta.sent.at(-1)?.phoneNumberId).toBe(PHONE_NUMBER_ID_B);
  });

  test("a message without a WhatsApp template is skipped and sends nothing to Meta", async () => {
    const sentBefore = meta.sent.length;
    await service.notify(
      PLAIN,
      { route: { whatsapp: ROUTE_PHONE }, data: { title: "Plain" } },
      createSystemUser(tenantA),
      tenantA,
    );
    await runSendJobs(tenantA);
    expect(meta.sent).toHaveLength(sentBefore);
    const plainAttempts = await selectMany<AttemptRow>(stack.db, deliveryAttemptsTable, {
      notificationType: PLAIN,
      tenantId: tenantA,
    });
    expect(plainAttempts).toHaveLength(1);
    expect(plainAttempts[0]).toMatchObject({
      channel: "whatsapp",
      status: "skipped",
      error: "channel_not_allowed",
    });
  });

  test("a person with an account is reached on the number resolvePhone returns", async () => {
    const userId = await newMember(tenantA);
    await service.notify(
      ORDER,
      { to: userId, data: { orderNumber: "A-2" } },
      createSystemUser(tenantA),
      tenantA,
    );
    await runSendJobs(tenantA);
    expect(meta.sent.at(-1)?.body["to"]).toBe(PERSON_PHONE.replace("+", ""));
  });

  test("a held tenant sends nothing until the hold is released", async () => {
    const tenant = testTenantId(903);
    const adminHeld = createTestUser({ roles: ["TenantAdmin"], tenantId: tenant });
    await stack.http.writeOk(
      "secrets:write:set",
      { key: WHATSAPP_SECRET_KEYS.accessToken, value: "EAAtest-access-token" },
      adminHeld,
    );
    // A notification without a catalog entry is only held by a hold that names its type.
    const { id } = await stack.http.writeOk<{ id: string }>(
      DeliveryHandlers.holdDelivery,
      { heldTenantId: tenant, notificationType: ORDER, reason: "Provider incident" },
      operator,
    );
    const sentBefore = meta.sent.length;
    await notifyRoute(tenant, ROUTE_PHONE);
    await runSendJobs(tenant);
    expect(meta.sent).toHaveLength(sentBefore);
    expect((await attemptsOf(tenant))[0]).toMatchObject({ status: "queued", error: "held" });
    await stack.http.writeOk(DeliveryHandlers.releaseHold, { id, mode: "send" }, operator);
    await runSendJobs(tenant);
    expect(meta.sent).toHaveLength(sentBefore + 1);
    expect((await attemptsOf(tenant))[0]).toMatchObject({ status: "sent" });
  });

  test("an unsubscribed number is skipped", async () => {
    const phone = "+4915100000077";
    const addressHash = hashUnsubscribeAddress(phone) ?? "";
    const stored = await upsertAddressOptOut(
      createTenantDb({ db: stack.db, tenantId: tenantA }),
      createSystemUser(tenantA),
      { tenantId: tenantA, addressHash, notificationType: ORDER, channel: "whatsapp" },
    );
    expect(stored.isSuccess).toBe(true);
    const sentBefore = meta.sent.length;
    await notifyRoute(tenantA, phone);
    await runSendJobs(tenantA);
    expect(meta.sent).toHaveLength(sentBefore);
    const skipped = (await attemptsOf(tenantA)).filter((row) => row.status === "skipped");
    expect(skipped.length).toBeGreaterThan(0);
  });

  test("a person who switched whatsapp off for the notification is skipped", async () => {
    const userId = await newMember(tenantB);
    const off = await stack.http.write(
      "delivery:write:set-preference",
      { notificationType: ORDER, channel: "whatsapp", enabled: false },
      createTestUser({ id: userId, tenantId: tenantB }),
    );
    expect(off.status).toBe(200);
    const sentBefore = meta.sent.length;
    await service.notify(
      ORDER,
      { to: userId, data: { orderNumber: "A-3" } },
      createSystemUser(tenantB),
      tenantB,
    );
    await runSendJobs(tenantB);
    expect(meta.sent).toHaveLength(sentBefore);
    expect((await attemptsOf(tenantB)).at(-1)?.status).toBe("skipped");
  });
});

describe("status reports from Meta", () => {
  test("delivered confirms the attempt", async () => {
    const attempt = await sendOne(tenantA);
    const wamid = meta.sent.at(-1)?.wamid ?? "";
    const res = await statusWebhook(tenantA, APP_SECRET_A, {
      wamid,
      status: "delivered",
      callbackData: attempt.id,
    });
    expect(res.status).toBe(200);
    expect(await attemptById(attempt.id)).toMatchObject({ status: "sent", confirmed: true });
  });

  test("a status that names only the business-scoped user id still reaches the attempt", async () => {
    const attempt = await sendOne(tenantA, "+4915100000097");
    const res = await statusWebhook(tenantA, APP_SECRET_A, {
      wamid: meta.sent.at(-1)?.wamid ?? "",
      status: "delivered",
      callbackData: attempt.id,
      recipientUserId: "DE.13491208655302741918",
    });
    expect(await res.json()).toMatchObject({ stored: 1, skipped: 0 });
    expect(await attemptById(attempt.id)).toMatchObject({ status: "sent", confirmed: true });
  });

  test("a status with a 250 character wamid is accepted and reaches the attempt", async () => {
    const attempt = await sendOne(tenantA, "+4915100000098");
    const res = await statusWebhook(tenantA, APP_SECRET_A, {
      wamid: `wamid.${"A".repeat(245)}`,
      status: "delivered",
      callbackData: attempt.id,
    });
    expect(res.status).toBe(200);
    expect(await attemptById(attempt.id)).toMatchObject({ status: "sent", confirmed: true });
  });

  test("failed marks the attempt undeliverable and blocks nothing", async () => {
    const attempt = await sendOne(tenantA, "+4915100000099");
    const wamid = meta.sent.at(-1)?.wamid ?? "";
    const res = await statusWebhook(tenantA, APP_SECRET_A, {
      wamid,
      status: "failed",
      callbackData: attempt.id,
      errorCode: 131026,
    });
    expect(res.status).toBe(200);
    expect(await attemptById(attempt.id)).toMatchObject({
      status: "failed",
      error: "undeliverable",
    });
    expect(
      await selectMany(stack.db, notificationAddressBlocksTable, { tenantId: tenantA }),
    ).toEqual([]);
  });

  test("a report that comes in under another tenant's webhook does not touch the attempt", async () => {
    const attempt = await sendOne(tenantA);
    const wamid = meta.sent.at(-1)?.wamid ?? "";
    const res = await statusWebhook(tenantB, APP_SECRET_B, {
      wamid,
      status: "failed",
      callbackData: attempt.id,
    });
    expect(res.status).toBe(200);
    expect(await attemptById(attempt.id)).toMatchObject({ status: "sent", error: null });
  });

  test("a report that does not name the whatsapp channel is not accepted for a whatsapp attempt", async () => {
    const attempt = await sendOne(tenantA, "+4915100000097");
    const result = await stack.dispatcher.write(
      DeliveryHandlers.recordMailFeedback,
      {
        deliveryAttemptId: attempt.id,
        outcome: "undeliverable",
        blocksAddress: false,
        providerEventId: "mail-report-1",
      },
      createSystemUser(SYSTEM_TENANT_ID),
    );
    expect(result.isSuccess && result.data).toEqual({ outcome: "unknown_attempt" });
    expect(await attemptById(attempt.id)).toMatchObject({ status: "sent", error: null });
  });

  test("a status without callback data is stored as before and changes no attempt", async () => {
    const attempt = await sendOne(tenantA);
    const wamid = meta.sent.at(-1)?.wamid ?? "";
    const res = await statusWebhook(tenantA, APP_SECRET_A, { wamid, status: "delivered" });
    expect(res.status).toBe(200);
    const after = await attemptById(attempt.id);
    expect(after?.status).toBe("sent");
    expect(after?.confirmed).not.toBe(true);
  });
});
