export const SCALEWAY_MAIL_FEEDBACK_DEFAULT_PATH = "/api/mail-feedback/scaleway";

export const SNS_MAX_BODY_BYTES = 256 * 1024;
export const SNS_MAX_CERTIFICATE_BYTES = 32 * 1024;
export const SNS_MAX_MESSAGE_AGE_MS = 24 * 60 * 60 * 1000;
export const SNS_MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
export const SNS_FETCH_TIMEOUT_MS = 5000;
export const SNS_CERTIFICATE_CACHE_SIZE = 8;

export const SNS_CERTIFICATE_HOST = "messaging.s3.fr-par.scw.cloud";
export const SNS_CERTIFICATE_PATH_PATTERN = /^\/(?:fr-par|nl-ams)\/sns\/[A-Za-z0-9._-]+\.pem$/;
export const SUBSCRIBE_URL_HOST_SUFFIXES = [".scaleway.com", ".scw.cloud"] as const;

// The provider delivers all feedback from few addresses, so a bulk send arrives as one busy caller.
export const RATE_LIMIT = { per: "ip+handler", limit: 6000, windowSeconds: 60 } as const;
