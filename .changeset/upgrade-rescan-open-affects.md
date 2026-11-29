---
"@cosmicdrift/kumiko-framework": patch
---

`kumiko-upgrade --apply` scans the manual steps that are still open from earlier runs against the app again and resolves those the app does not touch as not applicable.

The scan also works in an app directory without git, such as the Studio builder.

<!-- kumiko-changes
feature: framework
type: fix
title: kumiko-upgrade rechecks open manual steps and scans apps without git
detail: Manual steps left open by an earlier apply are scanned against the app again on every apply, and a step whose affects the app never mentions is resolved as not applicable. The scan runs once per apply and falls back to a file walk where git is missing or the directory is no repository, so apps built outside a git checkout no longer keep every step open. Nothing to do for apps.
-->
