import type { PayloadRateLimitOption } from "@cosmicdrift/kumiko-types/handlers";

// Two buckets per address. The (address + IP) bucket throttles one caller; a bucket shared by all
// callers would let anybody who knows an address block its owner out of recovery or sign-in, so
// the all-callers bucket is only a loose hourly ceiling against mail bombing from many IPs.
export const AUTH_EMAIL_RATE_LIMIT_WINDOW_SECONDS = 15 * 60;
export const AUTH_EMAIL_RATE_LIMIT_MAX_REQUESTS = 3;
export const AUTH_EMAIL_ADDRESS_HOURLY_WINDOW_SECONDS = 60 * 60;
export const AUTH_EMAIL_ADDRESS_HOURLY_MAX_REQUESTS = 10;

export const AUTH_EMAIL_ADDRESS_IP_RATE_LIMIT: PayloadRateLimitOption = {
  per: { payloadField: "email" },
  scope: "ip",
  limit: AUTH_EMAIL_RATE_LIMIT_MAX_REQUESTS,
  windowSeconds: AUTH_EMAIL_RATE_LIMIT_WINDOW_SECONDS,
  normalize: "email",
};

export const AUTH_EMAIL_ADDRESS_HOURLY_RATE_LIMIT: PayloadRateLimitOption = {
  per: { payloadField: "email" },
  limit: AUTH_EMAIL_ADDRESS_HOURLY_MAX_REQUESTS,
  windowSeconds: AUTH_EMAIL_ADDRESS_HOURLY_WINDOW_SECONDS,
  normalize: "email",
};

export const AUTH_EMAIL_PAYLOAD_RATE_LIMITS: readonly PayloadRateLimitOption[] = [
  AUTH_EMAIL_ADDRESS_IP_RATE_LIMIT,
  AUTH_EMAIL_ADDRESS_HOURLY_RATE_LIMIT,
];
