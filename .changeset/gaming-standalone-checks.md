---
"@cosmicdrift/kumiko-gaming-payment": patch
"@cosmicdrift/kumiko-gaming-ads": patch
"@cosmicdrift/kumiko-gaming": patch
---

The store checks and the reader of AdMob callback parameters are usable without the whole purchase or ad flow, and the name filter catches more disguises.

<!-- kumiko-changes
feature: gaming-payment
type: improvement
title: Store checks without the purchase flow
detail: @cosmicdrift/kumiko-gaming-payment/stores checks an Apple or Google purchase for a game with its own purchase route: createAppleContext, verifyApplePurchase, verifyApplePurchaseById (for an app that sends only the transaction id), googlePlayApi, verifyGooglePurchase, readAppleNotification, googleVoidedPurchases, recheckApplePurchase and recheckGooglePurchase. It books and stores nothing.
-->

<!-- kumiko-changes
feature: gaming-payment
type: fix
title: A transaction id Apple calls invalid counts as unknown
detail: Apple's error 4000006 for a stored or sent transaction id now yields apple_transaction_unknown instead of store_unavailable, so a recheck stops retrying an id Apple will never know.
-->

<!-- kumiko-changes
feature: gaming-ads
type: improvement
title: Read AdMob callback parameters on your own route
detail: readSignedCallbackParams from @cosmicdrift/kumiko-gaming-ads reads the parameters of the signed content of an AdMob callback and answers undefined for a part without a name or a repeated name.
-->

<!-- kumiko-changes
feature: gaming
type: improvement
title: The name filter catches stretched, spelled-out and camel-cased words
detail: createNameRules from @cosmicdrift/kumiko-gaming/player-names now refuses listed words written with three or more repeated letters, with 8 and 9 standing for letters, spelled one letter at a time, or set off by camel case, and the German list has 27 more entries. isShowable uses the same lists, so stored names that match are hidden from the update on. nameKeyOf is unchanged.
-->
