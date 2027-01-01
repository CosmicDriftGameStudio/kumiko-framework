# @cosmicdrift/kumiko-gaming-payment

App Store and Google Play purchases for games: one product catalog for app and server, one server
flow that verifies, lets your game book the goods and only then confirms to the store, refund routes
and notices of purchases the app never sent, with a daily recheck, and the purchase flow of the app.

What a product is worth and where it is recorded stays with your game. The package has no tables;
`@cosmicdrift/kumiko-gaming/grants` keeps the purchases if you do not want tables of your own.

## Only the store checks

Take `createStorePurchaseServer` (below) when redeeming, booking, confirming and refunds may run the
way this package does them. Take `./stores` when your game has its own purchase route or its own
accounts: it asks Apple and Google and answers, it books and stores nothing.

```ts illustration
import {
  createAppleContext,
  googlePlayApi,
  verifyApplePurchase,
  verifyApplePurchaseById,
  verifyGooglePurchase,
} from "@cosmicdrift/kumiko-gaming-payment/stores";

// Settings: bundle id, numeric app id, whether sandbox purchases count; the API key only for lookups.
const apple = createAppleContext(
  { bundleId: "com.example.game", appAppleId: 1234567890, api: { keyId, issuerId, privateKey } },
  acceptSandbox,
);
// Settings: package name and the JSON of a service account for the Android Publisher API.
const google = googlePlayApi("com.example.game", serviceAccountJson);

// Check a purchase at Apple: with the signed transaction (JWS), or with the transaction id alone.
await verifyApplePurchase(apple, signedTransaction, productId, "consumable");
await verifyApplePurchaseById(apple, transactionId, productId, "consumable");

// Check a purchase at Google, book it, then confirm it (Google refunds it after 3 days otherwise).
const checked = await verifyGooglePurchase(google, acceptSandbox, purchaseToken, productId);
if (!checked.ok) return refuse(checked.reason);
await book(checked.purchase); // yours: once per purchase.storeKey; throw if it fails
await google.consumeProduct(productId, purchaseToken); // durable: google.acknowledgeProduct
```

A check answers `{ ok: true, purchase }` or `{ ok: false, status, reason }`. It does not know your
player: compare `purchase.accountId` (the id your app set when buying, lower case on iOS) with the
signed-in account and decide what a missing one means. Count `purchase.quantity`, and book each
`purchase.storeKey` once. The kind (`consumable` or `durable`) picks Apple's `storeKey`.
`verifyApplePurchaseById` asks Apple only about an id of digits and refuses an answer about another one.

For refunds: `readAppleNotification(apple, signedPayload)` verifies an App Store Server Notification,
`googleVoidedPurchases(google, sinceMs)` lists what Google voided (30 days at most), and
`recheckApplePurchase` / `recheckGooglePurchase` ask about one stored purchase.

## The catalog

Describe your products once, in a file both the server and the app import. `./catalog` has no
imports of its own.

```ts
import { defineProductCatalog } from "@cosmicdrift/kumiko-gaming-payment/catalog";

export const PRODUCTS = defineProductCatalog({
  coins_100: { kind: "consumable" },
  coin_stack: { kind: "consumable", multiQuantity: true },
  starter_pack: { kind: "durable" },
  season_pass: { kind: "subscription" },
});
```

Keep retired products listed: their purchases and refunds still arrive.

## Server

One building block for both stores: redeeming, their notifications, refunds and the purchases the app
never sent.

