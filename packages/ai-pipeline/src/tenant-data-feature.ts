// Kept apart from ai-pipeline (like ai-foundation-tenant-data) so an install without the
// tenant-lifecycle pipeline does not pull a hard dependency.

import { createForgetTenantRowsHook } from "@cosmicdrift/kumiko-ai-foundation";
import { defineFeature, EXT_TENANT_DATA } from "@cosmicdrift/kumiko-framework/engine";
import {
  aiGoldenEntity,
  aiStepPolicyRevisionEntity,
  aiTrialRunEntity,
  GOLDEN_ENTITY_NAME,
} from "./entity.ts";
import { STEP_POLICY_REVISION_ENTITY_NAME } from "./feature.ts";
import { TRIAL_RUN_ENTITY_NAME } from "./trial-run.ts";

export const AI_PIPELINE_TENANT_DATA_FEATURE_NAME = "ai-pipeline-tenant-data";

export const aiPipelineTenantDataFeature = defineFeature(
  AI_PIPELINE_TENANT_DATA_FEATURE_NAME,
  (r) => {
    r.describe(
      "GDPR tenant-destroy coverage for ai-pipeline: forgets a destroyed tenant's saved trial runs, goldens and step policy revisions. Requires `ai-pipeline` and `tenant-lifecycle`.",
    );
    r.uiHints({
      displayLabel: "AI pipeline · Tenant-Destroy",
      category: "compliance",
      recommended: false,
    });
    r.requires({ features: ["ai-pipeline", "tenant-lifecycle"] });
    r.applyExtension({
      name: EXT_TENANT_DATA,
      entity: TRIAL_RUN_ENTITY_NAME,
      destroy: createForgetTenantRowsHook(TRIAL_RUN_ENTITY_NAME, aiTrialRunEntity),
    });
    r.applyExtension({
      name: EXT_TENANT_DATA,
      entity: GOLDEN_ENTITY_NAME,
      destroy: createForgetTenantRowsHook(GOLDEN_ENTITY_NAME, aiGoldenEntity),
    });
    r.applyExtension({
      name: EXT_TENANT_DATA,
      entity: STEP_POLICY_REVISION_ENTITY_NAME,
      destroy: createForgetTenantRowsHook(
        STEP_POLICY_REVISION_ENTITY_NAME,
        aiStepPolicyRevisionEntity,
      ),
    });
  },
);
