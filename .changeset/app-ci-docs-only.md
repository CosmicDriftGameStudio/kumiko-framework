---
"@cosmicdrift/kumiko-dev-server": patch
---

App CI skips integration and e2e for docs-only pull requests. The managed ci.yml gains a `changes` job; `kumiko sync-managed --write` picks it up, and the required checks keep reporting.

<!-- kumiko-changes
feature: dev-server
type: improvement
title: App CI skips integration and e2e for docs-only pull requests
detail: Managed ci.yml gains a `changes` job that passes `docs-only` to the infra reusables (reusables-v3.2.0). Run `kumiko sync-managed --write` to pick it up; required checks keep reporting.
-->