```ts
import { createStorePurchaseServer } from "@cosmicdrift/kumiko-gaming-payment";

const store = createStorePurchaseServer({
  catalog: PRODUCTS,
  tenantId, // the one tenant purchases are booked in
  settings: () => ({
    apple: {
      bundleId: "com.example.game",
      appAppleId: 1234567890,
      api: { keyId: env.APPLE_KEY_ID, issuerId: env.APPLE_ISSUER_ID, privateKey: env.APPLE_KEY },
    },
    google: { packageName: "com.example.game", serviceAccountJson: env.GOOGLE_SERVICE_ACCOUNT },
    acceptSandbox: true,
  }),
  googlePush: {
    audience: "https://<your-host>/api/purchases/google/notifications",
    serviceAccountEmail: "<push>@<project>.iam.gserviceaccount.com",
  },
  onRefund: async (change, write) => {
    if (change.subscription) {
      // Never refund a subscription by its receipt: set the player's access to what the store says
      // now. Find the player by `purchaseId`, saved when `redeem` booked the subscription. This comes
      // again for as long as the store lists the refund, so set the state, never add or subtract.
      await write("shop:write:subscription-state", {
        purchaseId: change.purchaseId,
        isActive: change.subscription.isActive, // false: the access ends
        expiresAtMs: change.subscription.expiresAtMs,
      });
      return;
    }
    await write(
      change.kind === "refunded" ? "shop:write:refund" : "shop:write:refund-reversed",
      change,
    );
  },
  onPurchase: (purchase, write) => bookReported(purchase, write), // "credited" | "refused"
});

// mount `store.feature`: it brings both routes, the daily job and its own rights, no extraRoutes.
// Redeeming is a write handler of your feature:
store.registerRedeem(r, {
  name: "redeem",
  schema: z.object({ platform: z.enum(["ios", "android"]), token: z.string().min(1) }),
  access: { roles: ["User"] },
  rateLimit: { per: "user", limit: 30, windowSeconds: 60 },
  handler: async (event, _ctx, redeem) => {
    const outcome = await redeem(event.payload, { own: book, unbound: book });
    return { isSuccess: true as const, data: { status: outcome.status } };
  },
});
```

Keep the `rateLimit`: a receipt the store does not know writes an error line, so a player sending
made-up tokens could raise alerts and bury a real one.

`token` is the signed transaction (JWS) on iOS and the purchase token on Android. `productId` may be
sent along: the product is read from the store's answer, and a sent one that differs is refused, so a
device cannot claim another product.

The handler needs no `r.systemScope()` and no `transaction` of its own: `registerRedeem` runs it
outside a database transaction and requires the `store-purchases` feature, so forgetting to mount it
fails at boot. Receipts are unique per tenant, so `redeem` refuses every tenant but `tenantId`
(`other_tenant`).

Settings: the Apple API key is all three values or none, a set service account must be readable, and
`acceptSandbox` has no default. App Review and TestFlight buy in the sandbox against your production
server. `settings` and `googlePush` may be functions, so that importing your features and running
`kumiko check` need no secrets. They are read and checked when a server process starts (`r.startCheck`),
with or without a job runner. A half-set Apple API key, an unreadable service account or a missing
`acceptSandbox` stops that start by name. What is missing as a whole only switches that part off, with
one warning per start: without `settings.apple` or without `google.serviceAccountJson` purchases of
that platform stay `later`; without all of `apple.api` one-time purchases still book, subscriptions stay
`later` and Apple refunds are not rechecked.

### Booking the goods

What `redeem` answers holds no token (`purchase` has no `storeKey`, `purchaseToken` or `receipt`), so
it may be passed on to the app.

`book(purchase, write)` gets a verified purchase with `receipt`, `purchaseId`, `transactionId` (the
order id, undefined when Google names none), `kind`, `quantity` and `isPaid` (false for test, promo
and rewarded ones; Google does not name free trials of subscriptions). It answers `"credited"`,
`"held-by-other-account"` or `"refused"`.

The credit callbacks and `onPurchase` run inside the store's own handlers. `write` runs one of your
write handlers as the system of the tenant, so your feature needs no rights for that; book with
`givePurchase` of the grants in such a handler, or in your own tables.

`receipt` holds Google's purchase token, as does `purchase.purchaseToken`: hand it to the grants,
never store or log it, keep `purchaseId` in your own tables. It is `<platform>:<storeKey>`; a game
that already has receipts in another form passes `receiptOf`.

- Resolve only once the goods are **committed**: Google is told right after. Throw when booking
  fails; the outcome is then `later` and the purchase stays unconfirmed.
