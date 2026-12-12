---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
---

A notification with `requiresOptIn: true` reaches a user only through an explicit enabled preference for the channel.

<!-- kumiko-changes
feature: delivery
type: improvement
title: requiresOptIn notifications are sent only to users who explicitly opted in
detail: A notification declared with requiresOptIn: true is delivered only when the user has an enabled preference row for exactly that type and channel; no preference, a wildcard preference, critical priority or an address-only route never counts as consent. Consent is the existing set-preference handler with enabled: true.
-->
