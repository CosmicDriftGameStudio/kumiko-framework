// Kept apart from ai-foundation (like files-tenant-data) so an install without the
// tenant-lifecycle pipeline does not pull a hard dependency. Once tenant-lifecycle is mounted,
// its boot check requires a destroy hook for ai-connection's tenant-subject `apiKey`.

import { defineFeature, EXT_TENANT_DATA } from "@cosmicdrift/kumiko-framework/engine";
import { AI_CONNECTION_ENTITY, AI_MODEL_CATALOG_ENTITY } from "./connections/entities.ts";
import {
  aiConnectionTenantDestroyHook,
  aiModelCatalogTenantDestroyHook,
} from "./connections/tenant-destroy-hooks.ts";
import { FEATURE_NAME } from "./foundation-options.ts";

export const AI_FOUNDATION_TENANT_DATA_FEATURE_NAME = "ai-foundation-tenant-data";

export const aiFoundationTenantDataFeature = defineFeature(
  AI_FOUNDATION_TENANT_DATA_FEATURE_NAME,
  (r) => {
    r.describe(
      "GDPR tenant-destroy coverage for ai-foundation: forgets a destroyed tenant's AI connections (including the encrypted apiKey) and their model catalogs. Requires `ai-foundation` and `tenant-lifecycle`.",
    );
    r.uiHints({
      displayLabel: "AI connections · Tenant-Destroy",
      category: "compliance",
      recommended: false,
    });
    r.requires({ features: [FEATURE_NAME, "tenant-lifecycle"] });
    r.applyExtension({
      name: EXT_TENANT_DATA,
      entity: AI_CONNECTION_ENTITY,
      destroy: aiConnectionTenantDestroyHook,
    });
    r.applyExtension({
      name: EXT_TENANT_DATA,
      entity: AI_MODEL_CATALOG_ENTITY,
      destroy: aiModelCatalogTenantDestroyHook,
    });
  },
);
