---
"@cosmicdrift/kumiko-bundled-features": patch
---

Delivery fixes: a failing mail footer note no longer fails the send, a repeated unsubscribe offers no undo that does nothing, a bounce reported before the send job wrote "sent" stays on the attempt, an active operator pause keeps a lifecycle mail step open, the push test alarm logs the cause and removes dead devices, and an active SystemAdmin sees and controls the system tenant in the notification settings and the unsubscribe plan.

<!-- kumiko-changes
feature: delivery
type: fix
title: Delivery send, unsubscribe and feedback edge cases
detail: The mail footer note falls back to the plain mail when it cannot be read. Unsubscribing a topic that is already off shows no undo button, and an undo token with nothing to restore answers 500. A provider bounce that arrives before the send job keeps the attempt failed. The lifecycle-mails step stays open while an operator hold is active. The push test alarm logs the error kind and deletes a device the provider reports as DeviceNotRegistered. An active SystemAdmin gets the system tenant as a place in the notification settings, set-preference with scope all-memberships and the unsubscribe plan.
migration: None.
-->
