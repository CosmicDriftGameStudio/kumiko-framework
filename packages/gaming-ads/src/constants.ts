export const AD_REWARD_FEATURE = "ad-reward";

export const AdRewardHandlers = {
  startClaim: "ad-reward:write:start-claim",
  confirmClaim: "ad-reward:write:confirm-claim",
  releaseClaim: "ad-reward:write:release-claim",
} as const;

export const AdRewardQueries = {
  claim: "ad-reward:query:claim",
  allowance: "ad-reward:query:allowance",
} as const;

export const GRANTED_EVENT_SHORT = "granted" as const;
export const GRANTED_EVENT_QN = "ad-reward:event:granted" as const;
export const CLAIM_AGGREGATE_TYPE = "ad-reward-claim" as const;
export const CLAIM_ENTITY_NAME = "ad-reward-claim" as const;

// Under /api: a production ingress often forwards only that prefix to the server.
export const DEFAULT_SSV_CALLBACK_PATH = "/api/ssv/admob";
export const GOOGLE_VERIFIER_KEYS_URL = "https://www.gstatic.com/admob/reward/verifier-keys.json";
export const DEFAULT_CLAIM_TTL_SECONDS = 15 * 60;
// Also the minimum: the client drops a claim with this little left, so handing it out would loop.
export const DEFAULT_CLAIM_RENEW_SECONDS = 2 * 60;
// Genuine callbacks arrive from a few Google IPs, so the cap only has to stop floods, not real traffic.
export const DEFAULT_CALLBACK_RATE_LIMIT_PER_MINUTE = 5000;

export const ClaimStatuses = {
  open: "open",
  confirmed: "confirmed",
  rejected: "rejected",
} as const;
export type ClaimStatus = (typeof ClaimStatuses)[keyof typeof ClaimStatuses];
export const CLAIM_STATUS_VALUES = [
  ClaimStatuses.open,
  ClaimStatuses.confirmed,
  ClaimStatuses.rejected,
] as const;

export const ClaimSources = {
  ssv: "ssv",
  skippedVideo: "skipped-video",
} as const;
export type ClaimSource = (typeof ClaimSources)[keyof typeof ClaimSources];
export const CLAIM_SOURCE_VALUES = [ClaimSources.ssv, ClaimSources.skippedVideo] as const;

export const RejectionReasons = {
  expired: "expired",
  released: "released",
} as const;

export const AdRewardFailureReasons = {
  unknownPlacement: "unknown_placement",
  limitReached: "limit_reached",
  cooldown: "cooldown",
  subjectRequired: "subject_required",
  unknownSubject: "unknown_subject",
  closed: "closed",
  rewardWriteRejected: "reward_write_rejected",
} as const;
export type AdRewardFailureReason =
  (typeof AdRewardFailureReasons)[keyof typeof AdRewardFailureReasons];

/** Rows start-claim reads per status; a placement's limit.max must fit in it. */
export const CLAIM_HISTORY_LIMIT = 200;

export const PLACEMENT_NAME_MAX_LENGTH = 64;
export const PLACEMENT_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;

export const SUBJECT_MAX_LENGTH = 100;
export const SUBJECT_PATTERN = /^[A-Za-z0-9:_-]+$/;

export const CLAIM_LOCK_NAMESPACE = 0x61_64_72_77; // 'adrw'
export const TRANSACTION_UNIQUE_CONSTRAINT = "ad_reward_claim_transaction_unique";
