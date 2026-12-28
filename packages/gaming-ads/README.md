# @cosmicdrift/kumiko-gaming-ads

Rewarded video ads for games and apps built with [Kumiko](https://github.com/CosmicDriftGameStudio/kumiko-framework): your server grants the reward only after AdMob's server-side verification (SSV) confirmed the video, so a faked "video watched" request earns nothing.

## Install

```bash
bun add @cosmicdrift/kumiko-gaming-ads
```

## Only the callback check

Take `createAdReward` (below) when claims, limits and the callback route may run the way this package
does them. A game with its own callback route checks the signature with `createAdmobSsvVerifier` and
reads the parameters with `readSignedCallbackParams`:

```ts illustration
import {
  createAdmobSsvVerifier,
  readSignedCallbackParams,
} from "@cosmicdrift/kumiko-gaming-ads";

// No settings needed: without a fetcher of your own, Google's public keys are downloaded.
const verifier = createAdmobSsvVerifier({ fetchVerifierKeys: undefined });
const checked = await verifier.verifyRequest(request.url);
if (checked.verdict !== "valid") return refuse(checked.verdict);
const params = readSignedCallbackParams(checked.signedContent);
if (params === undefined) return refuse("ambiguous");
```

Read only these parameters, never those of the raw URL: it can be re-encoded to split differently.
`undefined` means a part without a name or a repeated name. Check `ad_unit` against your own units,
since any AdMob publisher can produce validly signed callbacks.

## One description of your placements

Server and app import the same value. `./contract` is plain data and names, without anything that runs on a server.

```ts
// shared/ads.ts
import { defineAdPlacements } from "@cosmicdrift/kumiko-gaming-ads/contract";

export const placements = defineAdPlacements({
  "double-reward": {
    limit: { max: 3, per: "day" }, // "day", "week" (UTC, Monday start) or "subject"
    cooldownSeconds: 60,
    // null while AdMob has no unit yet: there is no video then, on that platform
    adUnitIds: { ios: "ca-app-pub-1234567890123456/1111111111", android: null },
  },
});
```

A malformed ad unit id or a leftover placeholder throws when the value is built.

## Server

```ts
import { adRewardUserDataFeature, createAdReward } from "@cosmicdrift/kumiko-gaming-ads";

const ads = createAdReward({
  placements,
  // one entry per placement: a missing or an unknown one is a type error, and createAdReward throws
  rewards: {
    "double-reward": async (ctx, claim) => {
      await creditReward(ctx, claim.userId, `ad:${claim.claimId}`);
      return undefined;
    },
  },
});

export const features = [ads.feature, adRewardUserDataFeature];
```

Set the SSV callback URL of each ad unit in the AdMob console to `https://<your-host>/api/ssv/admob` (`ads.callbackPath`). The reward name of the ad unit there must contain neither `&` nor `=`, otherwise every real callback is refused as ambiguous.

The feature serves that path itself, there is no route to mount. It skips the login: instead, the signature is checked before anything runs, and it may dispatch nothing but the confirmation of a claim.

`adRewardUserDataFeature` covers export and erasure of the claims; mount it when your app mounts `user-data-rights`. Without it, call `await forgetAdClaims(ctx, userId)` where your app deletes an account. It purges for good, so the write handler calling it declares `agent: { risk: "high" }` and decides who may erase that user.

A runnable example with a test is in [samples/recipes/ad-reward](https://github.com/CosmicDriftGameStudio/kumiko-framework/tree/main/samples/recipes/ad-reward).

### Booking the reward

A reward runs inside the transaction that grants the claim, after a verified video and after a skipped one. `claim` carries `claimId`, `userId`, `placement`, `source` and, if set, `subject`. Credit `claim.userId`: `ctx.user` is the system user after a video and the player after a skipped one.

A returned write failure or a thrown error rolls back the claim together with your writes: after a video the callback answers 500 and Google retries, and a skipped-video `start-claim` fails without leaving a claim. Effects outside the database are not rolled back, so keep them out of a reward. Book once per claim id; `@cosmicdrift/kumiko-gaming` offers this as `./grants`, this package does not depend on it.

A repeated callback does not call the reward again. Use the `ad-reward:event:granted` event for reactions that may run later.

### Rights of the reward

After a video the reward runs as the system user with the role `SYSTEM_ROLE` only; a callback from outside gets no app role. After a skipped video it runs as the player. So allow the system role on your own handler (`access: { roles: ["User", SYSTEM_ROLE] }`), and call other features through their functions, not their handlers.

A `ctx.dispatch.write` or `writeAs` that fails inside a reward fails the whole reward with `reward_write_rejected`, also when the reward ignores the result: the claim stays unconfirmed, Google's retry runs it again, and the message and the error log name the handler and the cause. Test the reward of every placement once with a callback signed by `createAdmobTestSigner()`, for a player `skipsVideo` does not skip: that request has exactly the rights of production.

### What the server answers

- `ad-reward:write:start-claim` returns `claimId`, `status`, `customData` and `expiresInMs`. While a claim of this placement and subject is open, it is returned again instead of a second one, so an interrupted video costs no slot. With `claimRenewSeconds` (default and minimum 120) or less left, it is released and a new one starts, which takes the same slot; an app in the field that asks again by its own clock may need a higher value.
- `ad-reward:query:claim` reads one claim.
- `ad-reward:query:allowance` returns `left`, `confirmed`, `open` (and `retryAfterMs`) per placement. `confirmed` and `open` count the claims of the running period (per subject: of that subject); open claims do not reduce `left`. A placement limited per subject is listed when you pass `subjects: { <placement>: <subject> }`.
- `ad-reward:write:release-claim` gives up an open claim.

The names, `AdRewardFailureReasons`, `ClaimStatuses` and the answer types are exported by `.`, `./client` and `./contract`.

### Callbacks that credit nothing

Every callback with a valid signature that credits nothing is logged on error level with a `reason`, the placement and the ad unit, without personal data: `unknown-claim`, `wrong-ad-unit` (a unit of another placement; the claim stays open), `expired`, `already-resolved`, `transaction-reused`, `foreign-ad-unit`, `ambiguous-parameters`, `unreadable-user-or-custom-data`, `confirm-failed` (a reward failed; Google retries), `reward-write-rejected` (a write inside the reward was refused; with handler and cause). A repeat of a credited callback is not logged. Alert on this log line.

## App

`@cosmicdrift/kumiko-gaming-ads/client` is plain TypeScript and imports no device library; a test compiles it with the Hermes compiler of React Native. It runs the flow: claim; then, only if a video is needed, consent, the tracking question and the SDK; video, waiting for the server's confirmation.

For `react-native-google-mobile-ads` with `expo-tracking-transparency` the adapter is included; you hand it the modules:

```ts
import { createGoogleMobileAdsDevice } from "@cosmicdrift/kumiko-gaming-ads/client";

export const adDevice = createGoogleMobileAdsDevice({
  load: () => import("react-native-google-mobile-ads"),
  loadTracking: () => import("expo-tracking-transparency"),
  platform: "ios",
  isTestBuild: __DEV__, // true loads Google's demo units, never yours
  maxAdContentRating: "T",
});
```

Personalized ads follow from the consent, and tracking is asked only where the consent allows storing on the device. For the button to change the choice, `adDevice.isPrivacyOptionsRequired()` says whether to show it and `videos.openPrivacyOptions()` opens the form. For other libraries, implement `AdDevice` yourself.

```ts
const videos = createRewardedVideos({
  placements,
  platform: "ios",
  account: () => session.userId ?? null, // the id your server knows the player by
  device: adDevice,
  server: { startClaim, readClaim, releaseClaim, isLimitReached, isTransient }, // your calls
  clock: {
    now: Date.now,
    wait: (ms) => new Promise((done) => setTimeout(done, ms)),
    schedule: (ms, run) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
  },
});

const result = await videos.watch({ placement: "double-reward" });
if (result.kind === "rewarded") await fetchReward();
```

`account` is asked on every call and before every timer runs, so sign-out and account switch need no call of their own: a video prepared for another account is discarded, never shown, its timers are stopped and `preload` has to be asked for again. Claims are stored per account: the next account never uses one of the previous one, which finds it again when it signs back in.

The claim is started before the player is asked anything. When the server answers it at once (granted by `skipsVideo`, or refused because the limit is used up or the subject is unknown), `watch` and `preload` end there: no consent form, no tracking question, no SDK start. A claim whose consent step fails or whose video is not watched is used again. Once the consent allowed no ads or preparing them failed, `preload` and its timer prepare them first and start a claim only when that works, so such a device stops asking your server; `watch` still claims first, so a grant without a video reaches the player.

The client prints nothing; pass `log: (message, error) => …` to see the errors it recovers from.

For a placement you called `preload` for (until `dispose` or another account; `watch` alone starts no timer), a load that failed on the device, because the consent allows no ads or because `isTransient` says so is tried again a minute later (a `preload` before then does nothing, so you may call it on every change), and an expired video is replaced. What the server refuses (limit, unknown subject, `closed`) is never asked again by itself. `onChange` tells your UI. Call `dispose()` when you drop the object. Open the privacy options only with `openPrivacyOptions()` of this object, not of the device: it reads the changed consent and loads the preloaded videos again. Pass a persisted `claims` store so an app restart loses no watched video.

A video marked `isUnverified` (every video of a test build) makes the client call your optional `server.confirmUnverified(claimId)` once it was watched. If it throws an error that is not `isTransient`, the claim is released and `watch` answers "rejected"; otherwise the next `watch` asks again. This package ships no route or handler that confirms a claim without the ad network's verification; whether your server may do that, and for whom, is its decision alone.

## Limit per subject

`start-claim` takes an optional `subject` (a target such as a season or event id; letters, digits, `:`, `_`, `-`, up to 100 characters). With `limit.per: "subject"` a user may claim at most `max` times per placement and subject, without a time window.

- `acceptsSubject: { <placement>: (ctx, userId, subject) => … }` is required for such a placement, otherwise `createAdReward` throws. It runs before any claim exists and must check that the subject exists and may be claimed, or a player can mint unlimited claims with made-up ids. A refused subject fails with `unknown_subject`, a missing one with `subject_required`.
- A used-up subject fails with `limit_reached` and no `retryAfterMs`.
- Placements limited per day or week take a `subject` only if they have an `acceptsSubject` entry too.
- The subject is stored on the claim, returned by `ad-reward:query:claim`, carried by `ad-reward:event:granted` and passed to `skipsVideo(ctx, userId, placement, subject)`.

## Operations

- `isOpen: async (ctx) => …` switches new claims off (`closed`), skipped videos too. Claims started before are still confirmed.
- `callbackRateLimitPerMinute` (default 5000) caps callbacks per IP and minute. Google calls from few IPs, so keep it above your peak of rewarded views per minute; forged callbacks are dropped by the signature check anyway.
- `start-claim` allows 30 calls per user and minute and rejects the user's open claims of that placement past their time to live (`claimTtlSeconds`, default 900) as `expired`, but only when the start succeeds.
- A callback with a `key_id` that is not in the held key list answers 503 with `Retry-After` while the key list cannot be refreshed (key rotation); only a freshly loaded list without the key answers 403.
- `./testing`: `createAdmobTestSigner()` signs callbacks with a throwaway ECDSA P-256 key, so tests never talk to Google.

## License

MIT, see [LICENSE](./LICENSE).
