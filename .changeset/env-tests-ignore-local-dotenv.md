---
"@cosmicdrift/kumiko-testing": patch
"@cosmicdrift/kumiko-samples": patch
---

The preload, e2e config and dry-run boot tests no longer pick up a developer's local `.env`.

<!-- kumiko-changes
feature: testing
type: fix
title: Env tests ignore a local .env
detail: The preload and dry-run boot tests start their child process with `bun --no-env-file`, and the infra-default test of defineAppE2eConfig runs in an empty temporary directory. Before, a `.env` in the checkout refilled the variables the tests had removed, so they failed locally while CI stayed green.
-->
