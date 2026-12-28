---
"@cosmicdrift/kumiko-ai-tasks": minor
---

The system prompts of `ai-triage` and `ai-extract` live in the prompt-store only. They are now listed there before anyone saved a revision. The config keys `ai-triage:config:triage-system-prompt` and `ai-extract:config:extract-system-prompt` and the exports `TRIAGE_SYSTEM_PROMPT_CONFIG` and `EXTRACT_SYSTEM_PROMPT_CONFIG` are removed.

<!-- kumiko-changes
feature: ai-tasks
type: breaking
title: System prompts of triage and extract are set in the prompt-store only
detail: Removed are the config keys ai-triage:config:triage-system-prompt and ai-extract:config:extract-system-prompt and the exports TRIAGE_SYSTEM_PROMPT_CONFIG and EXTRACT_SYSTEM_PROMPT_CONFIG. The prompts ai-triage:system and ai-extract:system are now listed in the prompt-store before a first revision exists. A config value that is not copied over is no longer used, without an error; the built-in default prompt applies.
affects: ai-triage, ai-extract, tenants that changed the prompt through the config key
migration: Before the bump, signed in as each tenant's TenantAdmin, POST /api/query {"type":"config:query:values","payload":{"keys":["ai-triage:config:triage-system-prompt","ai-extract:config:extract-system-prompt"]}}. A key whose source is tenant-row or system-row holds a custom prompt (source default means nothing to do). Save its value as the tenant's prompt with POST /api/command {"type":"prompt-store:write:edit","payload":{"promptKey":"ai-triage:system","content":"<value>"}} (ai-extract:system for the extract key). A tenant that already has a saved revision for that prompt needs nothing, the revision already wins. A forgotten tenant runs on the default prompt after the bump; the old row stays in the config table unread, so the text can still be recovered from there. Remove imports of the two constants and every seed or app boot override that names the removed keys (a boot override for an unknown key stops the boot). An app that set the triage prompt for all tenants through a boot override mounts createAiTriageFeature({ defaultSystemPrompt }) instead of aiTriageFeature.
-->
