# @cosmicdrift/kumiko-ai-pipeline

## 0.432.0

### Patch Changes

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
- Updated dependencies [72ad680]
- Updated dependencies [0799865]
- Updated dependencies [8051594]
- Updated dependencies [dc4aa07]
- Updated dependencies [c29d58e]
- Updated dependencies [dc4aa07]
- Updated dependencies [e8fddbf]
- Updated dependencies [f1cb54c]
- Updated dependencies [8e32c03]
- Updated dependencies [c29d58e]
- Updated dependencies [cdb251a]
- Updated dependencies [f618d02]
- Updated dependencies [f618d02]
- Updated dependencies [f618d02]
- Updated dependencies [ead5184]
- Updated dependencies [097fc11]
- Updated dependencies [1afe590]
- Updated dependencies [37861ff]
- Updated dependencies [d525583]
- Updated dependencies [a0b91e6]
- Updated dependencies [51f369b]
- Updated dependencies [dc4aa07]
- Updated dependencies [1dfd7b0]
- Updated dependencies [0799865]
- Updated dependencies [aec85ed]
- Updated dependencies [f618d02]
- Updated dependencies [8051594]
- Updated dependencies [8051594]
- Updated dependencies [ca7ff5a]
- Updated dependencies [8051594]
- Updated dependencies [395f852]
- Updated dependencies [cdb251a]
- Updated dependencies [dc4aa07]
- Updated dependencies [1dfd7b0]
- Updated dependencies [f618d02]
- Updated dependencies [c29d58e]
- Updated dependencies [8e32c03]
- Updated dependencies [a171880]
- Updated dependencies [dc4aa07]
- Updated dependencies [0799865]
- Updated dependencies [0799865]
- Updated dependencies [c29d58e]
- Updated dependencies [c29d58e]
- Updated dependencies [cdb251a]
- Updated dependencies [8051594]
- Updated dependencies [c29d58e]
- Updated dependencies [f618d02]
- Updated dependencies [c29d58e]
- Updated dependencies [c29d58e]
- Updated dependencies [865cec8]
  - @cosmicdrift/kumiko-bundled-features@0.432.0
  - @cosmicdrift/kumiko-renderer@0.432.0
  - @cosmicdrift/kumiko-types@0.432.0
  - @cosmicdrift/kumiko-framework@0.432.0
  - @cosmicdrift/kumiko-ai-foundation@0.432.0
  - @cosmicdrift/kumiko-prompt-store@0.432.0

## 0.431.0

### Patch Changes

- 80d5237: Trial runs reject a platform connection, policy activation and rollback check the parameters again, and the policy editor keeps typed input.
  
  <!-- kumiko-changes
  feature: ai-pipeline
  type: fix
  title: Trial runs, policy revisions and golden cases are checked before they are stored or run
  detail: A platform connection as override in a trial run is now answered with 422 (ai_pipeline.platform_connection_override) instead of being ignored. Activating or rolling back a policy revision validates its step and parameters against the current rules. A golden case with a null input or expected output is rejected.
  -->
  
  <!-- kumiko-changes
  feature: ai-pipeline
  type: fix
  title: The policy editor keeps unsaved input and shows loading errors
  detail: Refreshing the data no longer discards what is typed into a step. A failed reload or revision history shows an error instead of replacing or emptying the page.
  -->
- c7202b3: A trial run's example label is stored encrypted, so a name or subject in an app record's label is no longer readable in the database.
  
  <!-- kumiko-changes
  feature: ai-pipeline
  type: fix
  title: A trial run's example label is encrypted like its input and output
  detail: exampleLabel of ai-trial-run is now tenant personal data, encrypted under the tenant key in the row and the event. No migration is needed (the column type is unchanged). Runs saved before stay readable; their plaintext label disappears when the run is pruned 30 days after it ran.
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
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [99aa6e6]
- Updated dependencies [ebc9ea7]
- Updated dependencies [251750a]
- Updated dependencies [d9b3cca]
- Updated dependencies [7b8e1b2]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [a91c571]
- Updated dependencies [d9b3cca]
- Updated dependencies [c6d4c3e]
- Updated dependencies [d9b3cca]
- Updated dependencies [c6d4c3e]
- Updated dependencies [e5e8cff]
- Updated dependencies [e7f1751]
- Updated dependencies [38cdf97]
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
- Updated dependencies [d9b3cca]
- Updated dependencies [c28f1db]
- Updated dependencies [4da962c]
- Updated dependencies [0c9a406]
- Updated dependencies [813398d]
- Updated dependencies [e791d30]
- Updated dependencies [a91c571]
- Updated dependencies [e7f1751]
- Updated dependencies [87b46ca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [e5e8cff]
- Updated dependencies [d9b3cca]
- Updated dependencies [4b79d43]
- Updated dependencies [838379e]
- Updated dependencies [d9b3cca]
- Updated dependencies [bea9de4]
- Updated dependencies [d9b3cca]
- Updated dependencies [251750a]
- Updated dependencies [d9b3cca]
- Updated dependencies [968422d]
- Updated dependencies [e7f1751]
- Updated dependencies [bf9bc78]
- Updated dependencies [598175c]
- Updated dependencies [e5e8cff]
- Updated dependencies [f25c642]
- Updated dependencies [40aaf41]
- Updated dependencies [a91c571]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [e33c839]
- Updated dependencies [4d948bf]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [565cb98]
- Updated dependencies [d03a358]
- Updated dependencies [98b8aa7]
- Updated dependencies [d9b3cca]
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
  - @cosmicdrift/kumiko-renderer@0.431.0
  - @cosmicdrift/kumiko-bundled-features@0.431.0
  - @cosmicdrift/kumiko-ai-foundation@0.431.0
  - @cosmicdrift/kumiko-prompt-store@0.431.0
