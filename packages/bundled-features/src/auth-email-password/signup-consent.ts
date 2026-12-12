// Opt-in marketing consent collected on the self-signup form. The choice rides on the signup token in
// Redis until the address is confirmed; only then does signup-confirm record the proof and grant the
// notification opt-ins, because an unconfirmed address cannot consent for itself.

import type { Redis } from "ioredis";
import * as z from "zod";
import { hashSingleUseToken } from "../shared/index.ts";

export const SIGNUP_CONSENT_DEFAULT_LABEL_KEY = "auth.signup.marketingConsent";

export const SIGNUP_CONSENT_SOURCES = ["web", "app"] as const;
export type SignupConsentSource = (typeof SIGNUP_CONSENT_SOURCES)[number];

export const SIGNUP_CONSENT_EVENT_SHORT = "signup-marketing-consent-given" as const;

// Own stream per consent: the user's entity stream belongs to the user row, an extra event there
// would break its next version-checked write.
export const SIGNUP_CONSENT_AGGREGATE_TYPE = "signup-marketing-consent" as const;

export const signupConsentEventSchema = z.object({
  userId: z.string().min(1),
  tenantId: z.string().min(1),
  source: z.enum(SIGNUP_CONSENT_SOURCES),
  labelKey: z.string().min(1),
  locale: z.string().min(1),
  notificationTypes: z.array(z.string().min(1)),
});

export type SignupConsentEventPayload = z.infer<typeof signupConsentEventSchema>;

export type SignupConsentOptions = {
  /** Notification types the consent opts the new user in to. */
  readonly notificationTypes: readonly string[];
  /** Translation key of the checkbox text; stored with the proof. Default: `auth.signup.marketingConsent`. */
  readonly labelKey?: string;
};

export function signupConsentLabelKey(options: SignupConsentOptions): string {
  return options.labelKey ?? SIGNUP_CONSENT_DEFAULT_LABEL_KEY;
}

const SIGNUP_CONSENT_KEY_PREFIX = "signup:consent:";

// Everything the proof needs is frozen at request time: what the visitor saw and agreed to must not
// change if the app's consent option does between the request and the confirm.
const pendingConsentSchema = z.object({
  source: z.enum(SIGNUP_CONSENT_SOURCES),
  labelKey: z.string().min(1),
  notificationTypes: z.array(z.string().min(1)),
  locale: z.string().min(1).optional(),
});

export type PendingSignupConsent = z.infer<typeof pendingConsentSchema>;

function consentKey(token: string): string {
  return `${SIGNUP_CONSENT_KEY_PREFIX}${hashSingleUseToken(token)}`;
}

/** TTL-matched to the signup token so the choice never outlives (or is cut before) it. */
export async function storePendingSignupConsent(
  redis: Redis,
  args: { token: string; consent: PendingSignupConsent; ttlSeconds: number },
): Promise<void> {
  await redis.set(consentKey(args.token), JSON.stringify(args.consent), "EX", args.ttlSeconds);
}

export async function getPendingSignupConsent(
  redis: Redis,
  token: string,
): Promise<PendingSignupConsent | null> {
  const raw = await redis.get(consentKey(token));
  if (raw === null) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = pendingConsentSchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

export async function deletePendingSignupConsent(redis: Redis, token: string): Promise<void> {
  await redis.del(consentKey(token));
}
