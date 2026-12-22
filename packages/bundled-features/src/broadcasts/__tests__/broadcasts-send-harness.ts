// A stack that really hands people to the delivery: the send job runs per tenant, the queued mails run
// through the delivery's own send job, and the mail channel only records where it was asked to send.

import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createSystemUser,
  defineFeature,
  type FeatureDefinition,
  type JobContext,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTzContext } from "@cosmicdrift/kumiko-framework/time/tz-context";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { createChannelInAppFeature } from "../../channel-in-app/feature.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { configValuesTable } from "../../config/table.ts";
import {
  createDeliveryJobContext,
  createRecordingJobRunner,
  type DispatchedJob,
} from "../../delivery/__tests__/delivery-job-context.ts";
import { scopedForTest } from "../../delivery/__tests__/scoped-delivery-service.ts";
import { runAttemptLogRetention } from "../../delivery/attempt-log-retention.ts";
import {
  DELIVERY_CHANNEL_EXTENSION,
  DELIVERY_KILL_SWITCH_EXTENSION_KEY,
  DeliveryJobs,
} from "../../delivery/constants.ts";
import { createDeliveryFeature } from "../../delivery/feature.ts";
import { deliverySendJob } from "../../delivery/jobs.ts";
import {
  deliveryAttemptsTable,
  deliveryHoldsTable,
  deliveryWithdrawalsTable,
  notificationAddressBlocksTable,
  notificationAddressOptOutsTable,
  notificationPoliciesTable,
  notificationPreferencesTable,
} from "../../delivery/tables.ts";
import { createDeliveryTestContext } from "../../delivery/testing.ts";
import type { ChannelResult, DeliveryService } from "../../delivery/types.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenant } from "../../tenant/seeding.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { BroadcastHandlers, BroadcastQueries } from "../constants.ts";
import { createBroadcastsFeature } from "../feature.ts";
import { sendBroadcasts, startDueBroadcasts } from "../send-job.ts";
import { settleBroadcastResults } from "../settle-results.ts";
import { broadcastRecipientsTable, broadcastsTable } from "../tables.ts";
import {
  firstTenantId,
  type Operator,
  sampleContent,
  secondTenantId,
  seedPerson,
} from "./broadcasts-harness.ts";

export const cipher = createTestEnvelopeCipher();

const mailProbe = defineFeature("broadcast-mail-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.applyExtension({
    name: DELIVERY_CHANNEL_EXTENSION,
    entity: "email",
    mode: "queued",
    resolve: async (userId: string) =>
      peopleWithoutAddress.has(userId) ? null : `${userId}@mail.test`,
    render: async () => ({ html: "<p>x</p>", subject: "x" }),
    send: async (address: string): Promise<ChannelResult> => {
      if (mailProvider.down) return { status: "failed", error: "send_failed" };
      sentMails.push(address);
      return { status: "sent" };
    },
  });
});

export const sentMails: string[] = [];
export const mailProvider = { down: false };
// The delivery's hourly limit per channel and tenant; a new window starts with fresh counters.
export const sendLimits = { maxPerHour: 1_000_000, window: 0 };
// Moves the jobs' clock forward, to get past a wait without waiting.
export const jobClock = { aheadMinutes: 0 };
// Channels an operator has stopped for every tenant.
export const stoppedChannels = new Set<string>();
// People the mail channel finds no address for.
export const peopleWithoutAddress = new Set<string>();
export const queuedJobs: DispatchedJob[] = [];
// People whose hand-over throws, to prove one failing person does not block the rest.
export const failingPeople = new Set<string>();
// Runs between the job reading the state and calling notify, to place a stop exactly there.
export const beforeNotify: { hook: (() => Promise<void>) | undefined } = { hook: undefined };

export function resetSendState(): void {
  sentMails.length = 0;
  mailProvider.down = false;
  queuedJobs.length = 0;
  failingPeople.clear();
  peopleWithoutAddress.clear();
  stoppedChannels.clear();
  sendLimits.maxPerHour = 1_000_000;
  sendLimits.window += 1;
  jobClock.aheadMinutes = 0;
  beforeNotify.hook = undefined;
}

export type SendStack = { readonly stack: TestStack; readonly service: () => DeliveryService };

