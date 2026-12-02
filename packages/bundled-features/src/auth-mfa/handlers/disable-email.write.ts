import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import { revokeAllUserCredentials } from "../../auth-foundation/index.ts";
import { UserQueries } from "../../user/index.ts";
import { MFA_CREDENTIAL_REVOKE_REASON } from "../credential-revoke-reason.ts";
import { findUserMfaEmailRow } from "../db/queries.ts";
import { sendMfaEmailCode } from "../email-code-mail.ts";
import { maskEmailAddress, mfaEmailDisableCodes } from "../email-factor.ts";
import { emailCodeExpired, invalidEmailCode, mfaNotEnabled, noEmailAddress } from "../errors.ts";
import { userMfaEmailEntity, userMfaEmailTable } from "../schema/user-mfa-email.ts";

const executor = createEventStoreExecutor(userMfaEmailTable, userMfaEmailEntity, {
  entityName: "user-mfa-email",
});

// Password alone must not turn the factor off, so disabling needs a fresh
// mailed code, the same proof the factor itself asks for.
export function createDisableEmailStartHandler() {
  return defineWriteHandler({
    name: "disable-email-start",
    schema: z.object({}),
    rateLimit: { per: "user+handler", limit: 5, windowSeconds: 300 },
    access: {
      openToAll: {
        reason:
          "each signed-in user may start turning off their own e-mail factor; the code goes to the caller's own account address",
      },
    },
    description:
      "Starts turning off the caller's e-mail code two-factor factor by mailing a fresh code to the account address and returning the requestId plus the masked address.",
    agent: { expose: false },
    handler: async (event, ctx) => {
      if (!ctx.services.redis) {
        return writeFailure(
          new InternalError({ message: "disable-email-start requires ctx.services.redis" }),
        );
      }
      if (!(await findUserMfaEmailRow(ctx.db, event.user))) return mfaNotEnabled();

      const me: unknown = await ctx.dispatch.queryAs(event.user, UserQueries.me, {});
      const email = isPlainObject(me) ? me["email"] : undefined;
      if (typeof email !== "string" || !email.includes("@")) return noEmailAddress();

      const issued = await mfaEmailDisableCodes.issue(ctx.services.redis, event.user.id);
      await sendMfaEmailCode(ctx, { email, code: issued.code, userLocale: event.user.locale });
      return {
        isSuccess: true,
        data: { requestId: issued.requestId, maskedEmail: maskEmailAddress(email) },
      };
    },
  });
}

export function createDisableEmailConfirmHandler() {
  return defineWriteHandler({
    name: "disable-email-confirm",
    schema: z.object({ requestId: z.string().min(1).max(64), code: z.string().min(6).max(12) }),
    rateLimit: { per: "user+handler", limit: 10, windowSeconds: 300 },
    escapeHatch: { grants: ["unsafeRaw"], reason: MFA_CREDENTIAL_REVOKE_REASON },
    access: {
      openToAll: {
        reason:
          "each signed-in user may turn off only their own e-mail factor after entering a code mailed to them; the handler removes the caller's own user-mfa-email row",
      },
    },
    description:
      "Turns off the caller's e-mail code two-factor factor for good after they enter the code mailed by disable-email-start, and signs their other sessions and access tokens out.",
    agent: { risk: "high" },
    handler: async (event, ctx) => {
      if (!ctx.services.redis) {
        return writeFailure(
          new InternalError({ message: "disable-email-confirm requires ctx.services.redis" }),
        );
      }
      const row = await findUserMfaEmailRow(ctx.db, event.user);
      if (!row) return mfaNotEnabled();

      const verified = await mfaEmailDisableCodes.verify(
        ctx.services.redis,
        event.payload.requestId,
        event.payload.code,
      );
      if (!verified.ok) {
        return verified.reason === "expired" ? emailCodeExpired() : invalidEmailCode();
      }
      if (verified.subject !== event.user.id) return invalidEmailCode();

      const result = await executor.delete({ id: row.id }, event.user, ctx.db);
      if (!result.isSuccess) return result;

      await revokeAllUserCredentials(ctx.registry, ctx.db.unsafeRawAllTenants(), event.user.id, {
        keepSessionId: event.user.sid,
      });

      return { isSuccess: true, data: { disabled: true } };
    },
  });
}
