import { generateToken } from "@cosmicdrift/kumiko-framework/api";
import { access, createSystemUser, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError, NotFoundError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { resolveMailLocale } from "@cosmicdrift/kumiko-framework/i18n";
import * as z from "zod";
import { resolveHandlerMailLocale, storeLoginLink } from "../../shared/index.ts";
import type { AuthMailLocale } from "../email-templates.ts";
import { appendTokenAndReturnTo, resolveAppUrl } from "../magic-link-mail.ts";
import {
  AUTH_LOGIN_LINK_DEFAULT_TTL_MINUTES,
  AUTH_LOGIN_LINK_MAX_TTL_MINUTES,
  AUTH_LOGIN_LINK_REDEEM_ON_OPEN_MAX_TTL_SECONDS,
} from "../web/constants.ts";
import { findAuthUser } from "./token-request-handler.ts";

export type LoginLinkOptions = {
  /** Page that mounts the login-link screen; the handler appends `?token=…`. Apps with language-in-path routing pass a function that picks the page for the resolved locale. */
  readonly appUrl: string | ((locale: string) => string);
  /** Lifetime of a link issued by the app. Default: 7 days, at most 90. A link requested by mail never lives longer than an hour. */
  readonly tokenTtlMinutes?: number;
  /** Path the visitor lands on after the link signed them in; carried in the link as `returnTo`. Without it the server's post-auth landing decides. */
  readonly landingPath?: string;
  readonly appName?: string;
  /** Translation key of the sentence on the link page that says why the visitor is there ("You opened the link from your weekly email"). Register its text on the client (`translations` of a ClientFeatureDefinition): the page is shown signed out, when texts from `r.translations` are not loaded. Default: a generic sentence. */
  readonly reasonKey?: string;
  /** Fallback mail locale for the link-request mail and for the page chosen for an issued link. */
  readonly locale?: AuthMailLocale;
};

const IssueLoginLinkSchema = z.object({
  userId: z.uuid(),
  // The link points at the page for this language when appUrl varies by locale.
  locale: z.string().max(35).optional(),
  // For a server that redirects the person's browser to the link itself. Never for a link that is
  // sent: a mail scanner opening the page would use it up.
  redeemOnOpen: z.boolean().optional(),
});

export type IssueLoginLinkData = {
  readonly kind: "login-link-issued";
  readonly url: string;
  readonly expiresAt: string;
};

export function createIssueLoginLinkHandler(opts: LoginLinkOptions) {
  const ttlSeconds =
    Math.min(
      opts.tokenTtlMinutes ?? AUTH_LOGIN_LINK_DEFAULT_TTL_MINUTES,
      AUTH_LOGIN_LINK_MAX_TTL_MINUTES,
    ) * 60;

  return defineWriteHandler<"issue-login-link", typeof IssueLoginLinkSchema, IssueLoginLinkData>({
    name: "issue-login-link",
    returnsSecret: true,
    schema: IssueLoginLinkSchema,
    // In-process callers only (system identity): the response carries a working sign-in credential.
    access: { roles: access.system },
    agent: { expose: false },
    escapeHatch: {
      grants: ["systemIdentity"],
      reason:
        "Checks that the target account exists via ctx.dispatch.queryAs(SYSTEM, user:findForAuth) " +
        "before it issues a link; the caller is a system identity, not a tenant member.",
    },
    description:
      "System-only: issues a one-time sign-in link for an existing account and returns the finished URL without sending any mail; the app delivers it itself. A newer link for the same account replaces the older one; redeem-on-open links replace only each other.",
    handler: async (event, ctx) => {
      if (!ctx.services.redis) {
        return writeFailure(
          new InternalError({ message: "issue-login-link requires ctx.services.redis" }),
        );
      }
      const user = await findAuthUser(ctx, createSystemUser(event.user.tenantId), {
        id: event.payload.userId,
      });
      if (!user || user.isDeleted) {
        return writeFailure(new NotFoundError("user", event.payload.userId));
      }

      const token = generateToken();
      const issuedAt = ctx.tz.now();
      const { redeemOnOpen } = event.payload;
      const linkTtlSeconds = redeemOnOpen
        ? Math.min(ttlSeconds, AUTH_LOGIN_LINK_REDEEM_ON_OPEN_MAX_TTL_SECONDS)
        : ttlSeconds;
      const expiresAt = issuedAt.add({ seconds: linkTtlSeconds });
      await storeLoginLink(ctx.services.redis, {
        token,
        grant: {
          userId: user.id,
          source: "issued",
          expiresAtMs: expiresAt.epochMilliseconds,
          issuedAtMs: Date.now(),
          ...(redeemOnOpen && { redeemOnOpen }),
        },
        ttlSeconds: linkTtlSeconds,
      });

      const locale = event.payload.locale ?? resolveHandlerMailLocale(ctx, opts.locale) ?? "en";
      const url = appendTokenAndReturnTo(
        resolveAppUrl(opts.appUrl, resolveMailLocale(locale)),
        token,
        opts.landingPath,
      );
      return {
        isSuccess: true,
        data: { kind: "login-link-issued", url, expiresAt: expiresAt.toString() },
      };
    },
  });
}
