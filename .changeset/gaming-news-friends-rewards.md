---
"@cosmicdrift/kumiko-gaming": patch
"@cosmicdrift/kumiko-gaming-payment": patch
"@cosmicdrift/kumiko-gaming-ads": patch
---

Fixes in the game packages around news limits, blocked players, sanction imports and purchases.

<!-- kumiko-changes
feature: gaming
type: fix
title: News limit, hidden friendships and repeated sanction imports
detail: approve no longer counts entries that ended before now against a draft that starts in the past. A blocked player's data export and removeFriend no longer show a friendship kept through the block. importSanction answers "forgotten" for a sanction that was erased with its player and does not create it again; sanctions imported before this version have other ids and are only recognised while they are stored.
-->

<!-- kumiko-changes
feature: gaming-payment
type: fix
title: One notification per recovered purchase, early check of the Google key
detail: A purchase the store listener and connect book together is reported to onUnattendedPurchase once. googlePlayApi throws at once, naming serviceAccountJson, when it is not a service account key.
-->

<!-- kumiko-changes
feature: gaming-ads
type: fix
title: A callback of an own ad unit without user data is logged
detail: A signed callback for one of your ad units that carries neither user_id nor custom_data was taken for the AdMob test ping. It is now logged as a lost reward with the reason unreadable-user-or-custom-data.
-->