- The same purchase arrives more than once. Book each `receipt` once, across all accounts.
- `unbound` is a purchase without an account id, as from app versions that sent none.
- `otherConsumable` is optional: a consumable that another account bought, as when the store delivers
  an unfinished purchase again after a reinstall (never one the store says is consumed). Book it like a new purchase, once per `receipt`
  (`givePurchase`, never `joinPurchase`). One receipt is then exactly one booking, but whoever shows
  an unbooked receipt first gets it. Without it such a purchase is refused.
- `other` is optional and only for durable products and subscriptions that another account bought or
  holds, typically after a reinstall with a new account. Without it such a purchase is refused. With
  it, whoever has the store receipt (a shared or leaked one too) gets the goods on further accounts:
  either limit the accounts (`joinPurchase` of the grants) or move the purchase and take it from the
  previous account (`movePurchase`).

With `@cosmicdrift/kumiko-gaming/grants`, `book` calls `givePurchase` and `onRefund` calls
`refundPurchase` and `reverseRefund` for one-time purchases only. A subscription needs its own branch
that sets the access, as in `onRefund` above. The `game-purchases` recipe shows the wiring of one-time
purchases; it sells no subscription.

### Outcomes

| `status`   | Meaning                                                                                  |
| ---------- | ---------------------------------------------------------------------------------------- |
| `credited` | Booked. `binding` is `own` or `unbound`; `isSettled: false`: redeem again later          |
| `later`    | Store or booking not reachable, or the store is not configured                           |
| `waiting`  | The payment is still open                                                                |
| `refused`  | `reason` says why, among them `other_account`, `unknown_product`, `quantity_not_allowed` |

A genuine purchase of a product that is not in the catalog, a quantity the catalog does not allow, a
purchase the store does not confirm and a confirmation Google Play does not take are logged as
errors; only the last one comes with the goods already booked. Refusals of everyday use stay quiet:
`sandbox_not_accepted`, `apple_revoked`, `google_not_purchased` and `not_active`.

`store.recheckPurchase` and `store.recheckSubscription` ask the store again about a stored purchase. Its
`storeKey` is the transaction id for Apple consumables, the original transaction id for Apple durable
products and subscriptions, and the purchase token on Google.

## Refunds

- Apple: point the App Store Server Notifications (v2) at `/api/purchases/apple/notifications`.
  The route refuses a payload Apple did not sign.
- Google: point a Pub/Sub push of the real-time developer notifications at
  `/api/purchases/google/notifications`, with authentication switched on: pick the service account
  and, if wanted, the audience, and pass both as `googlePush`. The body is only a hint: a refund
  counts once Google's own voided purchases list confirms it.
- `googlePush: { notConfigured: { reason } }` until that is set up: the route refuses every push with
  503 and logs it, so Google keeps the message and sends it again. No placeholder values needed.
- `googlePush: { unverified: { reason } }` switches the sign-in check off. This is unsafe: anyone
  who knows the path can make your server query Google Play.
- A job repeats the check every night, 29 days back. It needs the store credentials.
- Google reports no reversed refunds.

`onRefund` gets the same change more than once, and possibly before the purchase was booked: for a
one-time purchase remember that `receipt` so it is never booked.

A subscription is never blocked by its `receipt` (no `refundPurchase`): Apple keeps it, the original
transaction id, when the player subscribes again in the same group. For a subscription the change
carries `subscription` (`isActive`, `expiresAtMs`), asked from the store at that moment, and the
access follows these two alone. `isActive: true` means one period was refunded or a refund reversed
and the player pays on: take nothing away. The nightly job reports such a change again for as long
as the store lists it.

### Purchases the app never sent

The store requires the `user`, `tenant` and `game-grants` features (the last is the
`.feature` of `createGameGrants` from `@cosmicdrift/kumiko-gaming/grants`, a package you install
yourself): the account a store names is only what an app set when buying, so it is checked before
anything is booked for it.

`onPurchase` gets a verified one-time purchase the store reports by itself: Apple's `ONE_TIME_CHARGE`
(live and in the daily job) and Google's one-time product push (switch on purchase notifications for
the subscription's topic). Book it exactly like in `redeem`, under the same `receipt`; after
`"credited"` Google is told. `purchase.accountId` is set only when the id the app set when buying is
an active member of `tenantId`: not for a deleted or blocked account or one of another tenant.
Without one, `onPurchase` is not called: the purchase is recorded as open and listed by `purchases` of the grants; it is booked once the app
redeems it. A successful redeem and a refund notification close that record, however you book.

