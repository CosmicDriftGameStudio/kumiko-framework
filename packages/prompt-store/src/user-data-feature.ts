// Provides the EXT_USER_DATA export/delete hooks for the
// prompt-template-version entity as a standalone feature — mount it
// alongside promptStoreFeature + user-data-rights when an app needs prompt
// revisions in its GDPR export/forget pipeline. Kept separate from
// promptStoreFeature so consumers without the user-data-rights stack don't
// pull a hard dependency.
//
// Mount this alongside prompt-store + user-data-rights whenever an app
// wires prompt-store in and also mounts user-data-rights — forgetting to do
// so is no longer a silent gap: user-data-rights' own boot-check
// (validateGdprPiiHookCoverage) rejects boot if prompt-store's `authorId`
// (subjectRef) has no EXT_USER_DATA hook registered while user-data-rights is
// mounted (regression-tested in __tests__/boot-checks.test.ts).

import { defineFeature, EXT_USER_DATA } from "@cosmicdrift/kumiko-framework/engine";
import { PROMPT_TEMPLATE_VERSION_ENTITY } from "./constants.ts";
import {
  promptTemplateVersionDeleteHook,
  promptTemplateVersionExportHook,
} from "./hooks/prompt-template-version.userdata-hook.ts";

export const promptStoreUserDataFeature = defineFeature("prompt-store-user-data", (r) => {
  r.describe(
    "GDPR (Art. 20 export / Art. 17 erasure) coverage for prompt-store's `prompt-template-version` entity. Mounts the EXT_USER_DATA export + delete hooks so a TenantAdmin's authored prompt revisions are included in the data export; `delete` hard-purges them, `anonymize` severs the author link but keeps content/note (the tenant's live/historical prompt config). Kept separate from `prompt-store` so consumers without the user-data-rights pipeline don't pull a hard dependency — requires `prompt-store`, `user-data-rights`.",
  );
  r.requires({ features: ["prompt-store", "user-data-rights"] });
  r.applyExtension({
    name: EXT_USER_DATA,
    entity: PROMPT_TEMPLATE_VERSION_ENTITY,
    export: promptTemplateVersionExportHook,
    delete: promptTemplateVersionDeleteHook,
  });
});
