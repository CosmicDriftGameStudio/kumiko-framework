---
"@cosmicdrift/kumiko-renderer": patch
---

Forms opened with initial values from the app shell (agent "open form", slash-command prefill) are prefilled again.

<!-- kumiko-changes
feature: renderer
type: fix
title: Forms opened with initial values from the app shell are prefilled again
detail: The browser route provider around the routed screen now only swaps the nav API and keeps the app's initial-values handoff slot, so `useNavigateWithInitialValues` called from the shell (agent "open form", slash-command prefill) reaches the form again.
-->
