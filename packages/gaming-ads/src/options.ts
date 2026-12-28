import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import type { WriteFailure } from "@cosmicdrift/kumiko-framework/errors";
import type { GrantedEventPayload } from "./claim-grant.ts";
import {
  DEFAULT_CALLBACK_RATE_LIMIT_PER_MINUTE,
  DEFAULT_CLAIM_RENEW_SECONDS,
  DEFAULT_CLAIM_TTL_SECONDS,
  DEFAULT_SSV_CALLBACK_PATH,
} from "./constants.ts";
import {
  type AdPlacement,
  type AdPlacements,
  assertAdPlacements,
  LimitPeriods,
} from "./contract.ts";

/** Resolves true when the subject is a target the app knows; the app decides case and existence. */
export type AcceptsSubjectHook = (
  ctx: HandlerContext,
  userId: string,
  subject: string,
) => Promise<boolean>;

/** Resolves true when the user needs no video for this placement (e.g. a paying user). */
export type SkipsVideoHook = (
  ctx: HandlerContext,
  userId: string,
  placement: string,
  subject?: string,
) => Promise<boolean>;

/**
 * Runs inside the transaction that grants the claim; a returned failure or a thrown error rolls
 * both back. `ctx.user` is the system user after a video and the player after a skipped one,
 * so credit `claim.userId`.
 */
export type GrantedHook = (
  ctx: HandlerContext,
  claim: GrantedEventPayload,
) => Promise<WriteFailure | undefined>;

/** Resolves false while no new claims may be started (an off switch). */
export type IsOpenHook = (ctx: HandlerContext) => Promise<boolean>;

/** Returns the parsed JSON of the verifier-keys document; rejects when it cannot be fetched. */
export type VerifierKeysFetcher = () => Promise<unknown>;

export type AdRewardOptions<Name extends string> = {
  /** The value from `defineAdPlacements`, the same one the app passes to `createRewardedVideos`. */
  readonly placements: AdPlacements<Name>;
  /** Books the reward of each placement together with the claim, after a video and a skipped one. */
  readonly rewards: Readonly<Record<NoInfer<Name>, GrantedHook>>;
  /**
   * Claims for subjects it refuses are rejected before any claim exists, whatever `limit.per` is.
   * Required for `"subject"`; a placement without it refuses every subject.
   */
  readonly acceptsSubject?: Readonly<Partial<Record<NoInfer<Name>, AcceptsSubjectHook>>>;
  /**
   * Replaces the built-in key download, e.g. to go through your own proxy or cache; the result is
   * still validated and cached. Whoever supplies it decides which signatures are accepted, and the
   * 5 second timeout of the built-in download does not apply to it.
   */
  readonly fetchVerifierKeys?: VerifierKeysFetcher;
  /**
   * While it resolves false, `start-claim` is refused with `closed`, skipped videos included.
   * Claims started before are still confirmed, so no watched reward is lost.
   */
  readonly isOpen?: IsOpenHook;
  /** Claims for which this resolves true are confirmed at once without a video; limit and cooldown still apply. */
  readonly skipsVideo?: SkipsVideoHook;
  /** An open claim older than this no longer holds its limit slot and cannot be confirmed. Default 900. */
  readonly claimTtlSeconds?: number;
  /**
   * `start-claim` does not hand out an open claim with this many seconds left or fewer: it releases it
   * and starts a new one. Default and minimum 120, below `claimTtlSeconds`. Raise it when an app in the
   * field asks again by its own clock and would get too little time for its video.
   */
  readonly claimRenewSeconds?: number;
  /** Path of the SSV callback route. Default `/api/ssv/admob`. */
  readonly callbackPath?: string;
  /** Callbacks per minute and IP before the route answers 429; Google calls from few IPs, so keep it high. Default 5000. */
  readonly callbackRateLimitPerMinute?: number;
};

export type ResolvedPlacement = AdPlacement & {
  readonly reward: GrantedHook;
  readonly acceptsSubject: AcceptsSubjectHook | undefined;
  readonly adUnitSuffixes: ReadonlySet<string>;
};

