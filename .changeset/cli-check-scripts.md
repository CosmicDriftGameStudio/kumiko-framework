---
"@cosmicdrift/kumiko-cli": patch
---

`kumiko check` no longer reports a missing `prepare` script for an app that sits below another git root.

<!-- kumiko-changes
feature: cli
type: fix
title: The script check does not require prepare below another git root
detail: In a monorepo subfolder `kumiko-managed` does not own `.husky`, so the standard script `prepare` (which points `core.hooksPath` at it) is only required for an app at its git root.
-->
