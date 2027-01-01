---
"@cosmicdrift/kumiko-framework": patch
---

`kumiko-upgrade --apply` no longer marks a step as not applicable when its `affects` entry is a phrase such as "apps mounting x together with y".

<!-- kumiko-changes
feature: framework
type: fix
title: kumiko-upgrade keeps steps open that name affected apps in words
detail: In 0.431.0 several breaking entries describe the affected apps in words. The scan searched for that text, found it in no file and recorded the step as not applicable, among them mounting aiProviderOpenAICompatTenantDataFeature and promptStoreTenantDataFeature, the removal of the raw prompt-template-version list and detail queries (prompt-store), a color input that can no longer be marked required (renderer), sensitive fields that can no longer be mailed or auto-filled (framework) and triage/extract prompts that are set in the prompt-store only (ai-tasks). Such a step now stays open until you resolve it. Entries an earlier run already recorded are not reopened. If you ran --apply on 0.431.0, check `resolvedManual` in `.kumiko/upgrade-state.json` for `not-applicable` entries whose `reason` quotes a description in words (`no file in the app mentions "apps mounting ..."`).
-->
