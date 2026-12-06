---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

New bundled feature `ad-reward`: rewarded ads whose reward is released only after AdMob server-side verification. Signature extra routes now receive `rawUrl` (the request URL with the query as sent) in `verify()`, additive.

<!-- kumiko-changes
feature: ad-reward
type: improvement
title: New ad-reward feature: rewarded ads granted only after AdMob server-side verification
detail: Apps declare placements with daily or weekly limits and cooldowns. A reward is granted only after AdMob's signed callback for the claim arrives; apps can let paying players skip the video.
-->
