import { ClaimStatuses } from "../constants.ts";
import {
  type AdPlacements,
  type AdPlatform,
  assertAdPlacements,
  type ClaimStatus,
  type StartedClaim,
} from "../contract.ts";
import type { AdDevice, LoadedVideo } from "./ad-device.ts";
import { type AdPreparation, type ClientLog, prepareAds } from "./prepare-ads.ts";

export const CONFIRM_ATTEMPTS = 8;
export const CONFIRM_POLL_MS = 1000;
// ad networks let a loaded ad expire after an hour
const AD_MAX_AGE_MS = 55 * 60_000;
// a claim should still be open when the video ends and the callback arrives
const CLAIM_EXPIRY_MARGIN_MS = 2 * 60_000;
const PRELOAD_RETRY_MS = 60_000;

export type VideoRequest<Name extends string = string> = {
  readonly placement: Name;
  readonly subject?: string;
};

export type VideoClaim = {
  readonly claimId: string;
  readonly customData: string;
  /** After this the server is asked again, which hands out the same claim while it is open. */
  readonly usableUntil: number;
  /** Watched or granted, but the server's confirmation has not been seen yet. */
  readonly isAwaitingConfirmation: boolean;
  /** The video watched was unverified and `confirmUnverified` has not succeeded for it yet. */
  readonly isUnverified?: boolean;
};

/** Claims by account, placement and subject; persist it so an app restart costs no claim and loses no reward. */
export type VideoClaimStore = {
  read(): Readonly<Record<string, VideoClaim>>;
  write(claims: Readonly<Record<string, VideoClaim>>): void;
};

export type VideoServer = {
  /** `ad-reward:write:start-claim` */
  startClaim(request: VideoRequest): Promise<StartedClaim>;
  /** `ad-reward:query:claim`, unwrapped */
  readClaim(claimId: string): Promise<{ readonly status: ClaimStatus } | null>;
  /** `ad-reward:write:release-claim`, so that a claim your server refused frees its slot. */
  releaseClaim(claimId: string): Promise<unknown>;
  /**
   * Called after a video marked `isUnverified` was watched. The ad network does not vouch for such a
   * video, so whether this may grant anything is for your server alone to decide. An error that is
   * not `isTransient` is a final no: the claim is released and dropped.
   */
  confirmUnverified?(claimId: string): Promise<void>;
  /** Whether a thrown `startClaim` error means the placement's limit is used up. */
  isLimitReached(error: unknown): boolean;
  /**
   * Whether a thrown `startClaim` or `confirmUnverified` error is trouble worth another try: no
   * answer or a server fault.
   * False for everything the server refuses on purpose, which is not asked again by itself.
   */
  isTransient(error: unknown): boolean;
};

export type VideoClock = {
  now(): number;
  wait(ms: number): Promise<void>;
  /** Runs `run` after `ms`; the returned function cancels it. */
  schedule(ms: number, run: () => void): () => void;
};

export type RewardedVideoResult =
  | { readonly kind: "rewarded"; readonly claimId: string }
  | { readonly kind: "dismissed" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "limit" }
  | { readonly kind: "busy" }
  /** Watched, not confirmed yet; the next `watch` asks again instead of showing another video. */
  | { readonly kind: "unconfirmed"; readonly claimId: string }
  | { readonly kind: "rejected"; readonly claimId: string }
  | { readonly kind: "failed"; readonly error: unknown };

export type RewardedVideoOptions<Name extends string> = {
  /** The value from `defineAdPlacements`, the same one the server passes to `createAdReward`. */
  readonly placements: AdPlacements<Name>;
  readonly platform: AdPlatform;
  /**
   * The signed-in user's id as the server knows it, or null when signed out; asked on every call,
   * so that nothing prepared for another account is ever shown.
   */
  readonly account: () => string | null;
  readonly device: AdDevice;
  readonly server: VideoServer;
  readonly clock: VideoClock;
  readonly claims?: VideoClaimStore;
  readonly confirmAttempts?: number;
  readonly confirmPollMs?: number;
  /** The player has answered the consent questions, so preloading asks nothing anymore. */
  readonly onAdsPrepared?: (preparation: AdPreparation) => void;
  /** Something a button shows may have changed. */
  readonly onChange?: () => void;
  readonly log?: ClientLog;
};

