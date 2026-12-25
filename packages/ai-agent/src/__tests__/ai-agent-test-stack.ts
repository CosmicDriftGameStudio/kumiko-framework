import {
  aiAgentConversationEntity,
  aiAgentPermissionEntity,
  aiAgentToolCallEntity,
  aiAgentTurnEntity,
} from "@cosmicdrift/kumiko-ai-agent";
import { createConfigAndSecretsTestContext } from "@cosmicdrift/kumiko-ai-foundation/testing";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  configValuesTable,
  createConfigFeature,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsFeature,
  tenantSecretsTable,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createTenantFeature, tenantEntity } from "@cosmicdrift/kumiko-bundled-features/tenant";
import {
  type SetupAppTestStackOptions,
  setupAppTestStack,
} from "@cosmicdrift/kumiko-dev-server/testing";
import type { EntityDefinition, FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import {
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";

type AiAgentTestStackOptions = Pick<
  SetupAppTestStackOptions,
  "dbPoolMax" | "now" | "rateLimitNowMs"
> & {
  /** Entities of the suite's own features that need a table. */
  readonly entities?: readonly EntityDefinition[];
};

// `features` are ai-foundation, the agent under test and the suite's mocks; the platform features
// the agent needs are mounted here.
export async function setupAiAgentTestStack(
  features: readonly FeatureDefinition[],
  { entities = [], ...stackOptions }: AiAgentTestStackOptions = {},
): Promise<TestStack> {
  const stack = await setupAppTestStack(
    [
      createConfigFeature(),
      createTenantFeature(),
      createSecretsFeature(),
      createCapCounterFeature(),
      promptStoreFeature,
      ...features,
    ],
    { ...createConfigAndSecretsTestContext().stackOptions, ...stackOptions },
  );

  for (const entity of [
    tenantEntity,
    aiAgentTurnEntity,
    aiAgentConversationEntity,
    aiAgentToolCallEntity,
    aiAgentPermissionEntity,
    ...entities,
  ]) {
    await unsafeCreateEntityTable(stack.db, entity);
  }
  await unsafeCreateEntityTable(stack.db, promptTemplateVersionEntity, "prompt-template-version");
  await unsafePushTables(stack.db, { configValuesTable, tenant_secrets: tenantSecretsTable });
  return stack;
}
