---
"@cosmicdrift/kumiko-testing": patch
---

When `bun dev` stops on a missing required column, the message now shows how to migrate the dev database and keep its data.

<!-- kumiko-changes
feature: testing
type: fix
title: A renamed required field no longer sends you to drop the dev database
detail: bun dev stops when a required column without a default is missing in its database, for example after a rename. The message used to name only dropdb. It now shows first how to keep the data (a default, or an eventMigrations step plus a migration applied to the dev database), and names dropdb as the way out when the data does not matter.
-->
