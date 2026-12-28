---
"@cosmicdrift/kumiko-gaming": patch
"@cosmicdrift/kumiko-gaming-payment": patch
"@cosmicdrift/kumiko-gaming-ads": patch
---

New game packages: rewarded ads are published as `@cosmicdrift/kumiko-gaming-ads`, plus one-time grants, player name rules, store purchases and the app-side flows. A test compiles what an app imports with the Hermes compiler of React Native.

<!-- kumiko-changes
feature: gaming-ads
type: improvement
title: Rewarded ads with AdMob server-side verification are public
detail: The new package @cosmicdrift/kumiko-gaming-ads grants a reward only after AdMob confirmed the video. defineAdPlacements from ./contract describes the placements for app and server, createAdReward takes one reward per placement (a missing one is a type error and fails at setup) and its feature serves the callback under /api/ssv/admob itself, with no extraRoutes. An open claim is returned again instead of a second one, ad-reward:query:allowance says how often a placement is left, release-claim gives up a claim, and every signed callback that credits nothing is logged with its reason. A claim with a subject is refused with unknown_subject unless the placement's acceptsSubject hook accepts it. Claims are read in their own tenant only. createAdReward throws for a rewards key that is not a declared placement. The allowance query reports confirmed and open claims per placement. A write refused inside a reward fails the reward (reward_write_rejected) even if ignored; the claim stays unconfirmed for the retry. forgetAdClaims(ctx, userId) erases a user's claims without user-data-rights. createAdmobSsvVerifier checks a callback on its own, assertAdPlacements checks placements, adRewardUserDataFeature goes with user-data-rights and ./testing has createAdmobTestSigner.
-->

<!-- kumiko-changes
feature: gaming
type: improvement
title: One-time grants to players
detail: @cosmicdrift/kumiko-gaming/grants records a grant once per player and source; the game defines its content, hands it out with claim, takes it back with withdraw and has list, swap and forget. A store receipt goes through givePurchase, refundPurchase and reverseRefund: it pays out once across all players, also after the account is gone, and never after its refund was reported. A purchase keeps its product, price, history and state, read with purchases; notePurchase records one that is paid but has no account yet. joinPurchase gives a further account the same purchase up to a required maxAccounts, movePurchase moves it, also onto an account that joined it, which then holds the full content instead. importGrant takes over a running game's grants, also refunded purchases, ones known only by the store's order id and ones under the former source purchase:<platform>:<store key>, which it hashes. What claim, waiting, list and purchases return carries readableSource (purchase:<platform>:<order number>), and the data export names a purchase that way. allPages from @cosmicdrift/kumiko-gaming reads a paged list to its end. Mount gameGrantsUserDataFeature together with user-data-rights. The new tables need a migration. createGameGrants offers give, givePurchase, joinPurchase, movePurchase, assignPurchase, notePurchase, refundPurchase, reverseRefund, purchases, importGrant, isGiven, waiting, claim, withdraw, list, swap and forget. purchases() filters by purchaseId, userId, state, productId, environment and the time recorded (from, to, oldestFirst). purchaseSource and purchaseIdOf turn a receipt into the grant source and the purchaseId.
-->

<!-- kumiko-changes
feature: gaming
type: improvement
title: Player name rules
detail: createNameRules from @cosmicdrift/kumiko-gaming/player-names takes a required minLength and maxLength and gives app and server the same schema, check, clip and isShowable: word lists, one writing system per name, mixable with Latin except Greek, Cyrillic, Georgian and Armenian, no bidi controls, and a key to refuse look-alike names. Further options: storedLists (matching 'literal' also reads digits as the letters they stand for), allowedCharacters, lengthSchema, maxCodePoints; minLength counts code points and maxLength characters as seen. Invisible characters and leading combining marks are always refused by check and schema and dropped by clip; lengths are counted on the NFC form, and lengthSchema parses to it without changing anything else. nameKeyOf gives the look-alike key, DEFAULT_NAME_WORD_LISTS and DEFAULT_NAME_ALPHABETS are the defaults. createNameRules throws for an entry of inside or words that is not made of letters only; such entries of storedLists are left out and listed in unusableStoredEntries.
-->

