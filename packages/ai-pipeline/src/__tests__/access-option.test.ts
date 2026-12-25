import { describe, expect, test } from "bun:test";
import type { FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { createAiPipelineFeature } from "../feature.ts";

function accessRulesOf(feature: FeatureDefinition): Record<string, unknown> {
  return {
    ...Object.fromEntries(
      Object.entries(feature.writeHandlers).map(([name, def]) => [`write:${name}`, def.access]),
    ),
    ...Object.fromEntries(
      Object.entries(feature.queryHandlers).map(([name, def]) => [`query:${name}`, def.access]),
    ),
    ...Object.fromEntries(
      Object.entries(feature.screens).map(([id, screen]) => [`screen:${id}`, screen.access]),
    ),
  };
}

const DRY_RUN_SURFACE: ReadonlySet<string> = new Set([
  "query:dry-run",
  "write:start-dry-run",
  "query:trial-step-options",
  "query:trial-example-options",
  "query:trial-record-options",
  "query:ai-trial-run:list",
  "query:ai-trial-run:detail",
  "screen:trial-form",
  "screen:trial-run-detail",
  "screen:trial-runs",
]);

const isDryRunSurface = (key: string) => DRY_RUN_SURFACE.has(key);

describe("createAiPipelineFeature access options", () => {
  test("without options the KI-Probelauf is SystemAdmin only and everything else TenantAdmin/SystemAdmin", () => {
    const rules = accessRulesOf(createAiPipelineFeature([]));
    for (const key of DRY_RUN_SURFACE) expect(key in rules).toBe(true);
    const entries = Object.entries(rules);
    expect(entries.length).toBeGreaterThan(20);
    for (const [key, rule] of entries) {
      expect(rule).toEqual(
        isDryRunSurface(key)
          ? { roles: ["SystemAdmin"] }
          : { roles: ["TenantAdmin", "SystemAdmin"] },
      );
    }
  });

  test("the access option replaces every rule outside the KI-Probelauf and leaves the KI-Probelauf alone", () => {
    const access = { roles: ["AiOperator"] } as const;
    const rules = Object.entries(accessRulesOf(createAiPipelineFeature([], { access })));
    for (const [key, rule] of rules) {
      if (isDryRunSurface(key)) expect(rule).toEqual({ roles: ["SystemAdmin"] });
      else expect(rule).toBe(access);
    }
  });

  test("the dryRunAccess option replaces exactly the KI-Probelauf rule", () => {
    const dryRunAccess = { roles: ["AiOperator"] } as const;
    const rules = Object.entries(accessRulesOf(createAiPipelineFeature([], { dryRunAccess })));
    for (const [key, rule] of rules) {
      if (isDryRunSurface(key)) expect(rule).toBe(dryRunAccess);
      else expect(rule).toEqual({ roles: ["TenantAdmin", "SystemAdmin"] });
    }
  });
});
