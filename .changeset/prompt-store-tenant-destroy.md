---
"@cosmicdrift/kumiko-prompt-store": minor
---

Destroying a tenant now completes and erases its prompts, deleting a user keeps them, and the prompt list shows only your own tenant.

<!-- kumiko-changes
feature: prompt-store
type: breaking
title: Mount promptStoreTenantDataFeature next to tenant-lifecycle
detail: Prompt revisions no longer carry a 50 year blockDelete default, so a tenant destruction is no longer parked on destroyHeld because of saved prompts. The new prompt-store-tenant-data feature erases a destroyed tenant's revisions, notes and author ids. Without it they stay and the boot only logs a warning. Deleting a user now always removes just the author id, never the prompt or its note.
affects: apps mounting prompt-store together with tenant-lifecycle
migration: Add `import { promptStoreTenantDataFeature } from "@cosmicdrift/kumiko-prompt-store";` and put `promptStoreTenantDataFeature,` into your feature list next to promptStoreFeature. With data-retention mounted, tenants already parked on destroyHeld resume with the next daily retention run and the destruction sweep, which then erases their prompts too, so mount the feature in the same deploy. If you keep prompt revisions through a tenant retention override for prompt-template-version, that override now needs both keepFor and strategy.
-->

<!-- kumiko-changes
feature: prompt-store
type: fix
title: The prompt list shows only your own tenant
detail: Without row level security a TenantAdmin could see revision numbers, notes and prompt keys saved in the system tenant. The list is now filtered to the caller's tenant.
-->

<!-- kumiko-changes
feature: prompt-store
type: breaking
title: The raw prompt-template-version list and detail queries are removed
detail: Both generic handlers let a TenantAdmin read content and notes of system tenant prompts where row level security is off. `PromptStoreQueries.list` and `PromptStoreQueries.entityDetail` are gone.
affects: callers of prompt-store:query:prompt-template-version:list or prompt-store:query:prompt-template-version:detail
migration: List keys with `prompt-store:query:keys` (`PromptStoreQueries.keys`, optional `limit` and `offset`), list one key's history with `prompt-store:query:revisions` (`PromptStoreQueries.revisions`, `{ promptKey }`), and read the active content with `prompt-store:query:detail` (`PromptStoreQueries.detail`, `{ promptKey }`).
-->