<!-- kumiko-changes
feature: gaming-payment
type: improvement
title: Store purchases from catalog to refund
detail: @cosmicdrift/kumiko-gaming-payment takes one product catalog for app and server (defineProductCatalog and catalogProductOf from ./catalog). createStorePurchaseServer is the one server block: it needs the tenantId purchases are booked in, the catalog, store settings, onRefund, onPurchase and, with Google Play, googlePush; its feature brings the notification routes (/api/purchases/apple/notifications and /api/purchases/google/notifications, other paths with applePath and googlePath, no extraRoutes) and a daily recheck, and requires the user, tenant and game-grants features. With acceptSandbox the daily recheck asks Apple's sandbox as well as production, where a 401 is then only a warning (an app that was never released); a refusal otherwise names the store, for Apple the environment, and the status. registerRedeem registers a write handler of the game that redeems: it verifies an App Store or Google Play purchase, reads the product from the store's answer (a sent productId is only compared), tells the player's account apart, lets the game book it and only then confirms it to the store; outcomes are credited, later, waiting or refused; a booked purchase is answered as credited even when closing its record in the game grants fails (logged). What it answers (ShownPurchase) holds no purchase token, only purchaseId, the hash of the receipt. The server never stores a receipt and the game keeps only purchaseId. A purchase naming no player, or no active member, is recorded as open in the game grants. onPurchase books one-time purchases the app never sent. credit.other decides about a durable purchase or subscription another account holds, credit.otherConsumable about a paid consumable nobody booked that another account shows. recheckPurchase and recheckSubscription ask the store again. receiptOf is only for a game that already has receipts in another form. The Google Play push needs googlePush, which checks the OpenID token of the authenticated Pub/Sub subscription; its notConfigured option, with a reason, refuses every push until that is set up. settings and googlePush may be functions; they are checked when a server process starts (not by kumiko check), and acceptSandbox has no default. A store or the Apple API key missing as a whole switches that part off with a warning at start. appleGraceAwareExpiresAtMs, googleSubscriptionAccessExpiresAtMs and googleSubscriptionRevokedAtMs read access dates of subscriptions. For a refunded or reinstated subscription onRefund also gets subscription (isActive, expiresAtMs) as the store says at that moment, so a refund of one period is told apart from an ended subscription; a subscription is never blocked by its receipt, so the game must not call refundPurchase for one. A purchase Google pushed that is booked but not yet consumed or acknowledged is answered 503, so it is delivered again; ./testing has assertStoreSettingsMatchAppJson and createGooglePushTestSigner.
-->

<!-- kumiko-changes
feature: gaming-ads
type: improvement
title: App-side flow for rewarded ads
detail: The client export of @cosmicdrift/kumiko-gaming-ads starts the claim, asks for consent only when a video is needed, runs video and server confirmation against an AdDevice the app fills and keeps preloaded videos ready. The isOpen option switches new claims off. A timer retries or replaces a video only for a placement preload was called for, until dispose or another account. A claim the server hands out again with two minutes or less left is released for a new one. A confirmUnverified error that is not isTransient drops the claim at once and watch answers rejected. After the consent allowed no ads or preparing them failed, preload and its timer prepare the ads before they start a claim, while watch still claims first. openPrivacyOptions() shows the consent form of the AdDevice, reads the consent again and loads the preloaded videos again.
-->

<!-- kumiko-changes
feature: gaming
type: improvement
title: Daily streaks
detail: @cosmicdrift/kumiko-gaming/streaks has pure functions for runs of days with saves for a missed day: advanceStreak, restoreStreak, streakStatus, addStreakSaves and streakDayOf, streakFromDays to rebuild a state from played days and streakRunLengths for the runs in them. saveRefillDays gives a player without a save one free after that many days. The game stores the state (streakStateSchema) in its own data.
-->

