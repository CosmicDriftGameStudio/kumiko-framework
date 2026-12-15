// Auth Login Methods Sample
//
// A developer picks the login methods in code when wiring the auth features:
//
//   createAuthEmailPasswordFeature({ loginMethods: ["code"] })  // passwordless: mailed 6-digit code
//   createAuthPasskeyFeature({ rpId, rpName, origins })         // Face ID, Touch ID, security key
//   createAuthEmailPasswordFeature({ loginLink: { appUrl } })   // app-issued one-time sign-in link
//
// Routes follow from what is mounted: POST /api/auth/request-login-code and
// /api/auth/login-with-code for the code, /api/auth/passkey/login-options and
// /login-verify for passkeys. Add `"password"` to loginMethods to keep passwords too.
//
// The second half is an app-owned flow: `createEmailLoginCodeStore` is the same
// building block the code login uses. Here it confirms a sensitive action for
// a signed-in user.

import {
  createEmailLoginCodeStore,
  type EmailLoginCodeVerifyResult,
} from "@cosmicdrift/kumiko-bundled-features/shared/email-login-code";
import { defineFeature, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";

export const SENSITIVE_ACTION_FEATURE = "sensitive-action";

export const SensitiveActionHandlers = {
  requestConfirmation: `${SENSITIVE_ACTION_FEATURE}:write:request-confirmation`,
  confirm: `${SENSITIVE_ACTION_FEATURE}:write:confirm`,
} as const;

export type SensitiveActionOptions = {
  readonly deliverCode: (userId: string, code: string) => Promise<void>;
};

const confirmationCodes = createEmailLoginCodeStore({ purpose: "sensitive-action" });

function isConfirmedFor(result: EmailLoginCodeVerifyResult, userId: string): boolean {
  return result.ok && result.subject === userId;
}

export function createSensitiveActionFeature(opts: SensitiveActionOptions) {
  return defineFeature(SENSITIVE_ACTION_FEATURE, (r) => {
    r.writeHandler(
      defineWriteHandler({
        name: "request-confirmation",
        schema: z.object({}),
        rateLimit: { per: "user+handler", limit: 5, windowSeconds: 300 },
        access: {
          openToAll: {
            reason: "every signed-in user confirms their own sensitive actions",
          },
        },
        description:
          "Issues a 6-digit confirmation code for the signed-in user and hands it to the app's delivery callback; returns the requestId.",
        agent: { expose: false },
        handler: async (event, ctx) => {
          if (!ctx.services.redis) {
            return writeFailure(
              new InternalError({ message: "request-confirmation requires ctx.services.redis" }),
            );
          }
          const issued = await confirmationCodes.issue(ctx.services.redis, event.user.id);
          await opts.deliverCode(event.user.id, issued.code);
          return { isSuccess: true, data: { requestId: issued.requestId } };
        },
      }),
    );

    r.writeHandler(
      defineWriteHandler({
        name: "confirm",
        schema: z.object({ requestId: z.string(), code: z.string() }),
        rateLimit: { per: "user+handler", limit: 10, windowSeconds: 300 },
        access: {
          openToAll: {
            reason: "every signed-in user confirms their own sensitive actions",
          },
        },
        description:
          "Checks the confirmation code against its requestId; it only counts for the user it was issued to.",
        agent: { expose: false },
        handler: async (event, ctx) => {
          if (!ctx.services.redis) {
            return writeFailure(
              new InternalError({ message: "confirm requires ctx.services.redis" }),
            );
          }
          const result = await confirmationCodes.verify(
            ctx.services.redis,
            event.payload.requestId,
            event.payload.code,
          );
          return { isSuccess: true, data: { confirmed: isConfirmedFor(result, event.user.id) } };
        },
      }),
    );
  });
}
