# @cosmicdrift/kumiko-gaming

Building blocks for games built with Kumiko.

## One-time grants (`/grants`)

Credit a player exactly once: a reward for a video, the content of a purchase, a gift. You decide what a grant contains; `source` names what it is for, and the same player and source count only once. A source has at most 800 characters (`MAX_GRANT_SOURCE_LENGTH`).

```ts
import { createGameGrants } from "@cosmicdrift/kumiko-gaming/grants";
import * as z from "zod";

export const grants = createGameGrants({ content: z.object({ coins: z.number().int() }) });
// mount grants.feature, then in your own handlers:
await grants.give(ctx, userId, `video:${claimId}`, { coins: 5 }); // "given" | "already-given"
const pending = await grants.waiting(ctx, userId); // look without claiming
const claimed = await grants.claim(ctx); // the signed-in player's waiting grants
await grants.withdraw(ctx, userId, `video:${claimId}`); // take it back

// for the staff and for account handling
await grants.list(ctx, { userId, sourcePrefix: "video:", limit, cursor }); // every status, with claimedAt
await grants.swap(ctx, firstUserId, secondUserId, "save:"); // exchange two players' grants
await grants.forget(ctx, userId); // only needed without user-data-rights
```

`list` without `userId` covers all players. A handler that calls `forget` must declare `agent: { risk: "high" }`, the framework refuses the erasure otherwise. None of these check who calls: restrict your handlers.

A source counts once per player, not across accounts. Erasing an account forgets its grants, so the source is free again.

### Purchases

Credit a store receipt with `givePurchase`, never with `give`:

```ts
await grants.givePurchase(ctx, userId, transactionId, content, details); // "given" | "already-given" | "taken" | "refunded"
await grants.refundPurchase(ctx, transactionId); // "remembered" | "already-refunded" | "withdrawn"
await grants.reverseRefund(ctx, transactionId); // "not-refunded" | "reopened" | "cleared" | "restored"
```

A receipt pays out once across all players of the tenant, also after the account that redeemed it is gone. A refund reported before the purchase arrives keeps it from paying out until it is reversed. `withdrawn` and `restored` come with `userId`, `content` and `wasClaimed`, so the game can take the value back or give it again. The grant shows up in `claim` and `list` (each entry with an `id`) under `purchaseSource(receipt)`, which names only the hash of the receipt: the receipt itself is never stored or handed out, as it may hold the store's purchase token; that prefix is reserved, `give` and `withdraw` refuse it. A receipt has at most `MAX_GRANT_RECEIPT_LENGTH` characters.

The game needs no receipt table of its own: pass `details` (`platform`, `productId`, `transactionId`, `price`, `environment`, `purchaseKind`, all optional; give `price` only for paid purchases) and read them back with their state (`open`, `redeemed`, `refunded`, `refund-reversed`) and times. `environment` tells sandbox purchases from real ones, `isPaid` is false for test, promo and rewarded ones; both are null when not passed. A purchase is named by `purchaseId`, not by its receipt. To show people what a grant or purchase came from, use `readableSource` (on what `claim`, `waiting`, `list` and `purchases` return, and as `source` in the data export): `purchase:<platform>:<order number>`.

```ts
await grants.purchases(ctx, { userId, state, productId, environment, from, to, limit, cursor }); // newest first; oldestFirst: true turns it round
await grants.assignPurchase(ctx, userId, purchaseId, content); // hand an open one to a player
await grants.notePurchase(ctx, transactionId, details); // reported by the store, owner unknown: stays "open"
```

A `taken` receipt can reach a second account in two ways, both meant for durable goods only. Without them it stays refused.

```ts
await grants.joinPurchase(ctx, userId, transactionId, content, { maxAccounts: 6 });
await grants.movePurchase(ctx, userId, transactionId, content); // { outcome: "moved", previous, replaced }
```

- `joinPurchase`: the further account gets `content` too. `maxAccounts` is required and has no default, because without a limit one purchase unlocks any number of accounts. One payment then serves up to `maxAccounts` accounts, so whoever passes a receipt around shares it; give only what does no harm when shared, never currency. A refund takes it from all of them (`others`). Erasing an account frees its place.
- `movePurchase`: the receipt and its grant move. What the new account already had from `joinPurchase` is replaced by the full `content`, which waits to be claimed; the shared part is in it again. `replaced` names what the account already had and whether it was claimed; a game whose shared part cannot safely be applied twice takes it back with this. A later refund reports the full `content`, `wasClaimed` only once that was claimed, and nothing of `replaced`: a game that kept the shared part takes it back from every account a refund names. The joined grant stays in the history as withdrawn, under `replaced-join:…`. Two people holding the receipt can move it back and forth forever, each time claiming `content` again; take the goods back from `previous`, and give nothing that can be spent before it moves on.

