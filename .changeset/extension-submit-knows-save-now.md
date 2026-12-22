---
"@cosmicdrift/kumiko-renderer": minor
---

The context of an extension submit handler (`useExtensionFormSubmit`) now carries `saveNow`: `true` when the save ran via "Save and close" (or a host-driven saveNow submit), `false` for the normal finish button. Existing handlers need no change; code that calls a handler directly (e.g. tests) must pass `saveNow`.

<!-- kumiko-changes
feature: renderer
type: breaking
title: Extension submit handlers know about "Save and close"
detail: `ExtensionSubmitContext` has a new field `saveNow`. A wizard extension can tell "Save and close" (`saveNow: true`) from the finish button (`saveNow: false`), for example to start follow-up work only on finish.
affects: useExtensionFormSubmit, ExtensionSubmitContext
migration: Handlers need no change. Code that calls a submit handler directly (e.g. tests) must pass `saveNow`, for example `{ entityId, saveNow: false }`.
-->
