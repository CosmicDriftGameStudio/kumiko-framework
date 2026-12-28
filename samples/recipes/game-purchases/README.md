# Game Purchases

Store purchases (`@cosmicdrift/kumiko-gaming-payment`) wired to one-time grants (`@cosmicdrift/kumiko-gaming/grants`): the player redeems what the store sold, the goods are booked once, also when the app never sends the purchase, and a refund takes them back.

## What it shows

- A purchase from Apple or Google is credited once, also when the app never sends it: the store's own report books it.
- A refund takes the goods back through `grants.refundPurchase`, a reversed refund returns them.
- The same receipt on a second account joins or moves the purchase, as your game decides; a purchase that names no player waits until staff assign it.

## Wire it up

1. `createShop({ settings, tenantId, googlePush })`, `settings` and `googlePush` as values or as functions read at the server's start: mount `shop.features`, which brings the store routes and the daily recheck along. No `extraRoutes`. A missing or unusable setting stops the server start through `r.startCheck`, never `kumiko check`. Enter `/api/purchases/apple/notifications` and `/api/purchases/google/notifications` at the stores, the Google push with authentication switched on; `googlePush` names its audience and service account.
2. `shop-checkout:write:redeem` is what the app's `confirm` calls, registered with `store.registerRedeem`: the booking is committed before the store is told, and the game needs no system rights of its own.
3. `shop:write:book` credits with `grants.givePurchase` under `purchase.receipt`. `onRefund` calls `grants.refundPurchase` and `grants.reverseRefund` with `change.receipt`. `onPurchase` books what the store reports by itself; a purchase that names no player is recorded as open without it. `shop:query:purchases` lists purchases by `purchaseId`, without receipts; the staff hands an open one to a player with `shop:write:assign`.
4. The same receipt on another account (restore from the app on a new guest account) is decided by `other` of `redeem`: here `grants.joinPurchase` with `maxAccounts: 3`, for durable products. `grants.movePurchase` moves it instead. A consumable nobody booked yet is decided by `otherConsumable`: here `givePurchase`, so it pays out once. Without the choice it is refused with `other_account`. The `user` and `tenant` features are required by the store.
5. `shop:write:collect` hands the player what waits for him.

## Don't skip

- `onRefund` returns early for a subscription (`change.subscription`): refunding its receipt would swallow the next subscription the player takes out, so its access follows `isActive` and `expiresAtMs`.
- The booking handlers admit only the system. A player who could call them would give himself anything.
- A refund of goods already collected answers `wasClaimed: true`: taking the coins back is your game's rule.
- With `user-data-rights`, also mount `gameGrantsUserDataFeature`.

## Run the test

From the repo root; the test needs the Postgres and Redis from `docker-compose.yml`:

```bash
bun install
docker compose up -d
bun test --config=bunfig.integration.toml samples/recipes/game-purchases
```

## License

MIT, see [LICENSE](../../../LICENSE).