### Taking over a running game

```ts
await grants.importGrant(ctx, { userId, source, content, status: "claimed", claimedAt }); // or status "waiting"
// "imported" | "already-there" | "taken" | "refunded"
```

For a server-side migration, without handler or route; a job's context is enough. For a purchase pass `purchaseSource(receipt)` as `source`, or the former `purchase:<ios|android>:<store key>`, which is hashed on the way in (any other text after the prefix is refused): the receipt is spent with it (`givenAt`, epoch ms, keeps its time). Without `userId` the purchase is recorded like one the store reported without an account: open, or spent when `givenAt` is passed, and no grant. Repeating an import changes nothing. `purchase` takes the same `details`, `refundedAt` (epoch ms) takes over an already refunded purchase as withdrawn.

Where a running game knows only the order id of an old Google purchase and not its token, import it under any stable receipt (such as `android:<orderId>`, with Google's `GPA.` order id) with `purchase.transactionId: orderId`. Every later call that passes that `transactionId` (redeeming, refund notification) finds it, also under another receipt; so pass `transactionId` to `givePurchase`, `refundPurchase` and `reverseRefund`.

All calls run in your handler's transaction. `withdraw` tells you whether the player had already claimed the grant; taking it back from his balance is up to your game. Do not put personal data into the content. With `user-data-rights`, also mount `gameGrantsUserDataFeature` so grants are exported and erased with the account.

The `list` functions answer one page of at most `MAX_PAGE_SIZE` entries. Where your own export or erasure needs every entry, read them all with `allPages`:

```ts
import { allPages } from "@cosmicdrift/kumiko-gaming";

const all = await allPages(
  (page) => grants.list(ctx, { userId, ...page }),
  (page) => page.grants,
);
```

## Player names (`/player-names`)

Create the rules once, in a module both app and server import (it needs no server), and take every length from them:

```ts
import { createNameRules } from "@cosmicdrift/kumiko-gaming/player-names";

export const names = createNameRules({
  minLength: 3,
  maxLength: 16,
  extraLists: { inside: ["yourbrand"] },
  // optional: maxCodePoints, allowedCharacters: "\\p{L}\\p{M} -", storedLists
});

z.object({ name: names.schema }); // API input; yields the cleaned name
z.object({ name: names.lengthSchema }); // only the length; yields the NFC form
<TextInput onChangeText={(text) => setName(names.clip(text))} />; // no maxLength prop, it counts differently

const checked = names.check(input);
// { isAllowed: true, name, key } | { isAllowed: false, problem: "too-short" | "too-long" | "not-allowed" }
// store checked.name, never the input, in a column of names.maxStoredLength,
// and checked.key with a unique index to refuse look-alikes

const shown = names.isShowable(oldName) ? oldName : placeholder; // names stored before these rules
```

`minLength` and `maxLength` are required. `minLength` counts code points, so that no name a code point rule accepted is refused (a single flag has two), and needs something visible. `maxLength` counts characters as people see them: an emoji or a letter with combining marks is one and `clip` never cuts it apart. Both are counted on the NFC form, and `schema` and `lengthSchema` parse to that form. `maxCodePoints` (default four times `maxLength`) bounds what that leaves open; while clients that count code points read the names, set it to `maxLength`. `allowedCharacters` applies to `check`, `schema` and `clip`. `storedLists` replaces the word lists for `isShowable` alone; with `matching: "literal"` in it (`{ ...DEFAULT_NAME_WORD_LISTS, matching: "literal" }`) a stored name is compared ignoring case, reading digits as letters, skipping dots, spaces and hyphens inside `inside` words and treating a Latin word next to another writing system as its own word, but without merging accents and look-alikes as `"folded"` (the default) does. `check` and `schema` trim names and collapse runs of spaces before they count; `lengthSchema` only normalizes to NFC and counts surrounding and repeated spaces towards the maximum only. `isShowable` is milder than `check`: it applies only the word lists, never use it to accept a new name. Invisible characters don't change the key. Whatever `allowedCharacters` says, `check` and `schema` refuse control, format and other invisible characters, a leading combining mark and names with nothing visible, and `clip` drops them; joiners in emoji and in scripts that join letters, variation selectors and flag tags stay, and special spaces become plain ones. `lengthSchema` judges only the length. By default all letters of a name come from one writing system (`alphabets`): Latin together with one of Han with Kana, Hangul, Arabic, Bengali, Devanagari, Ethiopic, Gujarati, Gurmukhi, Hebrew, Javanese, Kannada, Khmer, Lao, Malayalam, Mongolian, Myanmar, Oriya, Sinhala, Tamil, Telugu, Thai or Tibetan; Greek, Cyrillic, Georgian and Armenian stay unmixed, since too many of their letters pass for Latin ones. The few such letters and zeros of the other systems read as the Latin ones in the word lists and the key, and a Latin word next to another writing system counts as its own word. `lists` replaces the word lists, `extraLists` adds to them. The word lists also see stretched letters ("shiiit"), 8 and 9 as b and g, and a word of its own that is typed letter by letter ("s h i t") or set off by camel case ("ShitKing"); `matching: "literal"` reads only the digits of these. A word filter never catches everything; keep a way to rename players. A test compiles this module with the Hermes compiler of React Native.

## Daily streaks (`/streaks`)

How many days in a row a player has played, with saves that cover a missed day. Pure functions: keep the state, or the days played, in your own data.

```ts
import { advanceStreak, EMPTY_STREAK, streakStateSchema } from "@cosmicdrift/kumiko-gaming/streaks";

// in your schema: streak: streakStateSchema, starting as { ...EMPTY_STREAK }
const { kind, state } = advanceStreak(player.streak, serverTime, { timeZone: "Europe/Berlin" });
// kind: "started" | "already-counted" | "continued" | "saved" | "restarted"
```

- `timeZone` (default `"UTC"`) and `dayStartHour` (default `0`) decide when a new day begins.
- `now` is epoch milliseconds that you pass in. Use your server's clock: a clock set back never extends a run, but a clock set forward cannot be detected here.
- One save covers exactly one missed day; two missed days in a row end the run. `addStreakSaves(state, count)` grants saves. A saved day is not counted in `current`.
- `streakStatus(state, now)` shows the run without counting today: `new`, `counted-today`, `open`, `saveable`, `restorable` or `broken`.
- `restorable` means yesterday was missed and no save is left. `restoreStreak(state, now)` closes that gap, for example after a rewarded video, as long as today has not been counted yet.
- `saveRefillDays` gives a free save back: a player who holds none gets one once that many days lie between the last saved day and the missed one.
- If you store the played days instead of a state, `streakFromDays(days, today, { saveRefillDays, restoredDays })` returns `kind`, `current`, `longest`, `lastSavedDay` and `saveReady`; `streakRunLengths(days, …)` returns the run length at each day.

## Sanctions and unusual activity (`/sanctions`)

Warnings and restrictions on players, and a list of unusual days for the staff. The block never
mutes or bans anybody by itself: it marks, a person decides. What a person decided is enforced on
your write handlers.

```ts
const sanctions = createGameSanctions({
  dailyLimits: { points: 5000, rejectedMoves: 4, futureMoves: 4 },
  keepDays: 90, // default
  extraLevels: ["unranked"], // optional: levels of your own
  isReasonOptional: false, // default: impose needs a reason
});
// features: sanctions.feature, and gameSanctionsUserDataFeature with user-data-rights
```

### Enforcement

Declare `r.requires({ features: ["game-sanctions"] })` in every feature players write through, and mount it through `restrictWrites`, which wants each of its write handlers in exactly one list:

```ts
const town = sanctions.restrictWrites(townFeature, {
  refusedWhenMuted: ["say", "rename"], // muted and banned players are refused
  refusedWhenBanned: ["play"], // banned players are refused
  free: ["leave"], // never refused
});
// mount town instead of townFeature
```

A handler in no list, in two, or a name that doesn't exist throws right there, and so does a refusing list that names a handler with a `beforeTransaction` phase: that phase runs before the guard, so a sanctioned player would still cause its external calls. Booting fails if such a feature is mounted unwrapped, or if no feature at all went through `restrictWrites`. A refusal is a 422 with `details.reason` `"player_muted"` or `"player_banned"` and `details.until`.

An entry of the two refusing lists may carry a condition, for a call that changes several things of which only some are restricted: `{ name: "profile", when: (input, ctx) => changesName(input, ctx) }` refuses a sanctioned player only if `when` is true. `input` is the validated input, typed `unknown`; `ctx` is the handler's context and `when` may be async, so it can compare with what is stored and let an unchanged name through. It is asked only for players a sanction would refuse.

If a shipped app does not know that error, add `answerRefused: ({ event, level, restriction }, ctx, input) => data` to the lists: the call then succeeds with that data, and the handler still does not run. `ctx` is the handler's context, so the answer can carry what the app expects about the player. The framework has no response schema for write handlers, so nothing checks that data.

Not covered: queries, streams, HTTP routes, and a feature with write handlers that does not declare that requirement. Tests with `setupTestStack` run the boot check only with `validateBoot: "full"`.

### Restrictions

Reading works with the context of a query handler or a job; `impose` and `lift` need a write handler's. For a migration, `importSanction(ctx, { userId, level, reason, imposedBy, imposedAt, until, liftedAt, liftedBy })` takes over a sanction as it was, ended and lifted ones included; player, level and `imposedAt` identify it, so repeating it changes nothing that is still there, and one that was forgotten with its player stays forgotten (`"forgotten"`).

```ts
const { isMuted, isBanned, mutedUntil, bannedUntil, warnings } = await sanctions.restrictionOf(
  ctx,
  ctx.user.id,
);
await sanctions.impose(ctx, { userId, level: "ban", reason, until }); // until: epoch ms, optional
await sanctions.lift(ctx, sanctionId); // { kind: "lifted", userId } | { kind: "not-found" | "already-ended" }
await sanctions.inForceOf(ctx, userId); // one player's sanctions in force
await sanctions.inForceByLevel(ctx, "unranked", { limit, cursor }); // everybody under one level
await sanctions.banned(ctx, { limit, cursor }); // bans in force
await sanctions.historyOf(ctx, userId, { limit, cursor }); // everything, newest first
```

The built-in levels are `warning`, `mute` and `ban`. A level of your own (`extraLevels`, at most 64 characters) restricts nothing by itself: ask `inForceOf`, or page through `inForceByLevel` to leave those players out of a list. Keep a level listed once you used it, otherwise reading it fails. A warning restricts nothing; it stays in the history and
is counted in `warnings` while in force. A ban also mutes. `mutedUntil` and `bannedUntil` are the
latest end in force, `null` if there is none or the player is not restricted that way. A sanction
with `until` ends by itself; no job is involved. The author of `impose` and `lift` is the signed-in
user. `imposedBy` and `liftedBy` keep the id of a staff account even after that account is deleted
(as the framework's author columns do), so the history of a sanction stays traceable.

The block has no handlers and no roles. Restrict yours to the staff. To do more than the restriction, such
as hiding the player's name, do both in one handler:

```ts
r.writeHandler(
  defineWriteHandler({
    name: "ban-player",
    access: { roles: ["Staff"] }, // never open to players
    // schema, description ...
    handler: async (event, ctx) => {
      const { userId, reason } = event.payload;
      await sanctions.impose(ctx, { userId, level: "ban", reason });
      await hideMyPlayer(ctx, userId);
      return { isSuccess: true, data: {} };
    },
  }),
);
```

A lift or an expiry undoes nothing else; that is up to the game.

### Daily counters

```ts
// in your own write handler, for the signed-in player
await sanctions.report(ctx, { counts: { points: 120, rejectedMoves: 1 }, appVersion });
```

A report belongs to the handler's transaction: if the handler fails, it is gone. Days are UTC days.
A day is marked once a counter is **higher than** its limit.

```ts
await sanctions.markedDays(ctx, { days: 7, limit, cursor });
await sanctions.daysOf(ctx, userId);
await sanctions.rareAppVersions(ctx, { days: 7, maxHolders: 20 });
```

No list returns more than 200 rows. `rareAppVersions` returns the players of versions that at most
`maxHolders` players have, and nothing until some version has more. Counters older than `keepDays`
days are deleted by the maintenance job `prune-days`.

### Data protection

The export holds a player's restrictions (without who imposed or lifted them) and counters. Deleting
the account removes both, **including the restriction history**: a banned player who deletes the
account and signs up again starts clean. A game that has to keep a ban beyond that has to do so
itself, with its own legal basis.

## Friends, blocking and reporting (`/social`)

What players need before they may talk or play with each other. App stores expect reporting and
blocking wherever players can show each other content.

```ts
const social = createGameSocial({
  isPlayer: async (ctx, userId) => (await findMyPlayer(ctx, userId)) !== undefined,
  reportReasons: ["name", "insult", "cheating", "other"], // leave out for a game without reports
  // maxFriends 100, maxOpenRequests 100, maxBlocks 1000, maxReportsPerDay 20, keepDecidedDays 183
  // each of these limits also takes "unlimited"
});
// features: social.feature, and gameSocialUserDataFeature with user-data-rights
```

The block has no handlers and no roles. Every function runs in your handler's transaction, and
those without a user id of their own act for the signed-in user. The reading functions need only
`{ db }`, so query handlers and jobs can call them.

### Friends

```ts
await social.askFriend(ctx, userId); // "requested" | "befriended" | "unavailable" | ...
await social.acceptFriend(ctx, { requestId }); // declineFriend, withdrawRequest
await social.removeFriend(ctx, userId);
await social.friends(ctx, userId, { limit, cursor }); // incomingRequests, outgoingRequests
await social.areFriends(ctx, userId, otherId); // for "friends only" features
```

`askFriend(ctx, userId, { liftOwnBlock: true })` asks somebody you blocked and lifts your block if
the request goes through; without it the answer is `you-blocked-them`. It never lifts the other
player's block.

Asking somebody who has asked you already makes you friends. Lists return at most 200 players per
page, in no particular order, as user ids; names are the game's job. The lists take the player whose
list it is, so never pass an id from the request there unless the caller may see it. Requests carry a
`requestId` that stays the same while they are open. Accepting, declining and withdrawing take
`{ requestId }` or `{ userId }`, the other player's id (two players have at most one open request).

### Blocking

```ts
await social.block(ctx, userId); // ends requests and, by default, the friendship
await social.hasBlocked(ctx, userId, otherId); // did userId block otherId
await social.unblock(ctx, userId);
await social.isBlockedBetween(ctx, userId, otherId); // either way
const hidden = await social.blockedBy(ctx, userId); // and social.blockersOf(ctx, userId)
```

A blocked player who asks gets `unavailable`, exactly as for an id `isPlayer` refuses. Keep it that
way in your own handlers: do not send `blockersOf` to a client, and answer a blocked chat message
or invitation like one to an unknown player.

With `keepFriendshipOnBlock: true` a block only hides the friendship: no list and no `areFriends`
shows it until the block is lifted. It still counts towards `maxFriends`. `removeFriend` ends it for
good. `maxBlocks: "unlimited"` switches the limit off.

A game that only blocks leaves out `reportReasons` and gets no report table and no clean-up job.
`gameSocialUserDataFeature` works for it too.

### Reports

```ts
r.writeHandler(
  defineWriteHandler({
    name: "report-message",
    // access, schema, description ...
    handler: async (event, ctx) => {
      // author and text come from your own store, never from the reporting client
      const message = await findMyMessage(ctx, event.payload.messageId);
      const outcome = await social.report(ctx, {
        userId: message.authorId,
        reason: event.payload.reason,
        subject: { kind: "chat-message", id: message.id },
        evidence: message.text,
      });
      return { isSuccess: true, data: { outcome } };
    },
  }),
);
```

`outcome.kind` is `"reported"`, `"already-reported"`, `"self"`, `"unavailable"`, `"daily-limit"` or
`"cooldown"`. The last two carry `retryAt` (epoch milliseconds), from when on the same report is
accepted: show it instead of computing the day or the cooldown yourself.

The same reporter, player and subject count once while the report is open.
`social.ownReports(ctx, ctx.user.id)` shows the reporter the verdict and when it was decided, never the note or who decided.

For the staff: `listReports(ctx, { outcome, reportedId, mark, limit, cursor })`, where `outcome` is
`"open"` (oldest first), `"decided"` or one verdict (newest first otherwise), and
`decide(ctx, reportId, { verdict, note })` with `violation`, `no-violation` or `unproven`; on success
it returns the `reportedId` of that report, so act on this one and never on an id from the request.
`listReportedPlayers` takes the same arguments and answers one entry per reported player:
`reportedId`, `reportCount`, `earliestReportedAt` (with `outcome: "open"`: waiting since),
`latestReportedAt`, `reasons` (each with its `reportCount`), `unmarkedCount` (not marked yet) and the
`marks` of those reports, so with
`{ outcome: "open" }` the open ones. It is grouped in the database, ordered by player id, and its
filter counts like `reportedPlayerCount`.
Decided reports are forgotten after `keepDecidedDays` by the maintenance job `prune-reports`, unless
it is `"unlimited"`.

To restrict a player as part of a decision, combine it with `/sanctions` in your own handler:

```ts
r.writeHandler(
  defineWriteHandler({
    name: "uphold-report",
    access: { roles: ["Staff"] }, // never open to players
    // schema, description ...
    handler: async (event, ctx) => {
      const { reportId, note } = event.payload;
      const outcome = await social.decide(ctx, reportId, { verdict: "violation", note });
      if (outcome.kind === "decided")
        await sanctions.impose(ctx, { userId: outcome.reportedId, level: "mute", reason: note });
      return { isSuccess: true, data: { outcome } };
    },
  }),
);
```

### Data protection

Evidence, note and extra data are stored as personal data of the reported player. The export holds a player's
friendships, the blocks he set and the reports he filed. Of the reports **about** him it holds only
the decided ones, with reason, subject, evidence, verdict, decision reason, extra data, mark and the day of
the decision: no report id, no reporter, no staff member, no staff note, and nothing about open ones, so a running review does not show. Whether
to hand out notes beyond that is the decision of the game's operator as the data controller.
Keep other players' words and ids out of `evidence` and `extra`, since the reported player gets
both. If your extra data holds only internal notes, mount
`createGameSocialUserDataFeature({ exportReportExtra: false })` instead. Deleting the account removes friendships and blocks in both directions, the reports he filed **and
the reports about him**. `decidedBy` keeps the id of a staff account even after that account is
deleted, like the framework's author columns.

### Decision reasons, extra data and cooldown

```ts
const social = createGameSocial({
  isPlayer,
  reportReasons: ["name", "insult"],
  decisionReasons: ["rule-broken", "not-enough-proof"],
  reportExtra: z.object({ flagged: z.boolean(), confidence: z.number() }),
  rejectedReportCooldownHours: 24, // off by default
  maxReportsPerDay: "unlimited",
});
await social.decide(ctx, reportId, { verdict: "unproven", reason: "not-enough-proof" });
await social.decideAllAbout(ctx, userId, { verdict: "violation" }); // number decided
await social.setReportExtra(ctx, reportId, { flagged: true, confidence: 0.9 }); // once
await social.reportById(ctx, reportId); // staff
await social.reportCount(ctx, { outcome: "open" }); // and social.reportedPlayerCount
```

The reporter sees `decisionReason` in `ownReports`, never `note` or `extra`. Decide in your own
wording what may be shown: after the decision the reported player gets `extra` in his data export,
unless you mount `createGameSocialUserDataFeature({ exportReportExtra: false })`. `extra` is encrypted like the evidence and limited to 2000 characters as
JSON. With a cooldown, a report about a player is answered with `cooldown` while an earlier one by
the same reporter was dismissed (`no-violation` or `unproven`) within that time; its `retryAt` also
respects the daily limit.

### Marks and follow-up work

```ts
const social = createGameSocial({
  isPlayer,
  reportReasons: ["name", "insult"],
  reportMarks: ["looks-fine", "needs-staff"],
  onReportFiled: async (report, reports, ctx) => {
    // runs as a job after a player filed a report, never for an imported one
    await reports.setReportMark(ctx, report.id, "needs-staff");
  },
});
await social.setReportMark(ctx, reportId, "needs-staff"); // "set" | "not-found"
await social.reportCount(ctx, { mark: null, outcome: "open" }); // null: not marked yet
```

A mark is a fixed, queryable label of at most 40 characters in lower case with dashes, checked at
boot. It is stored in plain text, so it must never carry words of a player or anything about a
person; that belongs in `extra`.

`reports` offers `reportById`, `listReports`, `listReportedPlayers`, `reportCount`,
`reportedPlayerCount`, `setReportMark`, `setReportExtra`, `decide` and `decideAllAbout`, so the
handler can live in its own file, typed as `ReportFiledHandler<Extra, Mark>`, without importing
`social` back. A check that decides passes `reportIds` to `decideAllAbout`, the ids it has read, so a
report filed meanwhile stays open. `decide` and `decideAllAbout` take the job's `ctx` and record the system user as
`decidedBy`.

Hang automatic work on `onReportFiled`, not on the `game-report.created` event: imports create that
event too. A report read through the block says `imported`. The job acts as the system user.

### Taking over existing data

```ts
await social.importFriendship(ctx, { userId, otherId, since }); // times are epoch milliseconds
await social.importBlock(ctx, { userId, blockedUserId, since });
await social.importFriendRequest(ctx, { formerId, fromUserId, toUserId, askedAt });
await social.importReport(ctx, {
  formerId, // your id of the report, any text
  reporterId,
  userId,
  reason: "insult",
  reportedAt,
  mark: "needs-staff",
  decision: { verdict: "violation", decidedAt }, // leave out while open
});
```

Call these from a job or a one-off script of your own, never from a handler a client can reach: they
trust every value, ask no `isPlayer`, check no limit and remove nothing.

Take over in this order: friendships, blocks, open requests, reports. A request between two players
of whom one blocked the other is then refused; imported before the block it would stay hidden and
come back when the block is lifted. Each call returns what it did (`"imported"`, `"already-there"`
or the reason it was refused); record the refusals.

- **Ids.** A report and a request get an id derived from `formerId`, so your old event streams do not
  get in the way. `reportById`, `acceptFriend`, `declineFriend` and `withdrawRequest` also answer to
  the former id, so links you stored keep working.
- **Running twice.** A second run changes nothing that is still there, and a report that was forgotten
  stays forgotten (`"forgotten"`). Friendships, blocks and requests keep no memory: a second run
  brings back what a player removed in between, so run them once or mark your rows as done.
- **Follow-up work.** `onReportFiled` does not run for imports. Do not subscribe to
  `game-report.created` for it.
- **Retention.** A decided report older than `keepDecidedDays` (183 by default) is imported, then
  forgotten by the next clean-up run. Set `keepDecidedDays: "unlimited"` before importing if you have
  to keep old decisions.
- **One transaction.** Take over a player's friendships and blocks in the same transaction, so that
  nobody ever sees a friendship whose block is still missing.

## News (`/news`)

Announcements to players, each optionally with a gift that a player collects once. Drafts are written and then approved; an approved entry shows from `publishAt` until just before `endsAt` (both epoch milliseconds), and at most `mostVisible` (default 3) run at any moment.

```ts
import { createGameNews } from "@cosmicdrift/kumiko-gaming/news";

export const news = createGameNews({
  grants, // your createGameGrants object
  languages: ["de"], // further languages; English is always the standard
  gift: { schema: giftSchema, grantOf: (gift) => ({ coins: gift.coins }) },
  extra: z.object({ image: z.string() }),
});
// mount news.feature next to grants.feature, then in your own handlers:
const written = await news.write(ctx, {
  texts: { en: { title: "Hello", text: "A gift for you." } },
  extra: { image: "hello.png" },
  gift: { coins: 50 },
  publishAt,
  endsAt,
});
if (written.outcome === "written") await news.approve(ctx, written.id);
await news.list(ctx, { limit, cursor }); // for the staff: state, readCount, collectedCount
await news.get(ctx, newsId); // one of them, to fill the form that changes it
await news.visible(ctx, { language: "de", userId }); // text in that language, else English
await news.markRead(ctx, userId, [newsId]);
await news.collect(ctx, userId, newsId); // "given" | "already-given" | "gone"
```

Refusals come back as `outcome`, not as errors. A language is either empty or has a title and a text, and an approval needs English and a period that is not over yet. After the approval only `texts` and `extra` can change, so correcting a typo never hands out the gift a second time. `remove` deletes an entry, collected gifts stay. A handler that calls `remove` or `forget` must declare `agent: { risk: "high" }`. None of these check who calls: restrict your handlers. The content of `gift` is whatever your schema allows, also a list of items with counts. `collectedCount` counts every grant of the entry, also withdrawn ones.

Mount `gameNewsUserDataFeature` together with `user-data-rights`: it covers which entries a player has read (the gifts are covered by the grants) and drops the reference to a person who approved entries, the entries stay.

## License

MIT, see [LICENSE](./LICENSE).
