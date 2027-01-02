---
"@cosmicdrift/kumiko-renderer": patch
---

The native start page reloads when the user comes back to it.

<!-- kumiko-changes
feature: renderer
type: fix
title: The native start page shows the new state after coming back
detail: Every query on the start page, including app cards registered with useRegisterRefetch, reloads on return from another page or a sheet. The old content stays visible meanwhile.
-->
