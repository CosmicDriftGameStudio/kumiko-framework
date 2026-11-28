---
"@cosmicdrift/kumiko-framework": patch
---

The preview login redirects to the app's `postAuthLanding` path like a normal login does, and to `/` only when none is set.

<!-- kumiko-changes
feature: auth
type: fix
title: Preview login lands on the postAuthLanding path
detail: After the preview login link signs the owner in, the redirect target is the path from `postAuthLanding` (same validation as the normal login: root-relative only), falling back to `/`. Apps without a dashboard no longer open on a screen without header title and active menu entry.
-->
