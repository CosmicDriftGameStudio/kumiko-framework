---
"@cosmicdrift/kumiko-ai-pipeline": patch
---

A trial run's example label is stored encrypted, so a name or subject in an app record's label is no longer readable in the database.

<!-- kumiko-changes
feature: ai-pipeline
type: fix
title: A trial run's example label is encrypted like its input and output
detail: exampleLabel of ai-trial-run is now tenant personal data, encrypted under the tenant key in the row and the event. No migration is needed (the column type is unchanged). Runs saved before stay readable; their plaintext label disappears when the run is pruned 30 days after it ran.
affects: saved trial runs on app records and golden cases
-->
