---
"@cosmicdrift/kumiko-ai-tasks": patch
"@cosmicdrift/kumiko-framework": patch
---

An app can set its own default triage prompt, and a drawer may open a loading form with the row's `id` again.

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
