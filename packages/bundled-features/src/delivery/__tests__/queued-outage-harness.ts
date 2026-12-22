import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  defineWriteHandler,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createChannelInAppFeature } from "../../channel-in-app/feature.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { configValuesTable } from "../../config/table.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { DELIVERY_CHANNEL_EXTENSION, DeliveryHandlers, DeliveryJobs } from "../constants.ts";
import { createDeliveryFeature } from "../feature.ts";
import {
  deliveryAbsencesTable,
  deliveryAttemptsTable,
  deliveryHoldsTable,
  deliveryWithdrawalsTable,
  notificationAddressBlocksTable,
  notificationAddressOptOutsTable,
  notificationPoliciesTable,
  notificationPreferencesTable,
} from "../tables.ts";
import { type CreateDeliveryTestContextOptions, createDeliveryTestContext } from "../testing.ts";
import type { ChannelResult, DeliveryService } from "../types.ts";
import { createRecordingJobRunner, type DispatchedJob } from "./delivery-job-context.ts";
import { scopedForTest } from "./scoped-delivery-service.ts";

export const OUTAGE = "withdraw-probe:notify:outage";
export const outageCipher = createTestEnvelopeCipher();
export const mailsSent: string[] = [];
export const sentCallIds: (string | undefined)[] = [];
export const queuedJobs: DispatchedJob[] = [];
// Lets a test act while a call is still fanning out.
export const mailHooks: {
  afterSend: (() => Promise<void>) | undefined;
  addressless: string | undefined;
} = { afterSend: undefined, addressless: undefined };

const mailProbe = defineFeature("withdraw-mail-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.applyExtension({
    name: DELIVERY_CHANNEL_EXTENSION,
    entity: "email",
    mode: "queued",
    resolve: async (userId: string) =>
      userId === mailHooks.addressless ? null : `${userId}@mail.test`,
    render: async () => ({ html: "<p>x</p>", subject: "x" }),
    send: async (address, _message, ctx): Promise<ChannelResult> => {
      mailsSent.push(address);
      sentCallIds.push(ctx.notifyCallId);
      await mailHooks.afterSend?.();
      return { status: "sent" };
    },
  });
});

const outageApp = defineFeature("withdraw-probe", (r) => {
  r.systemScope();
  r.requires({ features: ["delivery"] });
  r.translations({
    keys: {
      "delivery.category.outages.label": { en: "Outages" },
      "delivery.category.outages.hint": { en: "Outages and their end." },
    },
  });
  r.writeHandler(
    defineWriteHandler({
      name: "resolve",
      schema: z.object({ subjectKey: z.string() }),
      access: { roles: ["User"] },
      systemScope: true,
      handler: async (event, ctx) => {
        await ctx.dispatch.writeAs(
          createSystemUser(event.user.tenantId),
          DeliveryHandlers.withdraw,
          { subjectKey: event.payload.subjectKey },
        );
        return { isSuccess: true as const, data: {} };
      },
    }),
  );
  r.notification({
    name: "outage",
    catalog: {
      kind: "notice",
      category: "outages",
      channels: { inApp: "on", email: "on" },
      timeToLiveMinutes: 24 * 60,
      substitute: true,
    },
  });
});

export type QueuedOutageStack = { readonly stack: TestStack; readonly service: DeliveryService };

export async function setupQueuedOutageStack(
  options: Pick<CreateDeliveryTestContextOptions, "isChannelKilled"> = {},
): Promise<QueuedOutageStack> {
  // One process runs several files that share these lists; what the file before left in them is not this file's.
  mailsSent.length = 0;
  sentCallIds.length = 0;
  queuedJobs.length = 0;
  let service: DeliveryService | undefined;
  const stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createDeliveryFeature(),
      createChannelInAppFeature(),
      mailProbe,
      outageApp,
    ],
    extraContext: (deps) => {
      const ctx = createDeliveryTestContext(deps, {
        jobRunner: createRecordingJobRunner(queuedJobs) as never, // @cast-boundary test-seam — the service only calls dispatch()
        addressCipher: outageCipher,
        ...options,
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
    notificationPoliciesTable,
    notificationAddressOptOutsTable,
    notificationAddressBlocksTable,
    deliveryHoldsTable,
    deliveryWithdrawalsTable,
    deliveryAbsencesTable,
    inAppMessagesTable,
  });
  if (service === undefined) throw new Error("delivery service was not built");
  return { stack, service };
}

export type OutageTarget =
  { readonly to: string | string[] } | { readonly route: { readonly email: string } };

export async function notifyAndQueueOutageMail(
  service: DeliveryService,
  tenantId: TenantId,
  target: OutageTarget,
  subjectKey?: string,
): Promise<Record<string, unknown>> {
  queuedJobs.length = 0;
  mailsSent.length = 0;
  await service.notify(
    OUTAGE,
    {
      ...target,
      ...("route" in target && { recipientId: crypto.randomUUID() }),
      ...(subjectKey !== undefined && { subjectKey }),
      data: { title: "Printer down", body: "Printer 3 does not answer" },
    },
    createSystemUser(tenantId),
    tenantId,
  );
  const job = queuedJobs.find(
    (entry) => entry.name === DeliveryJobs.send && entry.payload["channelName"] === "email",
  );
  if (job === undefined) throw new Error("no email job was queued");
  return job.payload;
}

export async function lastOutageMailAttempt(
  stack: TestStack,
  tenantId: TenantId,
): Promise<string | undefined> {
  const rows = await selectMany<{ status: string; error: string | null }>(
    stack.db,
    deliveryAttemptsTable,
    { notificationType: OUTAGE, tenantId, channel: "email" },
    {
      orderBy: [
        { col: "createdAt", direction: "desc" },
        { col: "id", direction: "desc" },
      ],
      limit: 1,
    },
  );
  const row = rows[0];
  return row === undefined ? undefined : `${row.status}${row.error ? `:${row.error}` : ""}`;
}
