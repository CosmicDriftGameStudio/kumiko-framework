---
"@cosmicdrift/kumiko-guards": patch
---

The licence scan of a worktree without its own `node_modules` also reads the parent workspace that hoists the repo it fell back to, and negated workspace patterns are honoured.

<!-- kumiko-changes
feature: guards
type: fix
title: Licence scan of a worktree without node_modules reads the hoisting parent workspace
detail: A `.wt/` worktree before install fell back to the repo's `node_modules` but skipped the parent workspace that lists the repo as a member, so hoisted packages were never scanned. The parent workspace of the fallback install is read now. A negated workspace pattern such as `!repo` removes its matches, so a parent that excludes the repo is no longer read. README and the check-licenses header describe the scan scope.
-->
