---
"@cosmicdrift/kumiko-ai-pipeline": patch
---

Trial runs reject a platform connection, policy activation and rollback check the parameters again, and the policy editor keeps typed input.

<!-- kumiko-changes
feature: ai-pipeline
type: fix
title: Trial runs, policy revisions and golden cases are checked before they are stored or run
detail: A platform connection as override in a trial run is now answered with 422 (ai_pipeline.platform_connection_override) instead of being ignored. Activating or rolling back a policy revision validates its step and parameters against the current rules. A golden case with a null input or expected output is rejected.
affects: trial runs, policy editor, golden cases
-->

<!-- kumiko-changes
feature: ai-pipeline
type: fix
title: The policy editor keeps unsaved input and shows loading errors
detail: Refreshing the data no longer discards what is typed into a step. A failed reload or revision history shows an error instead of replacing or emptying the page.
affects: policy editor
-->
