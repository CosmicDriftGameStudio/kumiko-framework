---
"@cosmicdrift/kumiko-bundled-features": patch
---

A rebuild of the delivery log keeps the date of every attempt.

<!-- kumiko-changes
feature: delivery
type: fix
title: A rebuild of the delivery log keeps the date of every attempt
detail: The `delivery-log` projection left `created_at` to the database default, so a rebuild (a migration with a rebuild marker, the PII backfill) stamped every old attempt with the time of the rebuild. Old failures then looked new, alerts on failed mails fired again, and the attempt log retention kept the rows for another full period. The date now comes from the event.
affects: store_delivery_attempts.created_at
migration: Nothing to change in code. A log that was rebuilt before this version shows the rebuild time; rebuild `delivery:projection:delivery-log` once more to restore the real dates.
-->
