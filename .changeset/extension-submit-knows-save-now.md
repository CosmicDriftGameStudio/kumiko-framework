---
"@cosmicdrift/kumiko-renderer": patch
---

The context of an extension submit handler (`useExtensionFormSubmit`) now carries `saveNow`: `true` when the save ran via "Save and close" (or a host-driven saveNow submit), `false` for the normal finish button. Existing handlers ignore the new field.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Extension submit handlers know about "Save and close"
detail: `ExtensionSubmitContext` has a new field `saveNow`. A wizard extension can tell "Save and close" (`saveNow: true`) from the finish button (`saveNow: false`), for example to start follow-up work only on finish.
migration: None. Handlers that only read `entityId` keep working.
-->
