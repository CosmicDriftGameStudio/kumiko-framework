---
"@cosmicdrift/kumiko-framework": patch
---

`kumiko-upgrade --apply` keeps CHANGELOG.md in step when nothing new is pending, and the affects scan no longer resolves a step as not applicable on git's silence alone.

<!-- kumiko-changes
feature: framework
type: fix
title: kumiko-upgrade writes the CHANGELOG section for a canary-to-release bump and keeps its manual statuses current
detail: With no pending entries, `--apply` now writes the CHANGELOG.md section for a real version bump (a canary marker moving to its release) and marks steps it resolved as not applicable in CHANGELOG.md too. A bootstrap run and an explicit `--from` still write no section.
-->

<!-- kumiko-changes
feature: framework
type: fix
title: The affects scan double-checks what git does not find
detail: `git grep` stays silent for folders an outer repo ignores, nested git repos and unreadable files, so a needle it does not report is searched again with a file walk; an unreadable file now leaves the step open. `git grep` runs with `--no-color`, so `color.ui=always` no longer splits a needle. A changeset `affects:` entry such as `managed workflows` is rejected at parse time: name the `kumiko-managed` marker that managed files carry.
-->
