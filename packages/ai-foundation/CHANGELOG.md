# @cosmicdrift/kumiko-ai-foundation

## 0.432.0

### Patch Changes

- dc4aa07: Calls to the current Claude models get a cost instead of an empty column.
  
  <!-- kumiko-changes
  feature: ai-foundation
  type: fix
  title: The price table knows the current Claude models
  detail: Calls to claude-opus-5-6, claude-sonnet-5-6, claude-fable-5-2, claude-opus-5, claude-opus-4-8 and claude-fable-5 were stored without a cost, so the AI calls screen showed nothing and spending looked lower than it was. claude-haiku-5-5 stays without a price, because its rate depends on the length of each prompt.
  -->
- aec85ed: The package descriptions on npm say in plain words what each package is for.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Package descriptions on npm say what each package is for
  detail: Twelve packages have a new `description` in their package.json. No code changes.
  -->
- Updated dependencies [f618d02]
- Updated dependencies [8051594]
- Updated dependencies [20c4c0e]
- Updated dependencies [0799865]
- Updated dependencies [8051594]
- Updated dependencies [dc4aa07]
- Updated dependencies [e8fddbf]
- Updated dependencies [8e32c03]
- Updated dependencies [cdb251a]
- Updated dependencies [f618d02]
- Updated dependencies [f618d02]
- Updated dependencies [f618d02]
- Updated dependencies [ead5184]
- Updated dependencies [097fc11]
- Updated dependencies [1afe590]
- Updated dependencies [37861ff]
- Updated dependencies [a0b91e6]
- Updated dependencies [51f369b]
- Updated dependencies [dc4aa07]
- Updated dependencies [1dfd7b0]
- Updated dependencies [0799865]
- Updated dependencies [aec85ed]
- Updated dependencies [f618d02]
- Updated dependencies [8051594]
- Updated dependencies [8051594]
- Updated dependencies [395f852]
- Updated dependencies [cdb251a]
- Updated dependencies [dc4aa07]
- Updated dependencies [1dfd7b0]
- Updated dependencies [f618d02]
- Updated dependencies [c29d58e]
- Updated dependencies [a171880]
- Updated dependencies [dc4aa07]
- Updated dependencies [0799865]
- Updated dependencies [0799865]
- Updated dependencies [cdb251a]
- Updated dependencies [c29d58e]
- Updated dependencies [f618d02]
- Updated dependencies [c29d58e]
- Updated dependencies [865cec8]
  - @cosmicdrift/kumiko-bundled-features@0.432.0
  - @cosmicdrift/kumiko-types@0.432.0
  - @cosmicdrift/kumiko-framework@0.432.0

## 0.431.0

### Patch Changes

- d9b3cca: The AI calls screen says "Firma" instead of "Mandant" in its German description.
  
  <!-- kumiko-changes
  feature: ai-foundation
  type: fix
  title: German AI calls screen says Firma
  detail: The German description of the AI calls screen says Firma instead of Mandant.
  -->
- 99aa6e6: AI cost, metering and connection fixes: a call with unknown usage is counted as unpriced instead of $0, aborted calls are not sent or billed, and an own connection without a model reports the model the call would really use.
  
  <!-- kumiko-changes
  feature: ai-foundation
  type: fix
  title: Unknown AI call cost is "without price" instead of $0
  detail: A failed or cut-off call without known usage now counts in "calls without a price"; only a call that never left the server costs 0. Already aborted streaming calls are no longer sent. Streamed non-ASCII output is estimated like input, and reasoning tokens of aborted streams are kept. A stream cancelled after [DONE] is recorded as complete. The audio size floor assumes up to 288 kB/s for WAV/FLAC and 40 kB/s for compressed audio, so large recordings book fewer minimum seconds than before. A transcription reservation released while still being made is now returned.
  -->
  
  <!-- kumiko-changes
  feature: ai-foundation
  type: fix
  title: Model picker matches the real call; no credentials in connection descriptions
  detail: Model capabilities of an own connection without a model now follow the adapter default (nothing for OpenAI and compatible servers) instead of the tenant's standard model. The connection option list shows a compatible server's address without user name and password.
  -->