export async function setupSendStack(
  extra: {
    readonly features?: readonly FeatureDefinition[];
    readonly tables?: Parameters<typeof unsafePushTables>[1];
  } = {},
): Promise<SendStack> {
  let deliveryService: DeliveryService | undefined;
  const stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createDeliveryFeature(),
      createChannelInAppFeature(),
      mailProbe,
      createBroadcastsFeature(),
      ...(extra.features ?? []),
    ],
    extraContext: (deps) => {
      const ctx = createDeliveryTestContext(deps, {
        jobRunner: createRecordingJobRunner(queuedJobs) as never, // @cast-boundary test-seam — the service only calls dispatch()
        idempotencyRedis: deps.redis,
        addressCipher: cipher,
        rateLimit: {
          redis: deps.redis,
          get maxPerHour() {
            return sendLimits.maxPerHour;
          },
          get keyPrefix() {
            return `broadcast-send:rate:${sendLimits.window}`;
          },
        },
        isChannelKilled: async (_tenantId, channelName) => stoppedChannels.has(channelName),
      });
      deliveryService = scopedForTest(ctx.deliveryService);
      return ctx;
    },
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
    notificationPoliciesTable,
    notificationAddressOptOutsTable,
    notificationAddressBlocksTable,
    deliveryHoldsTable,
    deliveryWithdrawalsTable,
    inAppMessagesTable,
    broadcastsTable,
    broadcastRecipientsTable,
    ...extra.tables,
  });
  await seedTenant(stack.db, {
    id: firstTenantId,
    key: `t-${firstTenantId}`,
    name: "Hausverwaltung Berger",
  });
  await seedTenant(stack.db, {
    id: secondTenantId,
    key: `t-${secondTenantId}`,
    name: "Verwaltung Nord",
  });
  return {
    stack,
    service: () => {
      if (deliveryService === undefined) throw new Error("delivery service was not built");
      return deliveryService;
    },
  };
}

function jobContext(send: SendStack, tenant: TenantId): JobContext {
  const base = createDeliveryJobContext({
    stack: send.stack,
    tenantId: tenant,
    cipher,
    extensions: {
      [DELIVERY_KILL_SWITCH_EXTENSION_KEY]: async (_tenant: TenantId, channel: string) =>
        stoppedChannels.has(channel),
    },
  });
  const systemUser = createSystemUser(tenant);
  return {
    ...base,
    systemUser,
    tz: createTzContext({
      tenant: "Europe/Berlin",
      clock: {
        now: () =>
          Temporal.Instant.fromEpochMilliseconds(Date.now() + jobClock.aheadMinutes * 60_000),
      },
    }),
    notify: async (type: string, options: Record<string, unknown> & { to?: string }) => {
      if (typeof options.to === "string" && failingPeople.has(options.to)) {
        throw new Error("provider down");
      }
      await beforeNotify.hook?.();
      return send.service().notify(type, options, systemUser, tenant);
    },
  } as unknown as JobContext; // @cast-boundary test-seam — the job fields the send job reads
}

// The hand-over of one tenant alone, without the platform run that ends a broadcast.
export async function runHandOver(send: SendStack, tenant: TenantId): Promise<void> {
  await sendBroadcasts(jobContext(send, tenant));
}

// One tenant's hand-over followed by the platform's minute run.
export async function runSendJob(send: SendStack, tenant: TenantId): Promise<void> {
  await runHandOver(send, tenant);
  await runStartJob(send);
}

// The platform's minute run; returns the jobs it started.
export async function runStartJob(send: SendStack): Promise<readonly DispatchedJob[]> {
  const started: DispatchedJob[] = [];
  const base = jobContext(send, SYSTEM_TENANT_ID);
  await startDueBroadcasts({
    ...base,
    services: { ...base.services, jobRunner: createRecordingJobRunner(started) },
  } as unknown as JobContext); // @cast-boundary test-seam — the job fields the start job reads
  return started;
}

export async function runSettleJob(send: SendStack): Promise<void> {
  await settleBroadcastResults(jobContext(send, SYSTEM_TENANT_ID));
}

