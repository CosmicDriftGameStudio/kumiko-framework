---
"@cosmicdrift/kumiko-bundled-features": patch
---

An app with an empty secret for signing links no longer starts.

<!-- kumiko-changes
feature: signature
type: fix
title: An empty linkSecret stops the boot
detail: `createSignatureFeature` throws when `linkSecret` is empty or blank. Before, the app started, issue-link answered with success and sent links that no one could open.
affects: createSignatureFeature, linkSecret
-->
