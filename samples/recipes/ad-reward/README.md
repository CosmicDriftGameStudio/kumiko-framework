# Ad Reward

Rewarded video ads where the server pays out only after AdMob's server-side verification (SSV) confirmed the video. Without that, anyone could fake a "video watched" request and take the reward.

## What you learn here

- `defineAdPlacements` is the one place the placements are described: name, limit per UTC day or UTC week (Monday start), cooldown and the ad unit per platform (`null` while there is none). Server and app import the same value.
- `createAdReward` returns the feature and the path of its callback. `rewards` needs one entry per placement, so a placement without a reward, or a reward for an unknown placement, is a type error and throws at startup.
- A reward runs in the transaction that confirms the claim. Here every placement records a one-time grant from `@cosmicdrift/kumiko-gaming/grants` with the `claimId` as its source.
- After a video the reward has only the system role. A write it is refused fails the reward, even if ignored: the claim stays open and Google retries. `src/__tests__/reward-rights.integration.test.ts` shows each case.
- `ad-reward:write:start-claim` opens a claim and returns `claimId`, `customData` and `expiresInMs`; while a claim is open it is handed out again, so an interrupted video does not cost a slot. Limit and cooldown are counted per user and placement under a lock.
- `ad-reward:query:allowance` says how many videos are left, so the app recounts nothing.
- AdMob calls the SSV route after a video. The route checks the signature against Google's public keys, confirms a claim only for an ad unit of its own placement, and logs on error level every verified callback that credits nothing.
- `skipsVideo(ctx, userId, placement)` confirms a claim without a video, for example for paying users. Limit and cooldown still apply.

## Wiring

```ts illustration
const ads = adReward(); // createAdReward({ placements, rewards, skipsVideo })
ads.feature; // in APP_FEATURES, it serves the callback itself
```

Set the SSV callback URL of each ad unit in the AdMob console to `https://<your-host>/api/ssv/admob` (or your `callbackPath`).

## Test with a signed callback

`@cosmicdrift/kumiko-gaming-ads/testing` creates a throwaway ECDSA P-256 key like Google's. `createAdmobTestSigner()` gives you `fetchVerifierKeys` for the options and `signedCallbackUrl(params)` for the request, so no test talks to Google.

## Run the test

From the repo root; the test needs the Postgres and Redis from `docker-compose.yml`:

```bash
bun install
docker compose up -d
bun test --config=bunfig.integration.toml samples/recipes/ad-reward
```

## License

MIT, see [LICENSE](../../../LICENSE).