<!-- kumiko-changes
feature: gaming
type: improvement
title: Sanctions and unusual activity
detail: createGameSanctions from @cosmicdrift/kumiko-gaming/sanctions mutes or bans players for a time or until lifted and marks days on which a counter goes over its limit. restrictWrites enforces this on a feature's write handlers, each listed once; booting fails when a feature that requires the sanctions is mounted unwrapped or none is wrapped. restrictWrites: answerRefused also gets the handler context and input, entries can be conditional ({ name, when }) and conditions also get the handler context; sanction reads work in queries and jobs. Mount gameSanctionsUserDataFeature together with user-data-rights. The new tables need a migration. A third level, warning, restricts nothing; restrictionOf returns mutedUntil, bannedUntil and warnings. Own levels (extraLevels), inForceOf and inForceByLevel and an optional reason (isReasonOptional); lift answers { kind, userId }. importSanction takes over a running game's sanctions. The functions are report, markedDays, daysOf, rareAppVersions, prune, impose, lift, importSanction, restrictionOf, inForceOf, inForceByLevel, banned, historyOf and restrictWrites.
-->

<!-- kumiko-changes
feature: gaming
type: improvement
title: Friends, blocking and reporting between players
detail: createGameSocial from @cosmicdrift/kumiko-gaming/social handles friend requests, blocks that stay hidden from friend lists and requests, and reports the staff decide on; a decision answers with the reportedId of the report, the player to act on. Accept, decline and withdraw a friend request by request id or by the other player's id. Mount gameSocialUserDataFeature together with user-data-rights. The new tables need a migration. Without reportReasons it only handles friends and blocks, with no report table or clean-up job. Options: keepFriendshipOnBlock, unlimited friend, request and report limits and retention, decision reasons, extra report data, report marks, onReportFiled, a cooldown after a dismissed report; askFriend can lift the own block; importFriendship, importBlock, importFriendRequest and importReport take over existing data, reports and requests by their formerId. listReports filters for the staff and listReportedPlayers groups the reports by reported player; report() answers with a kind, and a daily limit or cooldown carries retryAt; onReportFiled gets the report tools as its second argument, so it can live in a file of its own; the reading functions need only db. The data export of a reported player holds the decision, its reason and the extra report data, dated to the day. Friends and blocks: askFriend, acceptFriend, declineFriend, withdrawRequest, removeFriend, areFriends, friends, incomingRequests, outgoingRequests, block, unblock, hasBlocked, isBlockedBetween, blockedBy and blockersOf. Reports: report, listReports, listReportedPlayers (with the reasons and how many reports each has), reportById, ownReports, reportCount, reportedPlayerCount, setReportExtra, setReportMark, decide, decideAllAbout (reportIds limits it to the reports that were read), importReport and prune. A job gets the ReportFiledTools, which decide as the system user. createGameSocialUserDataFeature builds the user-data feature with options.
-->

<!-- kumiko-changes
feature: gaming
type: improvement
title: Tested recipes show how a game is wired
detail: samples/recipes/game-community wires player names, friends, blocking, reporting, sanctions and daily streaks around a player entity; samples/recipes/game-purchases wires catalog, grants and store purchases.
-->

<!-- kumiko-changes
feature: gaming-payment
type: improvement
title: App-side purchase flow
detail: The client export of @cosmicdrift/kumiko-gaming-payment runs the purchase flow in the app and books unfinished purchases on connect, where it reports "credited" only for what it completes itself. syncAll hands the server every purchase the store knows, onUnattendedPurchase reports what arrives without a buy call, secondBuy decides about a second buy while one runs and products() passes store-specific fields through. A catalog entry may name its platform, and the device then asks only its own store. Acknowledged Play purchases are not finished again. createOpenIapStoreDevice takes the module of expo-iap or react-native-iap as a parameter and answers a StoreDevice, with the subscription offer, its token and the free or reduced first phase; the package depends on no device library. createOpenIapStoreDevice takes a log, and createStorePurchases logs store errors it cannot name.
-->
