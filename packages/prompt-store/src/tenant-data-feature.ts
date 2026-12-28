// Kept apart from prompt-store so an install without the tenant-lifecycle pipeline does not pull a
// hard dependency.

import { createForgetTenantRowsHook } from "@cosmicdrift/kumiko-ai-foundation";
import { defineFeature, EXT_TENANT_DATA } from "@cosmicdrift/kumiko-framework/engine";
import {
  PROMPT_STORE_TENANT_DATA_FEATURE_NAME,
  PROMPT_TEMPLATE_VERSION_ENTITY,
} from "./constants.ts";
import { promptTemplateVersionEntity } from "./entity.ts";

export const promptStoreTenantDataFeature = defineFeature(
  PROMPT_STORE_TENANT_DATA_FEATURE_NAME,
  (r) => {
    r.describe(
      "GDPR tenant-destroy coverage for prompt-store: forgets a destroyed tenant's prompt revisions, including content, notes and author ids. Requires `prompt-store` and `tenant-lifecycle`.",
    );
    r.uiHints({
      displayLabel: "Prompt store · Tenant-Destroy",
      category: "compliance",
      recommended: false,
    });
    r.requires({ features: ["prompt-store", "tenant-lifecycle"] });
    r.applyExtension({
      name: EXT_TENANT_DATA,
      entity: PROMPT_TEMPLATE_VERSION_ENTITY,
      destroy: createForgetTenantRowsHook(
        PROMPT_TEMPLATE_VERSION_ENTITY,
        promptTemplateVersionEntity,
      ),
      // Not "app-data": tenants parked on destroyHeld are past that stage and must still be covered
      // when they resume.
      phase: "tenant-row",
    });
  },
);
