---
"@cosmicdrift/kumiko-bundled-features": patch
---

Delivery send path: a withdrawal now also stops the recipients a running `notify()` has not served
yet, the hourly limit counts only messages that can go out, a retried WhatsApp send logs the Meta
code, and a shared WhatsApp contact without `wa_id` is only taken from an unambiguous international
number. Target subjects of the delivery log are looked up in parallel, and the collected mail loads
a person's membership and settings once per run.

<!-- kumiko-changes
feature: delivery
type: fix
title: Withdrawal and hourly limit hold during a fan-out
detail: A withdrawal drops everything a running notify() call has not sent yet. Recipients without an address, unsubscribed, blocked or withdrawn no longer use up the hourly limit.
migration: None.
-->

<!-- kumiko-changes
feature: channel-whatsapp
type: fix
title: Retries are logged and display numbers are read strictly
detail: A throttled or transient send failure logs code, HTTP status and Meta code without the phone number. National or "(0)" display numbers of a shared contact are ignored.
migration: None.
-->
