const GOOGLE_ACCESS_STATES: ReadonlySet<string> = new Set([
  "SUBSCRIPTION_STATE_ACTIVE",
  "SUBSCRIPTION_STATE_IN_GRACE_PERIOD",
  "SUBSCRIPTION_STATE_CANCELED",
]);

const GOOGLE_TERMINAL_STATES: ReadonlySet<string> = new Set([
  "SUBSCRIPTION_STATE_EXPIRED",
  "SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED",
]);

// A stored revocation is permanent, so only states Google never leaves again set it. A future
// expiry time does not outrank the state.
export function googleSubscriptionRevokedAtMs(
  subscriptionState: string | null | undefined,
  expiresAtMs: number,
  nowMs: number,
): number | null {
  if (subscriptionState === undefined || subscriptionState === null) return null;
  if (!GOOGLE_TERMINAL_STATES.has(subscriptionState) || expiresAtMs <= nowMs) return null;
  return nowMs;
}

// On hold, paused or pending can still resume: end access now, but keep rechecking; the real
// expiry comes back once Google reports access again.
export function googleSubscriptionAccessExpiresAtMs(
  subscriptionState: string | null | undefined,
  expiresAtMs: number,
  nowMs: number,
): number {
  if (subscriptionState === undefined || subscriptionState === null) return expiresAtMs;
  if (GOOGLE_ACCESS_STATES.has(subscriptionState)) return expiresAtMs;
  if (GOOGLE_TERMINAL_STATES.has(subscriptionState)) return expiresAtMs;
  return nowMs;
}

// In billing grace Apple still grants access although the transaction's expiry has passed.
export function appleGraceAwareExpiresAtMs(
  expiresAtMs: number,
  gracePeriodExpiresAtMs: number | undefined,
): number {
  return Math.max(expiresAtMs, gracePeriodExpiresAtMs ?? expiresAtMs);
}

// A pending, paused or held subscription already has its access expiry clamped to now.
export function isSubscriptionActive(
  revokedAtMs: number | null,
  expiresAtMs: number,
  nowMs: number,
): boolean {
  return revokedAtMs === null && expiresAtMs > nowMs;
}
