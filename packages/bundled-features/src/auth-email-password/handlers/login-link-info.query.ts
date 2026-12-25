// Read-only description of a sign-in link for the page it opens: it never consumes the
// token and tells a visitor with a live link whose account it is and until when it works. A dead
// link (used, expired, replaced) and an unknown token answer alike, except that a dead link that
// was real also carries the masked address so the page can offer a new link. Nothing here gives a
// way to enumerate accounts: every field needs the 256-bit token.

import {
  access,
  defineQueryHandler,
  type HandlerContext,
  TENANT_MEMBERSHIPS_QUERY,
} from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import { decryptStoredPii, decryptStoredUserEmail, peekLoginLink } from "../../shared/index.ts";
import type { AuthUserRow } from "../auth-user-row.ts";
import { maskEmailAddress } from "../login-link-mask.ts";
import { AUTH_LOGIN_LINK_DEFAULT_REASON_KEY } from "../web/constants.ts";
import type { LoginLinkOptions } from "./issue-login-link.write.ts";
import { isLinkRevoked, usableLinkOwner } from "./login-with-link.write.ts";
import { findAuthUserAsCaller } from "./token-request-handler.ts";

const LoginLinkInfoSchema = z.object({
  token: z.string().min(1).max(512),
  // Set by the public route from the visitor's session, never taken from the client.
  signedInUserId: z.string().optional(),
});

// "expired" stands for used, expired, replaced and unknown alike.
export type LoginLinkInfoData =
  | {
      readonly state: "valid";
      readonly appName?: string;
      readonly accountName?: string;
      /** ISO instant until which the link works. */
      readonly expiresAt: string;
      readonly reasonKey: string;
      /** The page redeems the link while loading, without a click. */
      readonly redeemOnOpen?: true;
    }
  | {
      readonly state: "expired";
      readonly appName?: string;
      /** Only for a dead link that was real and whose account is still active. */
      readonly maskedEmail?: string;
      readonly reasonKey: string;
    };

export function createLoginLinkInfoQuery(opts: LoginLinkOptions) {
  const reasonKey = opts.reasonKey ?? AUTH_LOGIN_LINK_DEFAULT_REASON_KEY;
  const appName = opts.appName === undefined ? {} : { appName: opts.appName };
  const expired = (maskedEmail?: string): LoginLinkInfoData => ({
    state: "expired",
    ...appName,
    ...(maskedEmail !== undefined && { maskedEmail }),
    reasonKey,
  });

  return defineQueryHandler({
    name: "login-link-info",
    schema: LoginLinkInfoSchema,
    // Reached only through POST /api/auth/login-link-info, which dispatches it as SYSTEM.
    access: { roles: access.system },
    agent: { expose: false },
    description:
      "System-only, read-only description of a sign-in link for its landing page (the public route is POST /api/auth/login-link-info): app name, account name and expiry of a live link, without consuming it; a used, expired or unknown link answers as expired.",
    handler: async (query, ctx): Promise<LoginLinkInfoData> => {
      if (!ctx.services.redis) return expired();
      const peeked = await peekLoginLink(
        ctx.services.redis,
        query.payload.token,
        ctx.tz.now().epochMilliseconds,
      );
      if (peeked.state === "unknown") return expired();
      const { grant } = peeked;

      const owner = await usableLinkOwner(
        await findAuthUserAsCaller(ctx, { id: grant.userId }),
        grant,
      );
      if (!owner?.email) return expired();
      if (await isLinkRevoked(ctx.services.redis, grant)) return expired();

      if (peeked.state === "ended") {
        const address = await decryptStoredUserEmail(owner.email, "login-link-info");
        const masked = address === null ? null : maskEmailAddress(address);
        return expired(masked ?? undefined);
      }

      const accountName = await readAccountName(ctx, owner);
      // Signed in as someone else: opening the link must not switch accounts without a click.
      const { signedInUserId } = query.payload;
      const redeemOnOpen =
        grant.redeemOnOpen && (signedInUserId === undefined || signedInUserId === grant.userId);
      return {
        state: "valid",
        ...appName,
        ...(accountName !== undefined && { accountName }),
        expiresAt: Temporal.Instant.fromEpochMilliseconds(grant.expiresAtMs).toString(),
        reasonKey,
        ...(redeemOnOpen && { redeemOnOpen: true as const }),
      };
    },
  });
}

const MembershipNames = z.array(z.object({ tenantName: z.string().optional() }));

// The dealer's own name when the account belongs to one tenant, else the person's name; never the address.
async function readAccountName(
  ctx: HandlerContext,
  owner: AuthUserRow,
): Promise<string | undefined> {
  const memberships = MembershipNames.safeParse(
    await ctx.dispatch.query(TENANT_MEMBERSHIPS_QUERY, { userId: owner.id }),
  );
  const [only, other] = memberships.success ? memberships.data : [];
  if (only?.tenantName && other === undefined) return only.tenantName;
  const displayName = propertyOf(owner, "displayName");
  if (typeof displayName !== "string" || displayName === "") return undefined;
  return decryptStoredPii(displayName, "displayName", "login-link-info");
}
