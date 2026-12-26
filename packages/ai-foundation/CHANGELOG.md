# @cosmicdrift/kumiko-ai-foundation

## 0.431.0

### Patch Changes

- d9b3cca: The AI calls screen says "Firma" instead of "Mandant" in its German description.
  
  <!-- kumiko-changes
  feature: ai-foundation
  type: fix
  title: German AI calls screen says Firma
  detail: The German description of the AI calls screen says Firma instead of Mandant.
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
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [e7f1751]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [cb2607b]
- Updated dependencies [65a8ea5]
- Updated dependencies [e7f1751]
- Updated dependencies [d9b3cca]
- Updated dependencies [c28f1db]
- Updated dependencies [4da962c]
- Updated dependencies [e791d30]
- Updated dependencies [a91c571]
- Updated dependencies [e7f1751]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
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
- Updated dependencies [d9b3cca]
- Updated dependencies [98b8aa7]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [27202bb]
  - @cosmicdrift/kumiko-types@0.431.0
  - @cosmicdrift/kumiko-framework@0.431.0
  - @cosmicdrift/kumiko-bundled-features@0.431.0