- 251750a: Destroying a tenant can now erase its model profiles.
  
  <!-- kumiko-changes
  feature: ai-provider-openai-compat
  type: breaking
  title: Mount aiProviderOpenAICompatTenantDataFeature next to tenant-lifecycle
  detail: The new ai-provider-openai-compat-tenant-data feature erases a destroyed tenant's model profiles. Without it they stay and the boot only logs a warning.
  affects: apps mounting ai-provider-openai-compat together with tenant-lifecycle
  migration: Add `import { aiProviderOpenAICompatTenantDataFeature } from "@cosmicdrift/kumiko-ai-provider-openai-compat";` and put `aiProviderOpenAICompatTenantDataFeature,` into your feature list next to aiProviderOpenAICompatFeature.
  -->
- a91c571: The assistant points to "AI providers" while nothing is connected.
  
  <!-- kumiko-changes
  feature: ai-agent
  type: improvement
  title: The assistant leads to AI providers while no provider is connected
  detail: With no connection to choose from, an admin now reads "No AI provider is connected yet." with a button to AI providers instead of the empty standard models screen. `capability-availability` reports `hasConnection` next to a text `noModelSelected` for admins.
  -->
- bf9bc78: "Edit" in AI providers opens the provider instead of an empty form, and a row action that forgets its record fails at boot.
  
  <!-- kumiko-changes
  feature: ai-foundation
  type: fix
  title: Edit in AI providers opens the chosen provider
  detail: The pencil opened the empty "New provider" form, so a wrong address or an old key could not be corrected. It now opens the provider of that row, and the address field shows an example with its path. "Open" on a golden example (ai-pipeline) had the same fault.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: A row action that opens a record page without naming the record fails at boot
  detail: A `navigate` rowAction to a `projectionDetail`, or to an `entityEdit` other than the list's own entity form, needs `entityId`. Without it the page opened empty or as a new record. `singleton` targets and actions with `params` are exempt.
  affects: all
  migration: Set `entityId` on the rowAction to the row field that holds the record's id, usually `entityId: "id"`.
  -->
- Updated dependencies [d9b3cca]
- Updated dependencies [ebc9ea7]
- Updated dependencies [7b8e1b2]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [c6d4c3e]
- Updated dependencies [d9b3cca]
- Updated dependencies [c6d4c3e]
- Updated dependencies [e7f1751]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [cb2607b]
- Updated dependencies [c6d4c3e]
- Updated dependencies [80c75c0]
- Updated dependencies [565cb98]
- Updated dependencies [565cb98]
- Updated dependencies [65a8ea5]
- Updated dependencies [e5e8cff]
- Updated dependencies [e7f1751]
- Updated dependencies [838379e]
- Updated dependencies [d9b3cca]
- Updated dependencies [c28f1db]
- Updated dependencies [4da962c]
- Updated dependencies [813398d]
- Updated dependencies [e791d30]
- Updated dependencies [a91c571]
- Updated dependencies [e7f1751]
- Updated dependencies [87b46ca]
- Updated dependencies [d9b3cca]
- Updated dependencies [e5e8cff]
- Updated dependencies [d9b3cca]
- Updated dependencies [4b79d43]
- Updated dependencies [838379e]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [968422d]
- Updated dependencies [e7f1751]
- Updated dependencies [bf9bc78]
- Updated dependencies [598175c]
- Updated dependencies [f25c642]
- Updated dependencies [40aaf41]
- Updated dependencies [a91c571]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [4d948bf]
- Updated dependencies [d9b3cca]
- Updated dependencies [565cb98]
- Updated dependencies [d03a358]
- Updated dependencies [98b8aa7]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [17c5fe6]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [60cf333]
- Updated dependencies [27202bb]
- Updated dependencies [c6d4c3e]
  - @cosmicdrift/kumiko-types@0.431.0
  - @cosmicdrift/kumiko-framework@0.431.0
  - @cosmicdrift/kumiko-bundled-features@0.431.0
