---
"@cosmicdrift/kumiko-ai-provider-openai-compat": minor
"@cosmicdrift/kumiko-ai-foundation": patch
---

Destroying a tenant can now erase its model profiles.

<!-- kumiko-changes
feature: ai-provider-openai-compat
type: breaking
title: Mount aiProviderOpenAICompatTenantDataFeature next to tenant-lifecycle
detail: The new ai-provider-openai-compat-tenant-data feature erases a destroyed tenant's model profiles. Without it they stay and the boot only logs a warning.
affects: apps mounting ai-provider-openai-compat together with tenant-lifecycle
migration: Add `import { aiProviderOpenAICompatTenantDataFeature } from "@cosmicdrift/kumiko-ai-provider-openai-compat";` and put `aiProviderOpenAICompatTenantDataFeature,` into your feature list next to aiProviderOpenAICompatFeature.
-->
