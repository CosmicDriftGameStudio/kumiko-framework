# @cosmicdrift/kumiko-ai-tasks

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
  - @cosmicdrift/kumiko-prompt-store@0.432.0

## 0.431.0

### Minor Changes

- 80d5237: The system prompts of `ai-triage` and `ai-extract` live in the prompt-store only. They are now listed there before anyone saved a revision. The config keys `ai-triage:config:triage-system-prompt` and `ai-extract:config:extract-system-prompt` and the exports `TRIAGE_SYSTEM_PROMPT_CONFIG` and `EXTRACT_SYSTEM_PROMPT_CONFIG` are removed.
  
  <!-- kumiko-changes
  feature: ai-tasks
  type: breaking
  title: System prompts of triage and extract are set in the prompt-store only
  detail: Removed are the config keys ai-triage:config:triage-system-prompt and ai-extract:config:extract-system-prompt and the exports TRIAGE_SYSTEM_PROMPT_CONFIG and EXTRACT_SYSTEM_PROMPT_CONFIG. The prompts ai-triage:system and ai-extract:system are now listed in the prompt-store before a first revision exists. A config value that is not copied over is no longer used, without an error; the built-in default prompt applies.
  affects: ai-triage, ai-extract, tenants that changed the prompt through the config key
  migration: Before the bump, signed in as each tenant's TenantAdmin, POST /api/query {"type":"config:query:values","payload":{"keys":["ai-triage:config:triage-system-prompt","ai-extract:config:extract-system-prompt"]}}. A key whose source is tenant-row or system-row holds a custom prompt (source default means nothing to do). Save its value as the tenant's prompt with POST /api/command {"type":"prompt-store:write:edit","payload":{"promptKey":"ai-triage:system","content":"<value>"}} (ai-extract:system for the extract key). A tenant that already has a saved revision for that prompt needs nothing, the revision already wins. A forgotten tenant runs on the default prompt after the bump; the old row stays in the config table unread, so the text can still be recovered from there. Remove imports of the two constants and every seed or app boot override that names the removed keys (a boot override for an unknown key stops the boot). An app that set the triage prompt for all tenants through a boot override mounts createAiTriageFeature({ defaultSystemPrompt }) instead of aiTriageFeature.
  -->

### Patch Changes

- 60cf333: An app can set its own default triage prompt, and a drawer may open a loading form with the row's `id` again.
  
  <!-- kumiko-changes
  feature: ai-tasks
  type: improvement
  title: createAiTriageFeature takes the app's default triage prompt
  detail: createAiTriageFeature({ defaultSystemPrompt }) replaces the built-in prompt for every tenant without a saved revision. aiTriageFeature keeps the built-in one.
  -->
  
  <!-- kumiko-changes
  feature: framework-core
  type: fix
  title: A drawer may pass the row id to a form that loads by its own idParam
  detail: Boot refused `id` in the drawer params with screen/prefill-param-unknown-field when the form's load declares an idParam, although the form still loads by it.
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
- Updated dependencies [251750a]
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
  - @cosmicdrift/kumiko-prompt-store@0.431.0
