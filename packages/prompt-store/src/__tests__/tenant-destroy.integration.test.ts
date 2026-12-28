// Tenant destroy through the REAL tenant-lifecycle pipeline with data-retention mounted: the
// destruction completes, the target tenant's prompt revisions are gone, the control tenant's stay.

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
  PROMPT_TEMPLATE_VERSION_ENTITY,
  PromptStoreHandlers,
  promptStoreFeature,
  promptStoreTenantDataFeature,
  promptTemplateVersionEntity,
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
    promptStoreFeature,
    promptStoreTenantDataFeature,
  ],
  ...createConfigAndSecretsTestContext().stackOptions,
}));

async function seedTenantWithPrompt(name: string) {
  const tenant = await seedTenant(stack, { persist: true, name });
  await stack.http.writeOk(
    PromptStoreHandlers.edit,
    { promptKey: "tenant-destroy:prompt", content: `prompt of ${name}`, note: "why" },
    tenant.admin.session,
  );
  return tenant.id;
}

const revisions = (tenantId: TenantId) =>
  selectMany(
    stack.db,
    entityTableFromRegistry(
      stack.registry,
      PROMPT_TEMPLATE_VERSION_ENTITY,
      promptTemplateVersionEntity,
    ),
    { tenantId },
  );

test("destroying a tenant erases its prompt revisions and leaves another tenant's", async () => {
  const target = await seedTenantWithPrompt("target");
  const control = await seedTenantWithPrompt("control");
  expect(await revisions(target)).toHaveLength(1);

  await seedDestroyingTenant(stack, target);
  expect(await driveDestructionToCompletion(stack, stack.db, target)).toBe("destroyed");

  expect(await revisions(target)).toHaveLength(0);
  expect(await revisions(control)).toHaveLength(1);
});
