# @cosmicdrift/kumiko-ai-provider-anthropic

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
- Updated dependencies [0799865]
- Updated dependencies [8051594]
- Updated dependencies [dc4aa07]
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
  - @cosmicdrift/kumiko-framework@0.432.0
  - @cosmicdrift/kumiko-ai-foundation@0.432.0

## 0.431.0

### Patch Changes

- 80d5237: A custom endpoint can no longer exhaust the server's memory or hold a call open, read-aloud respects privacy settings, and model profiles are unique per connection.
  
  <!-- kumiko-changes
  feature: ai-provider-anthropic
  type: fix
  title: Response size limit and a deadline that covers the whole Anthropic call
  detail: Answers, streams and model listings of an endpoint are limited in size. The call deadline now also cuts a body or stream that stalls after the response headers.
  -->
  
  <!-- kumiko-changes
  feature: ai-provider-openai-compat
  type: fix
  title: Response size limits, privacy settings for read-aloud, tool calls without an index
  detail: Answers, error bodies, streams, transcripts, audio and model listings of an endpoint are limited in size. Read-aloud over a connection that requires zero data retention or denies data collection is now rejected instead of sent without that setting. Streamed tool calls of servers that omit the index are no longer merged into one.
  -->
  
  <!-- kumiko-changes
  feature: ai-provider-openai-compat
  type: fix
  title: A connection can have its own model profile next to the tenant-wide one
  detail: The unique index on model profiles now includes the connection. A tenant-wide profile and one for a single connection can exist for the same model and modality.
  migration: Run `kumiko schema generate model-profile-connection-unique` in the app and commit the generated migration. It recreates the table `ai_openai_compat_model_profiles` with the two new unique indexes and rebuilds its rows from the events; until that rebuild has finished, profiles read as missing.
  -->
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [99aa6e6]
- Updated dependencies [ebc9ea7]
- Updated dependencies [251750a]
- Updated dependencies [7b8e1b2]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [a91c571]
- Updated dependencies [d9b3cca]
- Updated dependencies [c6d4c3e]
- Updated dependencies [d9b3cca]
- Updated dependencies [c6d4c3e]
- Updated dependencies [e7f1751]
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
  - @cosmicdrift/kumiko-framework@0.431.0
  - @cosmicdrift/kumiko-bundled-features@0.431.0
  - @cosmicdrift/kumiko-ai-foundation@0.431.0
