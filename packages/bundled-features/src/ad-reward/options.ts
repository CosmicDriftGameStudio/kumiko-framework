import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import {
  CLAIM_HISTORY_LIMIT,
  DEFAULT_CLAIM_TTL_SECONDS,
  DEFAULT_SSV_CALLBACK_PATH,
  GOOGLE_VERIFIER_KEYS_URL,
  PLACEMENT_NAME_MAX_LENGTH,
  PLACEMENT_NAME_PATTERN,
} from "./constants.ts";

export const LimitPeriods = { day: "day", week: "week" } as const;
export type LimitPeriod = (typeof LimitPeriods)[keyof typeof LimitPeriods];

export type AdRewardPlacement = {
  /** At most `max` claims per UTC day or per UTC week (Monday start), per user. */
  readonly limit: { readonly max: number; readonly per: LimitPeriod };
  /** Minimum seconds between two claims of one user on this placement; 0 disables it. */
  readonly cooldownSeconds: number;
};

/** Resolves true when the user needs no video for this placement (e.g. a paying user). */
export type SkipsVideoHook = (
  ctx: HandlerContext,
  userId: string,
  placement: string,
) => Promise<boolean>;

/** Returns the parsed JSON of the verifier-keys document; rejects when it cannot be fetched. */
export type VerifierKeysFetcher = () => Promise<unknown>;

export type AdRewardOptions = {
  /** The app's rewarded-ad placements by name. */
  readonly placements: Readonly<Record<string, AdRewardPlacement>>;
  /** Ad unit ids (`ca-app-pub-…/123` or just `123`) that may credit users; callbacks for other units are refused. */
  readonly adUnitIds: readonly string[];
  /** Overrides Google's verifier-keys endpoint. */
  readonly verifierKeysUrl?: string;
  /** Replaces the key download entirely; test seam. */
  readonly fetchVerifierKeys?: VerifierKeysFetcher;
  /** Claims for which this resolves true are confirmed at once without a video; limit and cooldown still apply. */
  readonly skipsVideo?: SkipsVideoHook;
  /** An open claim older than this no longer holds its limit slot and cannot be confirmed. Default 900. */
  readonly claimTtlSeconds?: number;
  /** Path of the SSV callback route. Default `/ssv/admob`. */
  readonly callbackPath?: string;
};

export type ResolvedAdRewardOptions = {
  readonly placements: Readonly<Record<string, AdRewardPlacement>>;
  readonly adUnitSuffixes: ReadonlySet<string>;
  readonly verifierKeysUrl: string;
  readonly fetchVerifierKeys: VerifierKeysFetcher | undefined;
  readonly skipsVideo: SkipsVideoHook | undefined;
  readonly claimTtlMs: number;
  readonly callbackPath: string;
};

export function adUnitSuffix(adUnit: string): string {
  return adUnit.split("/").pop() ?? "";
}

function assertPlacement(name: string, placement: AdRewardPlacement): void {
  if (name.length > PLACEMENT_NAME_MAX_LENGTH || !PLACEMENT_NAME_PATTERN.test(name)) {
    throw new Error(
      `ad-reward: placement name "${name}" must be lowercase kebab/snake case, at most ${PLACEMENT_NAME_MAX_LENGTH} characters`,
    );
  }
  const { max, per } = placement.limit;
  if (!Number.isInteger(max) || max < 1 || max > CLAIM_HISTORY_LIMIT) {
    throw new Error(
      `ad-reward: placement "${name}" limit.max must be an integer from 1 to ${CLAIM_HISTORY_LIMIT}`,
    );
  }
  if (per !== LimitPeriods.day && per !== LimitPeriods.week) {
    throw new Error(`ad-reward: placement "${name}" limit.per must be "day" or "week"`);
  }
  if (!Number.isInteger(placement.cooldownSeconds) || placement.cooldownSeconds < 0) {
    throw new Error(`ad-reward: placement "${name}" cooldownSeconds must be an integer >= 0`);
  }
}

export function resolveAdRewardOptions(options: AdRewardOptions): ResolvedAdRewardOptions {
  const placements = Object.entries(options.placements);
  if (placements.length === 0) throw new Error("ad-reward: declare at least one placement");
  for (const [name, placement] of placements) assertPlacement(name, placement);
  const suffixes = options.adUnitIds.map(adUnitSuffix).filter((suffix) => suffix !== "");
  if (suffixes.length === 0) {
    throw new Error("ad-reward: adUnitIds must name at least one of your own ad units");
  }
  const claimTtlSeconds = options.claimTtlSeconds ?? DEFAULT_CLAIM_TTL_SECONDS;
  if (!Number.isInteger(claimTtlSeconds) || claimTtlSeconds < 1) {
    throw new Error("ad-reward: claimTtlSeconds must be a positive integer");
  }
  return {
    placements: options.placements,
    adUnitSuffixes: new Set(suffixes),
    verifierKeysUrl: options.verifierKeysUrl ?? GOOGLE_VERIFIER_KEYS_URL,
    fetchVerifierKeys: options.fetchVerifierKeys,
    skipsVideo: options.skipsVideo,
    claimTtlMs: claimTtlSeconds * 1000,
    callbackPath: options.callbackPath ?? DEFAULT_SSV_CALLBACK_PATH,
  };
}
