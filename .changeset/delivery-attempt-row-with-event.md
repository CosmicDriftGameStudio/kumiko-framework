---
"@cosmicdrift/kumiko-bundled-features": patch
---

The first event of a delivery attempt and its row in the delivery log are written in one transaction. Before, a job triggered by the event could run before the row was there and miss the attempt.

<!-- kumiko-changes
feature: delivery
type: fix
title: A job triggered by a delivery attempt always finds its row
detail: Messages sent inline and skipped ones wrote the event first and the row of the delivery log in a second step. A job listening to `delivery:event:attempt` could run in between and find no row. Both are now committed together, as queued sends already did.
-->
