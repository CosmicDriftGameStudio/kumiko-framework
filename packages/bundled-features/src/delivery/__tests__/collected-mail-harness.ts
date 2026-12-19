import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import {
  createSystemUser,
  type FeatureDefinition,
  type JobContext,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createTzContext } from "@cosmicdrift/kumiko-framework/time/tz-context";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import type { ConfigAccessor } from "@cosmicdrift/kumiko-types/config";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  authMailRendererFeatures,
  seedAuthMailTemplates,
} from "../../auth-email-password/__tests__/auth-mail-stack.ts";
import type { EmailTransport } from "../../channel-email/types.ts";
import { createChannelInAppFeature } from "../../channel-in-app/feature.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { createConfigAccessorFactory, createConfigFeature } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { createDeliveryFeature } from "../feature.ts";
import {
  deliveryAbsencesTable,
  notificationAddressBlocksTable,
  notificationAddressOptOutsTable,
  notificationPoliciesTable,
  notificationPreferencesTable,
} from "../tables.ts";
import { type CreateDeliveryTestContextOptions, createDeliveryTestContext } from "../testing.ts";
import type { DeliveryService } from "../types.ts";
import {
  createDeliveryJobContext,
  createRecordingJobRunner,
  type DispatchedJob,
} from "./delivery-job-context.ts";
import { createPlainFallbackEmailFeature } from "./plain-email-channel.ts";
import { scopedForTest } from "./scoped-delivery-service.ts";

export const DEADLINES_CATEGORY_TEXTS = {
  "delivery.category.deadlines.label": { en: "Deadlines" },
  "delivery.category.deadlines.hint": { en: "Deadlines and approvals." },
} as const;

export type CollectedMailStack = {
  readonly stack: TestStack;
  readonly service: DeliveryService;
  readonly configFor: (tenantId: TenantId) => ConfigAccessor;
};

export async function setupCollectedMailStack(options: {
  readonly probe: FeatureDefinition;
  readonly transport: EmailTransport;
  readonly queued: DispatchedJob[];
  readonly delivery: CreateDeliveryTestContextOptions;
}): Promise<CollectedMailStack> {
  configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));
  let service: DeliveryService | undefined;
  let configFor: CollectedMailStack["configFor"] | undefined;
  const stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createDeliveryFeature(),
      createChannelInAppFeature(),
      createPlainFallbackEmailFeature({
        transport: options.transport,
        resolveEmail: async (userId: string) => `${userId}@mail.test`,
      }),
      ...authMailRendererFeatures(),
      options.probe,
    ],
    extraContext: (deps) => {
      const configResolver = createConfigResolver();
      const configAccessorFactory = createConfigAccessorFactory(deps.registry, configResolver);
      const tenantConfigFor = (tenantId: TenantId) =>
        configAccessorFactory({
          user: { id: createSystemUser(tenantId).id, tenantId },
          db: createTenantDb({ db: deps.db, tenantId }),
        });
      const ctx = createDeliveryTestContext(deps, {
        tenantConfigFor,
        jobRunner: createRecordingJobRunner(options.queued) as never, // @cast-boundary test-seam — the service only calls dispatch()
        idempotencyRedis: deps.redis,
        ...options.delivery,
      });
      service = scopedForTest(ctx.deliveryService);
      configFor = tenantConfigFor;
      return { ...ctx, configResolver, configAccessorFactory };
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
    deliveryAbsencesTable,
    inAppMessagesTable,
  });
  await seedAuthMailTemplates(stack);
  if (service === undefined || configFor === undefined) {
    throw new Error("delivery service was not built");
  }
  return { stack, service, configFor };
}

export function collectedMailJobContext(
  { stack, service, configFor }: CollectedMailStack,
  options: Omit<Parameters<typeof createDeliveryJobContext>[0], "stack">,
): JobContext {
  const systemUser = createSystemUser(options.tenantId);
  return {
    ...createDeliveryJobContext({ stack, ...options }),
    systemUser,
    config: configFor(options.tenantId),
    // Reads Date.now() so setSystemTime moves the tenant clock too.
    tz: createTzContext({
      tenant: "Europe/Berlin",
      clock: { now: () => Temporal.Instant.fromEpochMilliseconds(Date.now()) },
    }),
    notify: (type: string, notifyOptions: Record<string, unknown>) =>
      service.notify(type, notifyOptions, systemUser, options.tenantId),
  } as unknown as JobContext; // @cast-boundary test-seam — the job fields the collected mail reads
}
