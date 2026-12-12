// Mints a signup activation link: invalidates any live token for the email,
// stores a fresh one and mails the activation link. Shared by the
// signup-request handler and by apps that issue the same link from their own
// flow (e.g. a waitlist invite), so TTL, store keys and notification type
// cannot drift between the two.

import { generateToken } from "@cosmicdrift/kumiko-framework/api";
import type { NotifyFn } from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { Redis } from "ioredis";
import { normalizeEmail } from "../shared/index.ts";
import { dispatchMagicLinkMail } from "./magic-link-mail.ts";
import { AuthMailNotificationTypes } from "./mail-notifications.ts";
import { invalidateExistingSignupToken, storeSignupToken } from "./signup-token-store.ts";
import { AUTH_SIGNUP_DEFAULT_TTL_MINUTES } from "./web/constants.ts";

export const SIGNUP_ACTIVATION_NOTIFICATION_TYPE = AuthMailNotificationTypes.signupActivation;

export type IssueSignupActivationArgs = {
  readonly redis: Redis;
  readonly notify: NotifyFn | undefined;
  readonly email: string;
  readonly appUrl: string | ((locale: string) => string);
  readonly appName?: string;
  readonly locale?: string;
  readonly timeZone?: string;
  readonly tokenTtlMinutes?: number;
  readonly returnTo?: string;
  /** Adds the note that the confirmation click also confirms the marketing consent given on the form. */
  readonly marketingConsent?: boolean;
  /** Runs after the token is stored and before the mail goes out. */
  readonly onTokenStored?: (stored: {
    readonly token: string;
    readonly ttlSeconds: number;
  }) => Promise<void>;
};

export type IssuedSignupActivation = {
  readonly email: string;
  readonly token: string;
  readonly expiresAt: string;
};

export async function issueSignupActivation(
  args: IssueSignupActivationArgs,
): Promise<IssuedSignupActivation> {
  const ttlSeconds = (args.tokenTtlMinutes ?? AUTH_SIGNUP_DEFAULT_TTL_MINUTES) * 60;

  // At most one live signup token per email.
  await invalidateExistingSignupToken(args.redis, args.email);
  // 256 bits from node:crypto — never Math.random: xorshift128+ state is
  // reconstructible from a few observed outputs, which would let an attacker
  // predict other users' tokens.
  const token = generateToken();

  const issuedAt = Temporal.Now.instant();
  const expiresAt = issuedAt.add({ seconds: ttlSeconds }).toString();

  await storeSignupToken(args.redis, { email: args.email, token, ttlSeconds });
  await args.onTokenStored?.({ token, ttlSeconds });

  const email = normalizeEmail(args.email);
  await dispatchMagicLinkMail(
    args.notify,
    {
      handlerName: "signup-request",
      notificationType: SIGNUP_ACTIVATION_NOTIFICATION_TYPE,
    },
    {
      email,
      appUrl: args.appUrl,
      token,
      expiresAt,
      issuedAt: issuedAt.toString(),
      ...(args.timeZone !== undefined && { timeZone: args.timeZone }),
      ...(args.appName !== undefined && { appName: args.appName }),
      ...(args.locale !== undefined && { locale: args.locale }),
      ...(args.returnTo !== undefined && { returnTo: args.returnTo }),
      ...(args.marketingConsent === true && { marketingConsent: true }),
    },
  );

  return { email, token, expiresAt };
}
