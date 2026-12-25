import { access, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError, NotFoundError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import {
  decryptStoredUserEmail,
  normalizeEmail,
  recipientDigestOf,
  recipientTimeZone,
  resolveHandlerMailLocale,
  storePendingEmailChange,
} from "../../shared/index.ts";
import type { EmailChangeOptions } from "../feature-options.ts";
import { dispatchMagicLinkMail } from "../magic-link-mail.ts";
import { AuthMailNotificationTypes } from "../mail-notifications.ts";
import { AUTH_VERIFY_DEFAULT_TTL_MINUTES, EMAIL_CHANGE_TOKEN_PREFIX } from "../web/constants.ts";
import { findAuthUserAsCaller } from "./token-request-handler.ts";

// The address on the account stays untouched until confirm-email-change redeems the link: an address
// nobody confirmed must never receive sign-in links, codes or password resets.
export function createRequestEmailChangeHandler(opts: EmailChangeOptions) {
  const ttlMinutes = opts.tokenTtlMinutes ?? AUTH_VERIFY_DEFAULT_TTL_MINUTES;

  return defineWriteHandler({
    name: "request-email-change",
    schema: z.object({ userId: z.uuid(), newEmail: z.email().transform(normalizeEmail) }),
    // The caller (user-profile change-email) has checked who asks and whether the address is free.
    access: { roles: access.system },
    agent: { expose: false },
    description:
      "System-only: mails a one-time confirmation link to a new address of an existing account; the account keeps its current address until the link is opened, and a newer request replaces the older one.",
    handler: async (event, ctx) => {
      const { redis } = ctx.services;
      if (!redis) {
        return writeFailure(
          new InternalError({ message: "request-email-change requires ctx.services.redis" }),
        );
      }
      const { userId, newEmail } = event.payload;
      const user = await findAuthUserAsCaller(ctx, { id: userId });
      const currentEmail =
        user?.email && !user.isDeleted
          ? await decryptStoredUserEmail(user.email, "request-email-change")
          : null;
      if (!user || currentEmail === null) return writeFailure(new NotFoundError("user", userId));

      const issuedAt = ctx.tz.now();
      const expiresAt = issuedAt.add({ minutes: ttlMinutes });
      const token = await storePendingEmailChange(
        redis,
        {
          userId: user.id,
          newEmail,
          currentAddressDigest: recipientDigestOf(normalizeEmail(currentEmail)),
          expiresAtMs: expiresAt.epochMilliseconds,
        },
        ttlMinutes * 60,
      );

      await dispatchMagicLinkMail(
        ctx.notify,
        {
          handlerName: "request-email-change",
          notificationType: AuthMailNotificationTypes.emailChange,
        },
        {
          email: newEmail,
          appUrl: opts.appUrl,
          token: `${EMAIL_CHANGE_TOKEN_PREFIX}${token}`,
          expiresAt: expiresAt.toString(),
          issuedAt: issuedAt.toString(),
          timeZone: recipientTimeZone(user, ctx.tz.user),
          ...(opts.appName !== undefined && { appName: opts.appName }),
          locale: resolveHandlerMailLocale(ctx, opts.locale),
        },
      );
      return { isSuccess: true, data: { kind: "email-change-requested" as const } };
    },
  });
}
