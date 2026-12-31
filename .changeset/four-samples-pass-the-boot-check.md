---
"@cosmicdrift/kumiko-framework": patch
---

Four examples an app developer copies now pass the full boot check.

<!-- kumiko-changes
feature: framework
type: fix
title: Four examples now start in a real app
detail: The login methods example combined the code by mail with the mail factor, which boot refuses, and did not wire mfaStatusChecker and mfaVerifier, so a copied app would not have asked for the second factor. golden-path names its screen title, columns and default sort, relations registers the lists its reference fields read, and session-exchange limits anonymous requests per IP. Their tests run the boot check of a production start.
-->
