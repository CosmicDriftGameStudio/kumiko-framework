---
"@cosmicdrift/kumiko-renderer": patch
---

The app shell combines the texts of all features in one pass, so a large app starts faster on every page load.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Page loads no longer copy the whole dictionary once per feature
detail: The web shell and `nativeTextBundles` merged the server texts feature by feature and copied everything collected so far each time, which blocked the browser for about 150 ms per page load in an app with many features. `translationsByLocaleFromKeys` now takes any number of sources and combines them in one pass; the last source wins per key and locale. No change is needed.
-->
