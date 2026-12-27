// What the server and the app both read. Plain data and names, so that an app can import it
// without pulling in anything that runs on a server.

import {
  CLAIM_HISTORY_LIMIT,
  type ClaimSource,
  type ClaimStatus,
  PLACEMENT_NAME_MAX_LENGTH,
  PLACEMENT_NAME_PATTERN,
} from "./constants.ts";

export {
  AD_REWARD_FEATURE,
  type AdRewardFailureReason,
  AdRewardFailureReasons,
  AdRewardHandlers,
  AdRewardQueries,
  type ClaimSource,
  ClaimSources,
  type ClaimStatus,
  ClaimStatuses,
  DEFAULT_SSV_CALLBACK_PATH,
  RejectionReasons,
} from "./constants.ts";

export const LimitPeriods = { day: "day", week: "week", subject: "subject" } as const;
export type LimitPeriod = (typeof LimitPeriods)[keyof typeof LimitPeriods];

export type AdPlatform = "ios" | "android";

export type AdPlacement = {
  /**
   * At most `max` claims per UTC day or per UTC week (Monday start), per user; with `"subject"`
   * at most `max` per user and subject (a target such as a season id), without a time window.
   */
  readonly limit: { readonly max: number; readonly per: LimitPeriod };
  /** Minimum seconds between two claims of one user on this placement; 0 disables it. */
  readonly cooldownSeconds: number;
  /** `ca-app-pub-…/123` per platform; null while AdMob has no unit yet, so there is no video. */
  readonly adUnitIds: Readonly<Record<AdPlatform, string | null>>;
};

export type AdPlacements<Name extends string> = Readonly<Record<Name, AdPlacement>>;

const AD_UNIT_ID_PATTERN = /^ca-app-pub-\d+\/\d+$/;

function assertPlacement(name: string, placement: AdPlacement): void {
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
  if (per !== LimitPeriods.day && per !== LimitPeriods.week && per !== LimitPeriods.subject) {
    throw new Error(`ad-reward: placement "${name}" limit.per must be "day", "week" or "subject"`);
  }
  if (!Number.isInteger(placement.cooldownSeconds) || placement.cooldownSeconds < 0) {
    throw new Error(`ad-reward: placement "${name}" cooldownSeconds must be an integer >= 0`);
  }
  for (const platform of ["ios", "android"] as const) {
    const unit = placement.adUnitIds[platform];
    if (unit !== null && !AD_UNIT_ID_PATTERN.test(unit)) {
      throw new Error(
        `ad-reward: placement "${name}" adUnitIds.${platform} must be "ca-app-pub-<publisher>/<unit>" or null`,
      );
    }
  }
}

export function assertAdPlacements(placements: AdPlacements<string>): void {
  const entries = Object.entries(placements);
  if (entries.length === 0) throw new Error("ad-reward: declare at least one placement");
  for (const [name, placement] of entries) assertPlacement(name, placement);
}

/** The one place a game describes its ad placements; server and app take the same value. */
export function defineAdPlacements<Name extends string>(
  placements: Record<Name, AdPlacement>,
): AdPlacements<Name> {
  assertAdPlacements(placements);
  return placements;
}

/** Answer of `ad-reward:write:start-claim`. */
export type StartedClaim = {
  readonly claimId: string;
  readonly status: ClaimStatus;
  readonly customData: string;
  /** How long an open claim can still be confirmed. */
  readonly expiresInMs: number;
};

export type ClaimView = {
  readonly claimId: string;
  readonly placement: string;
  readonly subject: string | null;
  readonly status: ClaimStatus;
  readonly source: ClaimSource | null;
  readonly rejectionReason: string | null;
};

/** Answer of `ad-reward:query:claim`. */
export type ClaimQueryResult = { readonly claim: ClaimView | null };

export type PlacementAllowance = {
  /** Videos the player can still get now: claims that are only open do not count. */
  readonly left: number;
  /** Claims that take a slot of the running period (per subject: of this subject). */
  readonly confirmed: number;
  /** Claims of that same span that are started, not yet confirmed and still within their time to live. */
  readonly open: number;
  /** Set while a cooldown runs or the period is used up. */
  readonly retryAfterMs?: number;
};

/** Answer of `ad-reward:query:allowance`. */
export type AllowanceQueryResult<Name extends string = string> = {
  readonly isOpen: boolean;
  /** A placement limited per subject is listed only when its subject was asked for. */
  readonly placements: Readonly<Partial<Record<Name, PlacementAllowance>>>;
};
