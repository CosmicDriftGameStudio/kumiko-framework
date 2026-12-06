# Sample: Ad Reward

Rewarded video ads where the server pays out only after AdMob's server-side verification (SSV) confirmed the video. Without that, anyone could fake a "video watched" request and take the reward.

## What you learn here

- The app declares placements as data: name, a limit per UTC day or UTC week (Monday start) and a cooldown. A new placement needs no new server code.
- `ad-reward:write:start-claim` opens a claim for the calling user and returns `claimId` and `customData`. Limit and cooldown are counted per user and placement under a lock, so two parallel claims cannot both take the last slot. An open claim holds its slot for `claimTtlSeconds` (default 15 minutes).
- The app shows the video with `customData` as AdMob `custom_data` and the user's id as `user_id`. AdMob then calls the SSV route. The route checks the signature against Google's public keys (cached; `verifierKeysUrl` overrides the endpoint), refuses ad units that are not in `adUnitIds` and confirms the claim once. A forged, repeated or foreign callback confirms nothing.
- The app polls `ad-reward:query:claim` until the status is `confirmed` or `rejected` (an open claim past its time to live reads as rejected, reason `expired`).
- A confirmed claim emits `ad-reward:event:granted` with `placement`, `userId`, `claimId` and `source`. The reward is the app's reaction to that event (here a `r.multiStreamProjection` crediting coins; a job with `trigger: { on }` works too). The delivery is at least once, so the reaction must tolerate a repeat of the same `claimId`.
- `skipsVideo(ctx, userId, placement)` lets the app confirm a claim without a video, for example for paying users. Limit and cooldown still apply, and the event carries `source: "skipped-video"`.

## Wiring

```ts
const options = adRewardOptions(); // placements, adUnitIds, skipsVideo
createAdRewardFeature(options); // in APP_FEATURES
createAdRewardCallbackRoute(options); // in extraRoutes, default path /ssv/admob
```

Set the SSV callback URL of the ad unit in the AdMob console to `https://<your-host>/ssv/admob` (or your `callbackPath`).

## Test with a signed callback

`@cosmicdrift/kumiko-bundled-features/ad-reward/testing` creates a throwaway ECDSA P-256 key like Google's. `createAdmobTestSigner()` gives you `fetchVerifierKeys` for the options and `signedCallbackUrl(params)` for the request, so no test talks to Google.

## Run the test

Needs the local Postgres and Redis from `docker compose up -d`.

```
bun test --config=bunfig.integration.toml samples/recipes/ad-reward
```
