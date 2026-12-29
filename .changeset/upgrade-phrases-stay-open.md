---
"@cosmicdrift/kumiko-framework": patch
---

`kumiko-upgrade --apply` no longer marks a step as not applicable when its `affects` entry is a phrase such as "apps mounting x together with y".

<!-- kumiko-changes
feature: framework
type: fix
title: kumiko-upgrade keeps steps open that name affected apps in words
detail: In 0.431.0 seven breaking entries describe the affected apps in words. The scan searched for that text, found it in no file and recorded the step as not applicable, among them mounting aiProviderOpenAICompatTenantDataFeature and promptStoreTenantDataFeature. Such a step now stays open until you resolve it. Entries an earlier run already recorded are not reopened.
-->
