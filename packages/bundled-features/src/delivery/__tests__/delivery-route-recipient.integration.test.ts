// A message to a bare address (`route: { email }`, no account) follows the same rules as a message to an
// account holder: catalog channels, expiry, hold, unsubscribe link, bounce block and idempotency.
// This is the call a subscriber list without accounts makes (recipientId is the pseudonymous subscriber id).

import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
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
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  expectSuccess,
  resetBlindIndexKeyForTests,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createInMemoryTransport } from "../../channel-email/types.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { configValuesTable } from "../../config/table.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { DeliveryHandlers, DeliveryJobs } from "../constants.ts";
import { createDeliveryFeature } from "../feature.ts";
import { deliverySendJob } from "../jobs.ts";
import {
  deliveryAttemptsTable,
  deliveryHoldsTable,
  notificationAddressBlocksTable,
  notificationAddressOptOutsTable,
  notificationPreferencesTable,
} from "../tables.ts";
import { createDeliveryTestContext } from "../testing.ts";
import type { DeliveryService } from "../types.ts";
import { createUnsubscribeRoutes } from "../unsubscribe.ts";
import { createPlainFallbackEmailFeature } from "./plain-email-channel.ts";
import { scopedForTest } from "./scoped-delivery-service.ts";

const SECRET = "route-recipient-test-secret-32-chars-min!";
const BASE_URL = "https://app.example";
const NOTICE = "route-probe:notify:digest";
const INAPP_ONLY = "route-probe:notify:banner";
const operator = createTestUser({ roles: ["SystemAdmin"], tenantId: SYSTEM_TENANT_ID });
const provider = createSystemUser(SYSTEM_TENANT_ID);

const transport = createInMemoryTransport();

const probe = defineFeature("route-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.notification({
    name: "digest",
    unsubscribe: true,
    catalog: {
      kind: "notice",
      category: "updates",
      channels: { email: "on" },
      timeToLiveMinutes: 60,
    },
  });
  r.notification({
    name: "banner",
    unsubscribe: true,
    catalog: {
      kind: "notice",
      category: "updates",
      channels: { inApp: "on" },
      timeToLiveMinutes: 60,
    },
  });
});

const silentLog: Logger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
  child: () => silentLog,
};

type Dispatched = { name: string; payload: Record<string, unknown>; done?: boolean };
type AttemptRow = {
  readonly id: string;
  readonly status: string;
  readonly error: string | null;
  readonly recipientAddress: string | null;
};

const dispatched: Dispatched[] = [];
const delays: number[] = [];
let stack: TestStack;
let service: DeliveryService;
let tenantCounter = 0;

beforeAll(async () => {
  configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));
  const runner: NotifyJobDispatcher = {
    async dispatch(name, payload) {
      dispatched.push({ name, payload });
      return "stub-job-id";
    },
  };
  const cipher = createTestEnvelopeCipher();
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createDeliveryFeature(),
      createPlainFallbackEmailFeature({
        transport,
        resolveEmail: async (userId) => `${userId}@users.test`,
      }),
      probe,
    ],
    extraContext: (deps) => {
      const ctx = createDeliveryTestContext(deps, {
        jobRunner: runner as never, // @cast-boundary test-seam — the service only calls dispatch()
        addressCipher: cipher,
        idempotencyRedis: deps.redis,
        unsubscribeLinks: { secret: SECRET, baseUrl: BASE_URL },
      });
      service = scopedForTest(ctx.deliveryService);
      return ctx;
    },
    extraRoutes: [...createUnsubscribeRoutes({ secret: SECRET })],
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
    notificationAddressOptOutsTable,
    notificationAddressBlocksTable,
    deliveryHoldsTable,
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
      services: { extensions: {}, configEncryption: cipher },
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
  runJobs = async (tenantId) => {
    // A job that deferred stays pending, like in the real runner; a finished one is not rerun.
    const jobs = dispatched.filter(
      (entry) =>
        entry.name === DeliveryJobs.send && !entry.done && entry.payload["tenantId"] === tenantId,
    );
    for (const job of jobs) {
      const deferredBefore = delays.length;
      await deliverySendJob(job.payload, jobContext(tenantId));
      job.done = delays.length === deferredBefore;
    }
  };
});

afterAll(async () => {
  resetBlindIndexKeyForTests();
  await stack.cleanup();
});
afterEach(() => setSystemTime());

let runJobs: (tenantId: TenantId) => Promise<void>;

function freshTenant(): TenantId {
  tenantCounter += 1;
  return testTenantId(850 + tenantCounter);
}

const mailsTo = (address: string) => transport.sent.filter((mail) => mail.to === address);

const attemptsOf = (type: string, tenantId: TenantId) =>
  selectMany<AttemptRow>(stack.db, deliveryAttemptsTable, { notificationType: type, tenantId });

function notifyAddress(
  tenantId: TenantId,
  address: string,
  extra: { recipientId?: string; idempotencyKey?: string; type?: string } = {},
) {
  return service.notify(
    extra.type ?? NOTICE,
    {
      route: { email: address },
      recipientId: extra.recipientId ?? crypto.randomUUID(),
      locale: "en",
      data: { title: "Status update", body: "All systems operational" },
      ...(extra.idempotencyKey !== undefined && { idempotencyKey: extra.idempotencyKey }),
    },
    createSystemUser(tenantId),
    tenantId,
  );
}

