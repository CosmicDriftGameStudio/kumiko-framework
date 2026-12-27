import { describe, expect, test } from "bun:test";
import {
  appleGraceAwareExpiresAtMs,
  googleSubscriptionAccessExpiresAtMs,
  googleSubscriptionRevokedAtMs,
} from "../subscription.ts";

const NOW_MS = 1_000_000;
const FUTURE_MS = NOW_MS + 60_000;
const PAST_MS = NOW_MS - 60_000;

describe("googleSubscriptionRevokedAtMs", () => {
  test.each([
    "SUBSCRIPTION_STATE_ACTIVE",
    "SUBSCRIPTION_STATE_IN_GRACE_PERIOD",
    "SUBSCRIPTION_STATE_CANCELED",
  ])("%s keeps access until the expiry", (state) => {
    expect(googleSubscriptionRevokedAtMs(state, FUTURE_MS, NOW_MS)).toBeNull();
  });

  test.each(["SUBSCRIPTION_STATE_EXPIRED", "SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED"])(
    "%s before the expiry revokes the access now",
    (state) => {
      expect(googleSubscriptionRevokedAtMs(state, FUTURE_MS, NOW_MS)).toBe(NOW_MS);
    },
  );

  test.each([
    "SUBSCRIPTION_STATE_PENDING",
    "SUBSCRIPTION_STATE_ON_HOLD",
    "SUBSCRIPTION_STATE_PAUSED",
  ])("%s sets no permanent flag but ends access now", (state) => {
    expect(googleSubscriptionRevokedAtMs(state, FUTURE_MS, NOW_MS)).toBeNull();
    expect(googleSubscriptionAccessExpiresAtMs(state, FUTURE_MS, NOW_MS)).toBe(NOW_MS);
  });

  test("an expired subscription needs no revocation, the expiry already ends it", () => {
    expect(googleSubscriptionRevokedAtMs("SUBSCRIPTION_STATE_EXPIRED", PAST_MS, NOW_MS)).toBeNull();
  });

  test("a missing state falls back to the expiry", () => {
    expect(googleSubscriptionRevokedAtMs(undefined, FUTURE_MS, NOW_MS)).toBeNull();
    expect(googleSubscriptionAccessExpiresAtMs(null, FUTURE_MS, NOW_MS)).toBe(FUTURE_MS);
  });
});

describe("appleGraceAwareExpiresAtMs", () => {
  test("billing grace keeps access past the transaction's own expiry", () => {
    expect(appleGraceAwareExpiresAtMs(PAST_MS, FUTURE_MS)).toBe(FUTURE_MS);
  });

  test("a grace date never shortens access", () => {
    expect(appleGraceAwareExpiresAtMs(FUTURE_MS, PAST_MS)).toBe(FUTURE_MS);
    expect(appleGraceAwareExpiresAtMs(PAST_MS, undefined)).toBe(PAST_MS);
  });
});