// The delivery's own send job for every mail that waits in the queue, like the worker would run it.
export async function deliverQueuedMails(send: SendStack): Promise<void> {
  const jobs = queuedJobs
    .splice(0)
    .filter(
      (entry) => entry.name === DeliveryJobs.send && entry.payload["channelName"] === "email",
    );
  for (const job of jobs) {
    await deliverySendJob(
      job.payload,
      jobContext(send, String(job.payload["tenantId"]) as TenantId),
    );
  }
}

export async function mailAttemptsOf(
  send: SendStack,
  userId: string,
): Promise<readonly { status: string; error: string | null }[]> {
  return selectMany<{ status: string; error: string | null }>(
    send.stack.db,
    deliveryAttemptsTable,
    { recipientId: userId, channel: "email" },
  );
}

export async function appEntriesOf(send: SendStack, userId: string): Promise<readonly unknown[]> {
  return selectMany(send.stack.db, inAppMessagesTable, { userId });
}

// A broadcast approved and ready for the job: written by `author`, approved by `reviewer`.
export async function approvedBroadcast(
  send: SendStack,
  author: Operator,
  reviewer: Operator,
  content: Record<string, unknown> = sampleContent,
): Promise<string> {
  const { stack } = send;
  const { id } = await stack.http.writeOk<{ id: string }>(
    BroadcastHandlers.create,
    content,
    author,
  );
  const draft = await stack.http.queryOk<{ version: number }>(
    BroadcastQueries.detail,
    { id },
    author,
  );
  await stack.http.writeOk(BroadcastHandlers.submit, { id, version: draft.version }, author);
  const review = await stack.http.queryOk<{ version: number; countNow: number }>(
    BroadcastQueries.detail,
    { id },
    reviewer,
  );
  await stack.http.writeOk(
    BroadcastHandlers.approve,
    { id, version: review.version, expectedCount: review.countNow },
    reviewer,
  );
  return id;
}

export type BroadcastDetail = {
  id: string;
  version: number;
  state: string;
  resultText: string;
  versionText: string;
  resumedText: string;
  stopReason: string;
  sums: Record<string, number> | null;
};

export const detailOf = (send: SendStack, id: string, as: Operator) =>
  send.stack.http.queryOk<BroadcastDetail>(BroadcastQueries.detail, { id }, as);

export async function stopBroadcast(send: SendStack, id: string, as: Operator): Promise<void> {
  await send.stack.http.writeOk(BroadcastHandlers.stop, { id, reason: "Falscher Termin" }, as);
}

export const platformOperator = createTestUser({
  roles: [...access.systemAdmin],
  tenantId: SYSTEM_TENANT_ID,
});

let personCounter = 0;

export async function newMember(send: SendStack, tenant: string): Promise<string> {
  personCounter += 1;
  return seedPerson(send.stack, `Person ${personCounter}`, { tenantId: tenant });
}

// One minute of the whole platform: the send job of both tenants, then the queued mails.
export async function oneMinute(send: SendStack): Promise<void> {
  await runSendJob(send, firstTenantId);
  await runSendJob(send, secondTenantId);
  await deliverQueuedMails(send);
}

let extraTenantCounter = 0;

// A tenant of its own, so a broadcast to this tenant alone reaches nobody a test before it left behind.
export async function seedExtraTenant(send: SendStack): Promise<TenantId> {
  extraTenantCounter += 1;
  const id = testTenantId(8200 + extraTenantCounter);
  await seedTenant(send.stack.db, { id, key: `t-${id}`, name: `Verwaltung ${extraTenantCounter}` });
  return id;
}

export async function tenantMinute(send: SendStack, tenant: TenantId): Promise<void> {
  await runSendJob(send, tenant);
  await deliverQueuedMails(send);
}

export const mailsTo = (userId: string): number =>
  sentMails.filter((address) => address === `${userId}@mail.test`).length;

// The delivery's own retention with a cutoff in the future: nothing of the log is left.
export async function pruneWholeLog(send: SendStack): Promise<void> {
  // Pruning refuses to run ahead of a consumer that has not read the events yet.
  await send.stack.eventDispatcher?.runOnce();
  await runAttemptLogRetention(send.stack.db, {
    olderThan: Temporal.Now.instant().add({ hours: 1 }),
  });
  if ((await selectMany(send.stack.db, deliveryAttemptsTable, {})).length > 0) {
    throw new Error("the delivery log was not pruned");
  }
}
