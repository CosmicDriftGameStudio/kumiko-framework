---
"@cosmicdrift/kumiko-server-runtime": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

`KUMIKO_DELIVERY_KILLED_CHANNELS` is now an emergency stop for delivery channels in `runProdApp` and the worker: a comma-separated list of channel names (or `*` for all) sends nothing for any tenant, including sign-in codes and security mails, and the boot log warns that the stop is active. An unknown channel name aborts the start so a typo cannot silently stop nothing. Messages already queued are skipped too: the send job checks the stop again before sending. The stop also holds back the template editor's test mail, the test alarm to devices and the deletion confirmation mail, which bypass the delivery service. The variable appears as optional in the env contract of apps that mount `delivery`, and a change needs a restart.

<!-- kumiko-changes
feature: delivery
type: improvement
title: Emergency stop per delivery channel through an environment variable
detail: `KUMIKO_DELIVERY_KILLED_CHANNELS` (comma-separated channel names, or `*`) makes the prod boot pass `isChannelKilled` to the delivery service. A stopped channel skips every message with "channel_disabled", including sign-in codes and security mails, for all tenants of the app. The boot log warns which channels are stopped; an unknown name aborts the start. Messages already queued are skipped too: the send job checks the stop again before sending. The stop also holds back the template editor's test mail, the test alarm to devices and the deletion confirmation mail, which bypass the delivery service. Read at boot, so a restart applies a change.
migration: None. Unset means no stop.
-->
