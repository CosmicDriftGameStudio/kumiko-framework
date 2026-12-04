---
"@cosmicdrift/kumiko-renderer": patch
---

An action form opened with a handoff that carries submitThrough can be submitted right away, without the user changing a field first.

<!-- kumiko-changes
feature: renderer
type: fix
title: actionForm with a submitThrough handoff is submittable without edits
detail: A form opened through useNavigateWithInitialValues with submitThrough shows its prefilled values as sendable, so the submit button is enabled and no longer reads "no unsaved changes", as long as the hidden required fields are filled.
-->
