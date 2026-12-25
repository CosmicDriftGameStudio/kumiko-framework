import { describe, expect, test } from "bun:test";
import { createTenantLifecycleFeature } from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle";
import { BootRuleViolation, type FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { createAiPipelineFeature, defineAiStep } from "../index.ts";
import { aiPipelineTenantDataFeature } from "../tenant-data-feature.ts";

const step = defineAiStep({
  stepKey: "boot-check:step",
  exactOutput: true,
  paramsSchema: z.object({}),
  defaults: { enabled: true, params: {} },
  promptKey: "boot-check:step",
  usedIn: "Tickets › Ticket bearbeiten",
  promptFallbackSettings: { providerId: "alpha" },
  dryRun: async () => ({ output: { ok: true }, usage: { inputTokens: 1, outputTokens: 1 } }),
});

function runLifecycleBootChecks(mounted: readonly FeatureDefinition[]): void {
  for (const check of createTenantLifecycleFeature().bootChecks) check({ features: mounted });
}

describe("ai-pipeline tenant-data boot check", () => {
  test("passes with the tenant-data feature mounted", () => {
    expect(() =>
      runLifecycleBootChecks([createAiPipelineFeature([step]), aiPipelineTenantDataFeature]),
    ).not.toThrow();
  });

  test("rejects ai-pipeline without the tenant-data feature, whose tenant-subject entities then lack a destroy hook", () => {
    let thrown: unknown;
    try {
      runLifecycleBootChecks([createAiPipelineFeature([step])]);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(BootRuleViolation);
    expect(thrown).toMatchObject({
      rule: { id: "tenant-lifecycle/tenant-subject-without-destroy-hook" },
    });
  });
});
