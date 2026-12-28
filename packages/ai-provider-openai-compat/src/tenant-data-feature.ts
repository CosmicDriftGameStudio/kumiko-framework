// Kept apart from ai-provider-openai-compat so an install without the tenant-lifecycle pipeline
// does not pull a hard dependency.

import { createForgetTenantRowsHook } from "@cosmicdrift/kumiko-ai-foundation";
import { defineFeature, EXT_TENANT_DATA } from "@cosmicdrift/kumiko-framework/engine";
import { MODEL_PROFILE_ENTITY_NAME, modelProfileEntity } from "./model-profile.ts";

export const AI_PROVIDER_OPENAI_COMPAT_TENANT_DATA_FEATURE_NAME =
  "ai-provider-openai-compat-tenant-data";

export const aiProviderOpenAICompatTenantDataFeature = defineFeature(
  AI_PROVIDER_OPENAI_COMPAT_TENANT_DATA_FEATURE_NAME,
  (r) => {
    r.describe(
      "GDPR tenant-destroy coverage for ai-provider-openai-compat: forgets a destroyed tenant's model profiles. Requires `ai-provider-openai-compat` and `tenant-lifecycle`.",
    );
    r.uiHints({
      displayLabel: "AI provider OpenAI-compatible · Tenant-Destroy",
      category: "compliance",
      recommended: false,
    });
    r.requires({ features: ["ai-provider-openai-compat", "tenant-lifecycle"] });
    r.applyExtension({
      name: EXT_TENANT_DATA,
      entity: MODEL_PROFILE_ENTITY_NAME,
      destroy: createForgetTenantRowsHook(MODEL_PROFILE_ENTITY_NAME, modelProfileEntity),
      // Not "app-data": tenants parked on destroyHeld are past that stage and must still be covered
      // when they resume.
      phase: "tenant-row",
    });
  },
);