type LoadOutcome =
  | { readonly kind: "ready" }
  | { readonly kind: "granted" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "limit" }
  | { readonly kind: "failed"; readonly error: unknown };

const slotOf = ({ placement, subject }: VideoRequest) => `${placement}|${subject ?? ""}`;
const claimKeyOf = (account: string, request: VideoRequest) => `${account}|${slotOf(request)}`;

function memoryClaimStore(): VideoClaimStore {
  let held: Readonly<Record<string, VideoClaim>> = {};
  return {
    read: () => held,
    write: (claims) => {
      held = claims;
    },
  };
}

export function createRewardedVideos<Name extends string>(options: RewardedVideoOptions<Name>) {
  const { device, server, clock } = options;
  assertAdPlacements(options.placements);
  const store = options.claims ?? memoryClaimStore();
  const attempts = options.confirmAttempts ?? CONFIRM_ATTEMPTS;
  const pollMs = options.confirmPollMs ?? CONFIRM_POLL_MS;

  // videos and timers are kept by slot and belong to `seenAccount`; claims are kept by account
  const ready = new Map<string, { video: LoadedVideo; until: number }>();
  const loading = new Map<string, Promise<LoadOutcome>>();
  const busy = new Set<string>();
  const failedAt = new Map<string, number>();
  // slots whose ads could not be prepared last time, and the checks running for them
  const unprepared = new Set<string>();
  const checking = new Set<string>();
  const reloads = new Map<string, () => void>();
  // only the slots the app asked to keep ready are loaded or replaced by a timer
  const keptReady = new Map<string, VideoRequest<Name>>();
  const dueReloads = new Map<string, number>();
  let isDisposed = false;
  let preparing: Promise<AdPreparation> | null = null;
  let seenAccount = options.account();
  // counts how often loaded videos were dropped, so that none asked for before is kept
  let round = 0;
  const changed = () => options.onChange?.();

  function currentAccount(): string | null {
    const account = options.account();
    if (account !== seenAccount) {
      // noted first: dropping tells the app, which asks again
      seenAccount = account;
      keptReady.clear();
      dropLoaded();
    }
    return account;
  }

  const claimOf = (key: string): VideoClaim | undefined => store.read()[key];
  const keepClaim = (key: string, claim: VideoClaim | undefined) => {
    const { [key]: _, ...others } = store.read();
    store.write(claim ? { ...others, [key]: claim } : others);
    changed();
  };

  async function prepare(): Promise<AdPreparation> {
    preparing ??= prepareAds(device, options.log);
    const current = preparing;
    try {
      const preparation = await current;
      if (preparation.kind === "refused" && preparing === current) preparing = null;
      options.onAdsPrepared?.(preparation);
      return preparation;
    } catch (error) {
      if (preparing === current) preparing = null;
      throw error;
    }
  }

  async function prepareFor(slot: string): Promise<AdPreparation> {
    const startedRound = round;
    try {
      const preparation = await prepare();
      if (preparation.kind === "ready") unprepared.delete(slot);
      else if (startedRound === round) unprepared.add(slot);
      return preparation;
    } catch (error) {
      if (startedRound === round) unprepared.add(slot);
      throw error;
    }
  }

  const fresh = (slot: string) => {
    const loaded = ready.get(slot);
    if (!loaded || clock.now() < loaded.until) return loaded;
    loaded.video.discard();
    ready.delete(slot);
    return undefined;
  };

  // only the server knows whether an unwatched claim is still open; it hands an open one out again
  async function claimFor(request: VideoRequest, account: string): Promise<VideoClaim | undefined> {
    const key = claimKeyOf(account, request);
    const kept = claimOf(key);
    if (kept?.isAwaitingConfirmation) return kept;
    let started = await server.startClaim(request);
    const isRunningOut =
      started.status !== ClaimStatuses.confirmed && started.expiresInMs <= CLAIM_EXPIRY_MARGIN_MS;
    // a claim the server hands out again may expire before the video is confirmed: once, a new one
    if (isRunningOut && options.account() === account) {
      await release(started.claimId);
      started = await server.startClaim(request);
    }
    // the session changed under the call: whose claim this is cannot be told
    if (options.account() !== account) return undefined;
    const remaining = started.expiresInMs;
    const usableFor =
      remaining > CLAIM_EXPIRY_MARGIN_MS ? remaining - CLAIM_EXPIRY_MARGIN_MS : remaining;
    const claim = {
      claimId: started.claimId,
      customData: started.customData,
      usableUntil: clock.now() + Math.min(AD_MAX_AGE_MS, usableFor),
      // granted without a video: the next watch reports it
      isAwaitingConfirmation: started.status === ClaimStatuses.confirmed,
    };
    keepClaim(key, claim);
    return claim;
  }

  function cancelReload(slot: string) {
    reloads.get(slot)?.();
    reloads.delete(slot);
    dueReloads.delete(slot);
  }

  function reloadAt(request: VideoRequest<Name>, dueAt: number) {
    const slot = slotOf(request);
    cancelReload(slot);
    if (isDisposed) return;
    dueReloads.set(slot, dueAt);
    if (!keptReady.has(slot)) return;
    const cancel = clock.schedule(Math.max(dueAt - clock.now(), 0), () => {
      reloads.delete(slot);
      // timers may fire a moment early
      if (clock.now() < dueAt) reloadAt(request, dueAt);
      else void reload(request);
    });
    reloads.set(slot, cancel);
  }

  // a failed load is tried again and an expired video replaced, so that the button comes back
  async function reload(request: VideoRequest<Name>) {
    currentAccount();
    // another account since the timer was set: it has asked for nothing yet
    if (!keptReady.has(slotOf(request))) return;
    fresh(slotOf(request));
    changed();
    await loadAhead(request);
  }

  async function loadAhead(request: VideoRequest<Name>): Promise<void> {
    const account = currentAccount();
    const slot = slotOf(request);
    if (account === null || busy.has(slot) || loading.has(slot) || fresh(slot)) return;
    // a load reports a change even when it did nothing, and a caller may preload on every change
    if (options.placements[request.placement].adUnitIds[options.platform] === null) return;
    if (claimOf(claimKeyOf(account, request))?.isAwaitingConfirmation) return;
    if (clock.now() - (failedAt.get(slot) ?? Number.NEGATIVE_INFINITY) < PRELOAD_RETRY_MS) return;
    if (unprepared.has(slot)) return prepareThenLoad(request);
    await load(request, account);
  }

  // Nobody tapped, so a device that cannot prepare ads is found out without asking the server. A
  // tap claims first as ever: the server may grant without a video, which needs no consent.
  async function prepareThenLoad(request: VideoRequest<Name>): Promise<void> {
    const slot = slotOf(request);
    const startedRound = round;
    const check = `${startedRound}|${slot}`;
    if (checking.has(check)) return;
    checking.add(check);
    try {
      const preparation = await prepareFor(slot);
      if (startedRound !== round) return;
      if (preparation.kind === "refused") noteFailure(request);
      else await loadAhead(request);
    } catch (error) {
      if (startedRound === round) noteTrouble(request, error);
    } finally {
      checking.delete(check);
    }
  }

  function noteFailure(request: VideoRequest<Name>) {
    failedAt.set(slotOf(request), clock.now());
    reloadAt(request, clock.now() + PRELOAD_RETRY_MS);
  }

  function noteTrouble(request: VideoRequest<Name>, error: unknown): LoadOutcome {
    noteFailure(request);
    options.log?.("Could not prepare a video", error);
    return { kind: "failed", error };
  }

  function noteClaimError(request: VideoRequest<Name>, error: unknown): LoadOutcome {
    const isLimit = server.isLimitReached(error);
    if (!isLimit && server.isTransient(error)) return noteTrouble(request, error);
    const slot = slotOf(request);
    failedAt.set(slot, clock.now());
    cancelReload(slot);
    if (isLimit) return { kind: "limit" };
    options.log?.("The server refused a video", error);
    return { kind: "unavailable" };
  }

  async function loadNow(request: VideoRequest<Name>, account: string): Promise<LoadOutcome> {
    const slot = slotOf(request);
    const adUnitId = options.placements[request.placement].adUnitIds[options.platform];
    if (adUnitId === null) return { kind: "unavailable" };
    const startedRound = round;
    const isStale = () => startedRound !== round || options.account() !== account;
    let claim: VideoClaim | undefined;
    try {
      // the server may settle a claim at once, so it is asked before the player is
      claim = await claimFor(request, account);
    } catch (error) {
      return isStale() ? { kind: "unavailable" } : noteClaimError(request, error);
    }
    if (!claim) return { kind: "unavailable" };
    try {
      if (claim.isAwaitingConfirmation) return { kind: "granted" };
      const preparation = await prepareFor(slot);
      if (preparation.kind === "refused") {
        // unnoted, the next preload would start a claim again at once
        if (!isStale()) noteFailure(request);
        return { kind: "unavailable" };
      }
      const video = await device.loadVideo({
        adUnitId,
        userId: account,
        customData: claim.customData,
        isPersonalizedAllowed: preparation.isPersonalizedAllowed,
      });
      if (isStale()) {
        video?.discard();
        return { kind: "unavailable" };
      }
      if (video) {
        ready.set(slot, { video, until: claim.usableUntil });
        failedAt.delete(slot);
        reloadAt(request, claim.usableUntil);
        return { kind: "ready" };
      }
      noteFailure(request);
      return { kind: "unavailable" };
    } catch (error) {
      return isStale() ? { kind: "failed", error } : noteTrouble(request, error);
    }
  }

  function load(request: VideoRequest<Name>, account: string): Promise<LoadOutcome> {
    const slot = slotOf(request);
    const running = loading.get(slot);
    if (running !== undefined) return running;
    const started: Promise<LoadOutcome> = loadNow(request, account).finally(() => {
      if (loading.get(slot) === started) loading.delete(slot);
      changed();
    });
    loading.set(slot, started);
    return started;
  }

  async function release(claimId: string) {
    try {
      await server.releaseClaim(claimId);
    } catch (error) {
      // the server lets it expire; until then start-claim hands it out again
      options.log?.("Could not release a refused claim", error);
    }
  }

  // trouble leaves the mark on the claim, so the next watch asks the server again
  async function confirmUnverified(
    account: string,
    key: string,
    claimId: string,
  ): Promise<"refused" | undefined> {
    // another account's session would be refused for this claim and lose it
    if (options.account() !== account) return;
    const claim = claimOf(key);
    if (claim?.claimId !== claimId || !claim.isUnverified || !server.confirmUnverified) return;
    try {
      await server.confirmUnverified(claimId);
      const { isUnverified: _, ...confirmed } = claim;
      keepClaim(key, confirmed);
    } catch (error) {
      options.log?.("Could not confirm an unverified video", error);
      if (server.isTransient(error) || options.account() !== account) return;
      keepClaim(key, undefined);
      await release(claimId);
      return "refused";
    }
  }

  // every answer is the current session's: after an account change none of them is about this claim
  async function confirm(
    account: string,
    key: string,
    claimId: string,
  ): Promise<RewardedVideoResult> {
    if ((await confirmUnverified(account, key, claimId)) === "refused")
      return { kind: "rejected", claimId };
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (attempt > 0) await clock.wait(pollMs);
      if (options.account() !== account) break;
      const claim = await server.readClaim(claimId);
      if (options.account() !== account) break;
      if (claim === null || claim.status === ClaimStatuses.rejected) {
        keepClaim(key, undefined);
        return { kind: "rejected", claimId };
      }
      if (claim.status === ClaimStatuses.confirmed) {
        keepClaim(key, undefined);
        return { kind: "rewarded", claimId };
      }
    }
    return { kind: "unconfirmed", claimId };
  }

  async function show(request: VideoRequest<Name>): Promise<RewardedVideoResult> {
    const account = currentAccount();
    if (account === null) return { kind: "unavailable" };
    const slot = slotOf(request);
    const key = claimKeyOf(account, request);
    const waiting = claimOf(key);
    if (waiting?.isAwaitingConfirmation) {
      const result = await confirm(account, key, waiting.claimId);
      // a dead claim makes way for a new video
      if (result.kind !== "rejected") return result;
    }
    if (!fresh(slot)) {
      const outcome = await load(request, account);
      if (outcome.kind === "limit" || outcome.kind === "failed") return outcome;
      const granted = claimOf(key);
      if (outcome.kind === "granted" && granted) return confirm(account, key, granted.claimId);
    }
    if (currentAccount() !== account) return { kind: "unavailable" };
    const loaded = fresh(slot);
    const claim = claimOf(key);
    if (!loaded || !claim) return { kind: "unavailable" };
    ready.delete(slot);
    cancelReload(slot);
    const shown = await loaded.video.show();
    if (shown !== "completed") return { kind: shown };
    keepClaim(key, {
      ...claim,
      isAwaitingConfirmation: true,
      ...(loaded.video.isUnverified && { isUnverified: true }),
    });
    return confirm(account, key, claim.claimId);
  }

  function dropLoaded() {
    round += 1;
    for (const { video } of ready.values()) video.discard();
    ready.clear();
    loading.clear();
    failedAt.clear();
    unprepared.clear();
    for (const slot of [...dueReloads.keys()]) cancelReload(slot);
    changed();
  }

  return {
    async watch(request: VideoRequest<Name>): Promise<RewardedVideoResult> {
      const slot = slotOf(request);
      if (busy.has(slot)) return { kind: "busy" };
      busy.add(slot);
      changed();
      try {
        return await show(request);
      } catch (error) {
        options.log?.("The video did not work", error);
        return { kind: "failed", error };
      } finally {
        busy.delete(slot);
        changed();
      }
    },
    /**
     * Loads a video ahead of the tap. It opens a claim and may bring up the consent form, so call
     * it only for a player who has watched or asked before and still has videos left. From then on a
     * load that failed on the device or the network is tried again and an expired video replaced
     * until `dispose` or another account; what the server refuses waits for your next call.
     */
    async preload(request: VideoRequest<Name>): Promise<void> {
      currentAccount();
      const slot = slotOf(request);
      keptReady.set(slot, request);
      // a failure or a video from before this call has its reload noted but not armed
      const dueAt = dueReloads.get(slot);
      if (dueAt !== undefined && !reloads.has(slot)) reloadAt(request, dueAt);
      await loadAhead(request);
    },
    isReady(request: VideoRequest<Name>) {
      currentAccount();
      return fresh(slotOf(request)) !== undefined;
    },
    isBusy: (request: VideoRequest<Name>) => busy.has(slotOf(request)),
    claimOf(request: VideoRequest<Name>): VideoClaim | undefined {
      const account = currentAccount();
      return account === null ? undefined : claimOf(claimKeyOf(account, request));
    },
    /**
     * The button for changing the consent; use this, not the device's method: afterwards the
     * consent is read again and videos are loaded again. The claims still count.
     */
    async openPrivacyOptions() {
      try {
        return await device.openPrivacyOptions();
      } finally {
        preparing = null;
        dropLoaded();
        if (!isDisposed && currentAccount() !== null) {
          // not awaited: the button answers as soon as the form is closed
          for (const request of keptReady.values()) void loadAhead(request);
        }
      }
    },
    /** When the flow is no longer needed: drops the loaded videos and stops all timers. */
    dispose() {
      isDisposed = true;
      dropLoaded();
    },
  };
}
