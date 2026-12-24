---
"@cosmicdrift/kumiko-bundled-features": patch
---

A notification to an erased person is logged as skipped, not as failed.

<!-- kumiko-changes
feature: channel-in-app
type: fix
title: In-app messages to an erased person count as skipped
detail: The in-app channel could not encrypt a message for a person whose key was erased, so the delivery counted as a failure and the delivery log missed it. The log now shows "skipped" with "No address", and nothing is stored or pushed live. Other errors still count as failed.
migration: None.
-->
