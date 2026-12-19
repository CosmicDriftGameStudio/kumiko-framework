---
"@cosmicdrift/kumiko-bundled-features": patch
---

New feature `broadcasts`: broadcast messages from the operator to all or chosen tenants, with a second person approving and a stop that catches what is already queued. The mail wears the look of the operator (name, logo, color, footer), not of the recipient's administration: a notification catalog entry takes `sender: "platform"` for that, and `isPlatformNotification` from delivery tells whether a type does.

<!-- kumiko-changes
feature: broadcasts
type: improvement
title: Broadcast messages with second approval and stop
detail: A SystemAdmin writes a text, a different SystemAdmin approves it after seeing the text and the checked recipient count. The recipient list is frozen at approval, one job hands the message to delivery person by person (email and in-app entry, category `operator-news`, 14 days). One press on stop withdraws everything still queued and nobody gets anything more by email; continue sends only to those whose mail has not gone out. A mail the delivery holds back (hourly limit, stopped channel) is not counted as the person's own choice: the person keeps waiting for it, and the run of that administration ends until the next minute. A probe goes to the own address only, at most 10 per hour. A daily job copies each mail outcome into the recipient row, so the results stay after the delivery log is pruned, and they also outlive a deleted account or tenant. Subject keys with the prefix `broadcast:` are reserved to this feature.
migration: None. The table `store_broadcast_recipients` and the entity `broadcast` come with the next migration of the app.
-->