export type ResolvedAdRewardOptions = {
  readonly placements: ReadonlyMap<string, ResolvedPlacement>;
  readonly fetchVerifierKeys: VerifierKeysFetcher | undefined;
  readonly isOpen: IsOpenHook | undefined;
  readonly skipsVideo: SkipsVideoHook | undefined;
  readonly claimTtlMs: number;
  readonly claimRenewMs: number;
  readonly callbackPath: string;
  readonly callbackRateLimitPerMinute: number;
};

/** Callbacks name a unit by the part after the slash. */
export function adUnitSuffix(adUnit: string): string {
  return adUnit.split("/").pop() ?? "";
}

function resolvePlacements<Name extends string>(
  options: AdRewardOptions<Name>,
): ReadonlyMap<string, ResolvedPlacement> {
  assertAdPlacements(options.placements);
  // The type refuses these too, but not for JavaScript callers or behind an assertion.
  for (const name of Object.keys(options.rewards)) {
    if (!Object.hasOwn(options.placements, name)) {
      throw new Error(
        `ad-reward: rewards has an entry "${name}" that is not a placement; declared: ${Object.keys(options.placements).join(", ")}`,
      );
    }
  }
  const resolved = new Map<string, ResolvedPlacement>();
  for (const name in options.placements) {
    const placement = options.placements[name];
    const reward = options.rewards[name];
    const acceptsSubject = options.acceptsSubject?.[name];
    if (typeof reward !== "function") {
      throw new Error(`ad-reward: placement "${name}" has no entry in rewards`);
    }
    if (placement.limit.per === LimitPeriods.subject && acceptsSubject === undefined) {
      throw new Error(
        `ad-reward: placement "${name}" limits per subject and needs an acceptsSubject hook`,
      );
    }
    const units = Object.values(placement.adUnitIds).filter((unit) => unit !== null);
    resolved.set(name, {
      ...placement,
      reward,
      acceptsSubject,
      adUnitSuffixes: new Set(units.map(adUnitSuffix)),
    });
  }
  return resolved;
}

export function resolveAdRewardOptions<Name extends string>(
  options: AdRewardOptions<Name>,
): ResolvedAdRewardOptions {
  const placements = resolvePlacements(options);
  const claimTtlSeconds = options.claimTtlSeconds ?? DEFAULT_CLAIM_TTL_SECONDS;
  if (!Number.isInteger(claimTtlSeconds) || claimTtlSeconds < 1) {
    throw new Error("ad-reward: claimTtlSeconds must be a positive integer");
  }
  const claimRenewSeconds = options.claimRenewSeconds ?? DEFAULT_CLAIM_RENEW_SECONDS;
  if (
    !Number.isInteger(claimRenewSeconds) ||
    claimRenewSeconds < DEFAULT_CLAIM_RENEW_SECONDS ||
    claimRenewSeconds >= claimTtlSeconds
  ) {
    throw new Error(
      `ad-reward: claimRenewSeconds (${claimRenewSeconds}) must be an integer of at least ${DEFAULT_CLAIM_RENEW_SECONDS} and below claimTtlSeconds (${claimTtlSeconds})`,
    );
  }
  const callbackRateLimitPerMinute =
    options.callbackRateLimitPerMinute ?? DEFAULT_CALLBACK_RATE_LIMIT_PER_MINUTE;
  if (!Number.isInteger(callbackRateLimitPerMinute) || callbackRateLimitPerMinute < 1) {
    throw new Error("ad-reward: callbackRateLimitPerMinute must be a positive integer");
  }
  return {
    placements,
    fetchVerifierKeys: options.fetchVerifierKeys,
    isOpen: options.isOpen,
    skipsVideo: options.skipsVideo,
    claimTtlMs: claimTtlSeconds * 1000,
    claimRenewMs: claimRenewSeconds * 1000,
    callbackPath: options.callbackPath ?? DEFAULT_SSV_CALLBACK_PATH,
    callbackRateLimitPerMinute,
  };
}
