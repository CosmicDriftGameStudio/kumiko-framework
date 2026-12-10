---
"@cosmicdrift/kumiko-guards": patch
---

`kumiko-guards checks` accepts `--only=<name>[,<name>]` like `guards`.

<!-- kumiko-changes
feature: guards
type: improvement
title: kumiko-guards checks accepts --only=<name>[,<name>]
detail: Runs just the named repo checks, so a repo with legacy findings in other checks can enforce the clean ones in CI. An unknown name fails with the list of known check names, and --only cannot be combined with --write-baseline.
-->
