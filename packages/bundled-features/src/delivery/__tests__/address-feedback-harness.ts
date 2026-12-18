import { createSystemDbView, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  type JobContext,
  type NotifyJobDispatcher,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createConfigFeature } from "../../config/feature.ts";
import { configValuesTable } from "../../config/table.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { DELIVERY_CHANNEL_EXTENSION, DeliveryJobs } from "../constants.ts";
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
import type { ChannelContext, ChannelResult, DeliveryService } from "../types.ts";
import { scopedForTest } from "./scoped-delivery-service.ts";

export const NOTICE = "fb:notify:notice";
export const SECURITY = "fb:notify:security";
// Declared without a catalog entry, like the older notifications of an app.
export const PLAIN = "fb:notify:plain";

// One queued "email" channel that records what it sends; the job is run by the test itself.
export const sentMails: { address: string; attemptId: string | undefined }[] = [];
const probeEmail = defineFeature("probe-email", (r) => {
  r.requires({ features: ["delivery"] });
  r.applyExtension({
    name: DELIVERY_CHANNEL_EXTENSION,
    entity: "email",
    mode: "queued",
    resolve: async (userId: string) => `${userId}@probe.test`,
    render: async () => ({ html: "<p>x</p>", subject: "x" }),
    send: async (address: string, _m: unknown, ctx: ChannelContext): Promise<ChannelResult> => {
      sentMails.push({ address, attemptId: ctx.deliveryAttemptId });
      return { status: "sent" };
    },
  });
});

// An inline channel (no queue) that a hold can never catch; it only exists so the hold options can leave it out.
const probeInApp = defineFeature("probe-in-app", (r) => {
  r.requires({ features: ["delivery"] });
  r.applyExtension({
    name: DELIVERY_CHANNEL_EXTENSION,
    entity: "inApp",
    mode: "inline",
    send: async (): Promise<ChannelResult> => ({ status: "sent" }),
  });
});

const catalogFeature = defineFeature("fb", (r) => {
  r.requires({ features: ["delivery"] });
  r.notification({
    name: "banner",
    catalog: {
      kind: "notice",
      category: "updates",
      channels: { inApp: "on" },
      timeToLiveMinutes: 60,
    },
  });
  r.notification({
    name: "notice",
    catalog: {
      kind: "notice",
      category: "updates",
      channels: { email: "on" },
      timeToLiveMinutes: 60,
    },
  });
  r.notification({ name: "plain" });
  r.notification({
    name: "security",
    catalog: {
      kind: "security",
      category: "account",
      channels: { email: "on" },
      timeToLiveMinutes: 60,
    },
  });
});

export type Dispatched = { name: string; payload: Record<string, unknown>; done?: boolean };

const silentLog: Logger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
  child: () => silentLog,
};

export type FeedbackHarness = {
  readonly stack: TestStack;
  readonly service: DeliveryService;
  readonly dispatched: Dispatched[];
  readonly delays: number[];
  readonly newMember: (tenantId: TenantId, email: string) => Promise<string>;
  readonly runSendJobs: (tenantId: TenantId, canDefer?: boolean) => Promise<void>;
  readonly attemptsOf: (type: string, tenantId?: TenantId) => Promise<readonly AttemptRow[]>;
};

export type AttemptRow = {
  readonly id: string;
  readonly tenantId: string;
  readonly channel: string;
  readonly status: string;
  readonly error: string | null;
  readonly confirmed: boolean | null;
  readonly addressHash: string | null;
  readonly recipientAddress: string | null;
};

export async function setupFeedbackHarness(): Promise<FeedbackHarness> {
  const dispatched: Dispatched[] = [];
  const delays: number[] = [];
  const runner: NotifyJobDispatcher = {
    async dispatch(name, payload) {
      dispatched.push({ name, payload });
      return "stub-job-id";
    },
  };
  const cipher = createTestEnvelopeCipher();
  let service: DeliveryService | undefined;
  const stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createDeliveryFeature(),
      probeEmail,
      probeInApp,
      catalogFeature,
    ],
    extraContext: (deps) => {
      const ctx = createDeliveryTestContext(deps, {
        jobRunner: runner as never, // @cast-boundary test-seam — the service only calls dispatch()
        addressCipher: cipher,
      });
      service = scopedForTest(ctx.deliveryService);
      return ctx;
    },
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
  if (service === undefined) throw new Error("delivery service was not built");
  const boundService = service;
  let counter = 0;

  function jobContext(tenantId: TenantId, canDefer: boolean): JobContext {
    return {
      canDefer,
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

  return {
    stack,
    service: boundService,
    dispatched,
    delays,
    async newMember(tenantId, email) {
      counter += 1;
      const { id } = await seedUser(stack.db, {
        email,
        displayName: `Member ${counter}`,
        passwordHash: "x",
        emailVerified: true,
      });
      await seedTenant(stack.db, { id: tenantId, key: `t-${tenantId}`, name: "Tenant" });
      await seedTenantMembership(stack.db, { userId: id, tenantId, roles: ["Member"] });
      return id;
    },
    async runSendJobs(tenantId, canDefer = true) {
      // A job that deferred stays pending, like in the real runner; a finished one is not rerun.
      const jobs = dispatched.filter(
        (entry) =>
          entry.name === DeliveryJobs.send && !entry.done && entry.payload["tenantId"] === tenantId,
      );
      for (const job of jobs) {
        const deferredBefore = delays.length;
        await deliverySendJob(job.payload, jobContext(tenantId, canDefer));
        job.done = delays.length === deferredBefore;
      }
    },
    async attemptsOf(type, tenantId) {
      const rows = await selectMany<AttemptRow>(stack.db, deliveryAttemptsTable, {
        notificationType: type,
        ...(tenantId !== undefined && { tenantId }),
      });
      return rows;
    },
  };
}

export function notifyMember(
  harness: FeedbackHarness,
  tenantId: TenantId,
  type: string,
  userId: string,
) {
  return harness.service.notify(
    type,
    { to: userId, data: { title: "T", body: "B" } },
    createSystemUser(tenantId),
    tenantId,
  );
}