A game that does not book with `givePurchase` has to guard each receipt itself: the grants' record
does not stop its booking from paying twice, a refund takes back only what its `onRefund` takes, and
once its own rows go with a deleted account, the receipt no longer counts as spent for the game.

The daily recheck asks Apple's production for its notifications and, with `acceptSandbox`, the
sandbox too. Before an app is released Apple's production refuses its key (401); with
`acceptSandbox` that is only a warning. Every other refusal fails the run and names the store, for
Apple with the environment, and the status (`Apple Production: 500`, `Google Play: 401 …`). A test
that fakes such a refusal throws `APIException`, exported by this package.

Google has no list of purchases, so its side rests on the push being redelivered. A push that stays
lost is recovered by the app: `connect` on start books what was paid and never finished. Subscriptions
are not booked from notifications; they reach your server through `redeem`, `syncAll` and
`recheckSubscription`.

## A test for the app ids

```ts
import { assertStoreSettingsMatchAppJson } from "@cosmicdrift/kumiko-gaming-payment/testing";

assertStoreSettingsMatchAppJson(settings, appJson);
```

## App

`@cosmicdrift/kumiko-gaming-payment/client` is plain TypeScript and imports no store library; a test compiles it with the Hermes compiler of React Native. For a
library with the OpenIAP functions (`expo-iap`, `react-native-iap`) hand its module to
`createOpenIapStoreDevice`, one device per product type; any other library fills `StoreDevice`.

```ts illustration
const store = createStorePurchases({
  device: createOpenIapStoreDevice({ load: () => import("expo-iap"), type: "in-app" }),
  catalog: PRODUCTS,
  confirm: (purchase, { accountId }) => api.redeem(purchase), // answers with the server's outcome
  onUnattendedPurchase: (outcome, purchase) => showOutcome(outcome),
});
await store.connect(player.id); // on start after sign-in, and again after an account change
const outcome = await store.buy("coins_100");
```

The device's product type picks its products from the catalog, and the kind decides whether a
transaction is consumed. A purchase is finished only after `confirm` answered `credited`.

A product id that only one store sells takes `platform: "ios" | "android"` in the catalog; give the
device `platform: Platform.OS` then, and it asks only its own store. Play purchases that are already
acknowledged are confirmed with your server again but not finished a second time.

`introOffer` names the first phase of an offer only: a further reduced phase (free, then reduced) is
not shown, and a reduced price over several billing cycles answers null. The store sheet shows the
full terms.

`connect` books whatever was paid and never finished and reports it to `onUnattendedPurchase`, as do
purchases approved later or redeemed outside the app. `connect` reports `credited` only for what
it completes itself; a product the store merely lists as owned stays silent. On iOS every renewal
is such a purchase, once. If iOS cannot list its unfinished transactions, open purchases are still
booked, but an owned product may be reported again. Call it again to retry. `disconnect()` on
sign-out.

An outcome is `credited`, `cancelled`, `later`, `waiting` or `refused`. Let `confirm` pass the
server's answer on; a thrown error counts as `later`.

- `syncAll(present, { transfer })` hands your server every purchase the store knows, also an empty
  list: that is how it learns of lapsed subscriptions. It finishes nothing. `transfer` only reaches
  `present`, for a server that can move a purchase to this account; the package moves nothing itself.
- A second `buy` while one runs answers `later`; with `secondBuy: "join"` it returns the running
  one's outcome.
- `products()`, `restore()` and `pendingProductIds()` do what their names say. Products of the OpenIAP
  device carry `offerToken` and `introOffer`.
- Let the library redeliver unfinished purchases. Pass `log` to `createStorePurchases` and
  `createOpenIapStoreDevice` to see the errors they recover from.

## License

MIT, see [LICENSE](./LICENSE). Part of [Kumiko](https://github.com/CosmicDriftGameStudio/kumiko-framework).
