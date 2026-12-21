---
"@cosmicdrift/kumiko-bundled-features": patch
---

A notification that never goes by mail no longer blocks "collected" and "when unread" for the mail of its category.

<!-- kumiko-changes
feature: delivery
type: fix
title: Mail modes of a category ignore notifications without a mail channel
detail: The settings pages and the write handlers for own choices and team defaults ask only the notifications that use the channel whether it may wait. Before, a push-only notification in the category made the choice fail with collected_not_possible.
migration: None.
-->
