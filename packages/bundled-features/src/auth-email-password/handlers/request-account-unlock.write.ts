import { AuthMailNotificationTypes } from "../mail-notifications.ts";
import { signUnlockToken } from "../unlock-token.ts";
import { AUTH_UNLOCK_DEFAULT_TTL_MINUTES, AuthErrors } from "../web/constants.ts";
import {
  createTokenRequestHandler,
  type TokenRequestData,
  type TokenRequestOptions,
} from "./token-request-handler.ts";

export type RequestAccountUnlockOptions = TokenRequestOptions;

// Public shape re-exported for callers that build custom routes on top of
// the dispatcher (bypassing the framework's auth-routes).
export type RequestUnlockData = TokenRequestData<"unlock-requested">;

// guard:dup-ok thin config wrapper over createTokenRequestHandler; only the per-flow config literals match request-password-reset
export function createRequestAccountUnlockHandler(
  opts: RequestAccountUnlockOptions,
  lockoutDurationMinutes: number,
) {
  return createTokenRequestHandler(
    {
      handlerName: "request-account-unlock",
      successKind: "unlock-requested",
      description:
        "Mails an address a signed, time-limited link that lets a user clear a failed-login lockout without an operator; it applies whether or not the account is locked right now, and answers identically for unknown addresses.",
      defaultTtlMinutes: AUTH_UNLOCK_DEFAULT_TTL_MINUTES,
      sign: signUnlockToken,
      notConfiguredError: AuthErrors.unlockNotConfigured,
      notConfiguredI18nKey: "auth.errors.unlockNotConfigured",
      // No extra skip condition — any existing, non-deleted user can
      // request an unlock link regardless of whether they're actually
      // locked right now. Confirming just clears the (possibly already
      // empty) lockout state — harmless no-op if they weren't locked.
      extraSilentSkip: () => false,
      notificationType: AuthMailNotificationTypes.accountUnlock,
      forwardsReturnTo: false,
      lockoutDurationMinutes,
    },
    opts,
  );
}
