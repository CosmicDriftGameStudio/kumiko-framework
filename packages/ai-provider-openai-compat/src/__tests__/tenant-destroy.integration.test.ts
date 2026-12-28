// Tenant destroy through the real tenant-lifecycle pipeline: the destroyed tenant's model profiles
// are gone, the control tenant's stay.

import { expect, test } from "bun:test";
import {
  aiFoundationTenantDataFeature,
  createAiFoundationFeature,
} from "@cosmicdrift/kumiko-ai-foundation";
import { createConfigAndSecretsTestContext } from "@cosmicdrift/kumiko-ai-foundation/testing";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createDataRetentionFeature } from "@cosmicdrift/kumiko-bundled-features/data-retention";
import { createSecretsFeature } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { createTenantLifecycleFeature } from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle";
import {
  driveDestructionToCompletion,
  seedDestroyingTenant,
} from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle/testing";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { seedTenant } from "@cosmicdrift/kumiko-dev-server/testing";
import { entityTableFromRegistry, selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import {
  aiProviderOpenAICompatFeature,
  aiProviderOpenAICompatTenantDataFeature,
  MODEL_PROFILE_ENTITY_NAME,
  modelProfileEntity,
} from "../index.ts";

const stack = setupTestStackForSuite(() => ({
  features: [
    createConfigFeature(),
    createSecretsFeature(),
    createCapCounterFeature(),
    createUserFeature(),
    createTenantFeature(),
    createComplianceProfilesFeature(),
    createDataRetentionFeature(),
    createTenantLifecycleFeature(),
    createAiFoundationFeature(),
    aiFoundationTenantDataFeature,
    aiProviderOpenAICompatFeature,
    aiProviderOpenAICompatTenantDataFeature,
  ],
  ...createConfigAndSecretsTestContext().stackOptions,
}));

async function seedTenantWithProfile(name: string) {
  const tenant = await seedTenant(stack, { persist: true, name });
  await stack.http.writeOk(
    "ai-provider-openai-compat:write:model-profile:create",
    {
      modality: "text",
      model: "local-llama",
      maxOutputTokens: 4000,
      reasoningApi: false,
      streaming: false,
    },
    tenant.admin.session,
  );
  return tenant.id;
}

const profiles = (tenantId: TenantId) =>
  selectMany(
    stack.db,
    entityTableFromRegistry(stack.registry, MODEL_PROFILE_ENTITY_NAME, modelProfileEntity),
    { tenantId },
  );

test("destroying a tenant erases its model profiles and leaves another tenant's", async () => {
  const target = await seedTenantWithProfile("target");
  const control = await seedTenantWithProfile("control");
  expect(await profiles(target)).toHaveLength(1);

  await seedDestroyingTenant(stack, target);
  expect(await driveDestructionToCompletion(stack, stack.db, target)).toBe("destroyed");

  expect(await profiles(target)).toHaveLength(0);
  expect(await profiles(control)).toHaveLength(1);
});
