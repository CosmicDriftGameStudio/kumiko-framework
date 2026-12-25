// @runtime test
// E2E boot: the demo app with the scriptable mock provider and the seed-token-gated seed routes.
import { aiProviderMockFeature } from "@cosmicdrift/kumiko-ai-foundation/testing";
import { createE2eSeedRoutes } from "@cosmicdrift/kumiko-dev-server/testing";
import { isE2eSeedingEnabled } from "@cosmicdrift/kumiko-testing/e2e/seed-route";
import { bootFieldService } from "../src/app/boot.ts";
import { agentScriptSeeder } from "./_helpers/agent-script-seeder.ts";

await bootFieldService({
  mockProviderFeature: aiProviderMockFeature,
  extraRoutes: isE2eSeedingEnabled()
    ? createE2eSeedRoutes({ extraSeeders: { "agent-script": agentScriptSeeder } })
    : [],
});