const oneClickUnsubscribe = async (listUnsubscribe: string | undefined) => {
  const url = new URL((listUnsubscribe ?? "").slice(1, -1));
  expect(url.origin).toBe(BASE_URL);
  return stack.app.request(`${url.pathname}${url.search}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "List-Unsubscribe=One-Click",
  });
};

describe("a message to an address without an account", () => {
  test("is sent and shows in the delivery log with a masked address", async () => {
    const tenant = freshTenant();
    const address = "reader-1@subscribers.example";
    await notifyAddress(tenant, address);
    await runJobs(tenant);

    expect(mailsTo(address)).toHaveLength(1);
    const [row] = await attemptsOf(NOTICE, tenant);
    expect(row?.status).toBe("sent");
    expect(row?.recipientAddress).toBe("r***@subscribers.example");
  });

  test("past its lifetime it is not sent", async () => {
    const tenant = freshTenant();
    const address = "reader-2@subscribers.example";
    await notifyAddress(tenant, address);
    setSystemTime(new Date(Date.now() + 2 * 60 * 60 * 1000));
    await runJobs(tenant);

    expect(mailsTo(address)).toHaveLength(0);
    expect((await attemptsOf(NOTICE, tenant))[0]).toMatchObject({
      status: "skipped",
      error: "expired",
    });
  });

  test("under a hold it waits, and goes out after the hold is released with send", async () => {
    const tenant = freshTenant();
    const address = "reader-3@subscribers.example";
    const held = await stack.http.writeOk<{ id: string }>(
      DeliveryHandlers.holdDelivery,
      { reason: "Provider incident", heldTenantId: tenant },
      operator,
    );
    await notifyAddress(tenant, address);
    await runJobs(tenant);

    expect(mailsTo(address)).toHaveLength(0);
    expect((await attemptsOf(NOTICE, tenant))[0]).toMatchObject({
      status: "queued",
      error: "held",
    });

    await stack.http.writeOk(DeliveryHandlers.releaseHold, { id: held.id, mode: "send" }, operator);
    await runJobs(tenant);
    expect(mailsTo(address)).toHaveLength(1);
    expect((await attemptsOf(NOTICE, tenant))[0]?.status).toBe("sent");
  });

  test("carries the unsubscribe link, and after unsubscribing the next one is not sent", async () => {
    const tenant = freshTenant();
    const address = "reader-4@subscribers.example";
    await notifyAddress(tenant, address);
    await runJobs(tenant);

    const [mail] = mailsTo(address);
    expect(mail?.headers?.["List-Unsubscribe"]).toStartWith(
      `<${BASE_URL}/api/delivery/unsubscribe?token=`,
    );
    expect(mail?.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect((await oneClickUnsubscribe(mail?.headers?.["List-Unsubscribe"])).status).toBe(200);

    await notifyAddress(tenant, address);
    await runJobs(tenant);
    expect(mailsTo(address)).toHaveLength(1);
    const rows = await attemptsOf(NOTICE, tenant);
    expect(rows.map((row) => row.error ?? row.status).sort()).toEqual(["sent", "unsubscribed"]);
  });

  test("a 'mailbox does not exist' report blocks the address, the next message is not sent", async () => {
    const tenant = freshTenant();
    const address = "reader-5@subscribers.example";
    await notifyAddress(tenant, address);
    await runJobs(tenant);
    const [first] = await attemptsOf(NOTICE, tenant);
    expect(first?.status).toBe("sent");

    const result = await stack.dispatcher.write(
      DeliveryHandlers.recordMailFeedback,
      {
        deliveryAttemptId: first?.id ?? "",
        outcome: "undeliverable",
        blocksAddress: true,
        providerEventId: `evt-${crypto.randomUUID()}`,
      },
      provider,
    );
    expectSuccess(result);

    await notifyAddress(tenant, address);
    await runJobs(tenant);
    expect(mailsTo(address)).toHaveLength(1);
    const rows = await attemptsOf(NOTICE, tenant);
    expect(rows.filter((row) => row.error === "address_blocked")).toHaveLength(1);
  });

  test("a second run over the same three subscribers with the same idempotency keys sends nothing twice", async () => {
    const tenant = freshTenant();
    const eventId = crypto.randomUUID();
    const subscribers = [1, 2, 3].map((n) => ({
      subscriberId: crypto.randomUUID(),
      address: `subscriber-${n}-${eventId.slice(0, 8)}@subscribers.example`,
    }));
    const runOverAll = async () => {
      for (const { subscriberId, address } of subscribers) {
        await notifyAddress(tenant, address, {
          recipientId: subscriberId,
          idempotencyKey: `${eventId}:${subscriberId}`,
        });
      }
      await runJobs(tenant);
    };

    await runOverAll();
    await runOverAll();

    for (const { address } of subscribers) expect(mailsTo(address)).toHaveLength(1);
    const rows = await attemptsOf(NOTICE, tenant);
    expect(rows.filter((row) => row.status === "sent")).toHaveLength(3);
  });

  test("a channel the catalog does not allow for this message is skipped", async () => {
    const tenant = freshTenant();
    const address = "reader-7@subscribers.example";
    await notifyAddress(tenant, address, { type: INAPP_ONLY });
    await runJobs(tenant);

    expect(mailsTo(address)).toHaveLength(0);
    expect((await attemptsOf(INAPP_ONLY, tenant))[0]).toMatchObject({
      status: "skipped",
      error: "channel_not_allowed",
    });
  });
});
