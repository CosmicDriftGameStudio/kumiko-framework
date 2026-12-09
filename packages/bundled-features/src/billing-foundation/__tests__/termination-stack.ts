// Shared test stack for the § 312k termination tests: billing-foundation with consumerProtection
// on top of the features its mails and pages need.

import type { FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import {
  setupTestStack,
  type TestStack,
  testRunQueueNamePrefix,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  createChannelEmailFeature,
  type createInMemoryTransport,
} from "../../channel-email/index.ts";
import {
  createComplianceProfilesFeature,
  tenantComplianceProfileEntity,
} from "../../compliance-profiles/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { notificationPreferenceEntity } from "../../delivery/tables.ts";
import { createRendererFoundationFeature } from "../../renderer-foundation/feature.ts";
import { createRendererMailHtmlFeature } from "../../renderer-mail-html/index.ts";
import { createTemplateResolverApi } from "../../template-resolver/api.ts";
import { createTemplateResolverFeature } from "../../template-resolver/feature.ts";
import { templateResourceEntity } from "../../template-resolver/table.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { createBillingFoundationFeature } from "../feature.ts";
import type { BillingPlanCatalog, ConsumerProtectionOptions } from "../types.ts";

export type StackAnonymousAccess = NonNullable<
  Parameters<typeof setupTestStack>[0]["anonymousAccess"]
>;

export type TerminationTestStackOptions = {
  readonly emailTransport: ReturnType<typeof createInMemoryTransport>;
  readonly consumerProtection: ConsumerProtectionOptions;
  readonly routes: NonNullable<Parameters<typeof setupTestStack>[0]["extraRoutes"]>;
  readonly anonymousAccess: StackAnonymousAccess;
  readonly queueNameSuffix: string;
  readonly catalog?: BillingPlanCatalog;
  readonly now?: () => Temporal.Instant;
  readonly extraFeatures?: readonly FeatureDefinition[];
};

export async function createTerminationTestStack(
  options: TerminationTestStackOptions,
): Promise<TestStack> {
  const stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createTemplateResolverFeature(),
      createRendererFoundationFeature(),
      createRendererMailHtmlFeature(),
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport: options.emailTransport,
        resolveEmail: async () => "unused@test.local",
      }),
      createBillingFoundationFeature({
        baseUrl: "https://app.example.com",
        ...(options.catalog !== undefined && { catalog: options.catalog }),
        ...(options.now !== undefined && { now: options.now }),
        consumerProtection: options.consumerProtection,
      }),
      ...(options.extraFeatures ?? []),
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      templateResolver: createTemplateResolverApi(deps.db, deps.registry),
    }),
    extraRoutes: options.routes,
    anonymousAccess: options.anonymousAccess,
    jobs: {
      consumerLane: "worker",
      queueNamePrefix: testRunQueueNamePrefix(options.queueNameSuffix),
    },
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, tenantComplianceProfileEntity);
  await unsafeCreateEntityTable(stack.db, templateResourceEntity);
  await unsafeCreateEntityTable(stack.db, notificationPreferenceEntity);
  return stack;
}
