import { createEventStoreExecutor, fetchOne } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createSystemUser,
  defineWriteHandler,
  type HandlerContext,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  InternalError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import { mailT } from "@cosmicdrift/kumiko-framework/i18n";
import { parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import {
  countGlobalCredentialsBeforeAdminReset,
  removeGlobalCredentialsAfterAdminReset,
} from "../../auth-foundation/index.ts";
import { sendBestEffort, verifyPassword } from "../../shared/index.ts";
import {
  findRoleAboveActor,
  revokeMemberAccessTokens,
  revokeMemberSessions,
  tenantMembershipsTable,
} from "../../tenant/index.ts";
import { resolveUserDisplayNames, UserQueries, userTable } from "../../user/index.ts";
import {
  ADMIN_RESET_UNKNOWN_ADMIN_KEY,
  AdminResetNotificationType,
  adminResetMailLocale,
} from "../admin-reset-mail.ts";
import { findUserMfaRow } from "../db/queries.ts";
import {
  cannotResetOwn,
  mfaNotEnabled,
  reauthFailed,
  resetNeedsOwnMfa,
  resetNotAllowed,
} from "../errors.ts";
import { userMfaEntity, userMfaTable } from "../schema/user-mfa.ts";
import { userMfaEmailEntity, userMfaEmailTable } from "../schema/user-mfa-email.ts";
import { verifyTotpFactor } from "../verify-factor.ts";

const executor = createEventStoreExecutor(userMfaTable, userMfaEntity, {
  entityName: "user-mfa",
});

const emailExecutor = createEventStoreExecutor(userMfaEmailTable, userMfaEmailEntity, {
  entityName: "user-mfa-email",
});

export type AdminResetOptions = {
  // Shown in the mail to the affected person.
  readonly appName: string;
};

type TargetUserRow = { readonly roles: unknown; readonly locale: string | null };
type MembershipRow = { readonly roles: unknown };

async function reauthFailure(
  ctx: HandlerContext,
  actor: SessionUser,
  currentPassword: string,
  mfaCode: string,
): Promise<WriteFailure | undefined> {
  // Fail closed like disable.write.ts: without redis the verified TOTP code could be replayed.
  const redis = ctx.services.redis;
  if (!redis) {
    return writeFailure(
      new InternalError({
        message: "admin-reset (mfa) requires ctx.services.redis for TOTP replay protection",
      }),
    );
  }

  // Only a TOTP factor can confirm (fail closed): an admin with just the e-mail factor has no second
  // confirmation path here. Before the password check so a missing factor answers the same for a
  // right and a wrong password.
  const ownMfa = await findUserMfaRow(ctx.db, actor);
  if (!ownMfa) return resetNeedsOwnMfa();

  const me = (await ctx.dispatch.queryAs(
    createSystemUser(actor.tenantId),
    UserQueries.findForAuth,
    {
      id: actor.id,
    },
  )) as { passwordHash: string | null } | null; // @cast-boundary db-row
  if (!me?.passwordHash) return reauthFailed();
  if (!(await verifyPassword(me.passwordHash, currentPassword))) return reauthFailed();

  const totp = await verifyTotpFactor(ownMfa, mfaCode, { redis, userId: actor.id });
  return totp === "valid" ? undefined : reauthFailed();
}

type TargetFactor = { readonly kind: "totp" | "email"; readonly rowId: string };

type ResetTarget =
  | { readonly failure: WriteFailure }
  | {
      readonly targetUser: TargetUserRow;
      readonly factors: readonly TargetFactor[];
      readonly passkeyCount: number;
    };

async function findTargetFactors(
  ctx: HandlerContext,
  tenantId: string,
  targetUserId: string,
): Promise<TargetFactor[]> {
  // Only the enable handlers enforce "one factor at most"; two concurrent confirmations can leave
  // both rows, so every row goes. Presence lookups only, nothing here needs the decrypted secret.
  const where = { userId: targetUserId, tenantId };
  const [totpRow, emailRow] = await Promise.all([
    fetchOne<{ id: string }>(ctx.db, userMfaTable, where),
    fetchOne<{ id: string }>(ctx.db, userMfaEmailTable, where),
  ]);
  const factors: TargetFactor[] = [];
  if (totpRow) factors.push({ kind: "totp", rowId: totpRow.id });
  if (emailRow) factors.push({ kind: "email", rowId: emailRow.id });
  return factors;
}

async function loadResetTarget(
  ctx: HandlerContext,
  actor: SessionUser,
  targetUserId: string,
): Promise<ResetTarget> {
  const tenantId = actor.tenantId;
  // Unknown user, foreign tenant, non-member and outranking target all give the same answer,
  // so nobody learns whether a user exists elsewhere.
  const membership = await fetchOne<MembershipRow>(ctx.db, tenantMembershipsTable, {
    userId: targetUserId,
    tenantId,
  });
  const targetUser = await ctx.db.global(userTable).fetchOne<TargetUserRow>({
    id: targetUserId,
  });
  if (!membership || !targetUser) return { failure: resetNotAllowed() };
  const outrankingRole = findRoleAboveActor(
    actor.roles,
    parseRoles(targetUser.roles),
    parseRoles(membership.roles),
  );
  if (outrankingRole !== undefined) return { failure: resetNotAllowed() };

  const factors = await findTargetFactors(ctx, tenantId, targetUserId);
  const passkeyCount = await countGlobalCredentialsBeforeAdminReset(
    ctx.registry,
    ctx.dispatch,
    tenantId,
    targetUserId,
  );
  if (factors.length === 0 && passkeyCount === 0) return { failure: mfaNotEnabled() };
  return { targetUser, factors, passkeyCount };
}

// Sessions first: if they cannot be ended nothing is half-reset (the member keeps the factor); tokens likewise before the factor row goes.
// Passkeys are global, so removing them signs the member out of every tenant, as a passkey change does.
async function revokeTargetCredentials(
  ctx: HandlerContext,
  tenantId: string,
  targetUserId: string,
  passkeyCount: number,
): Promise<WriteFailure | undefined> {
  // With passkeys the provider revokes the member's credentials in every tenant before removing them.
  if (passkeyCount > 0) {
    return removeGlobalCredentialsAfterAdminReset(
      ctx.registry,
      ctx.dispatch,
      tenantId,
      targetUserId,
    );
  }
  const sessionFailure = await revokeMemberSessions(ctx, tenantId, targetUserId);
  if (sessionFailure !== undefined) return sessionFailure;
  return revokeMemberAccessTokens(ctx, tenantId, targetUserId);
}

async function deleteTargetFactors(
  ctx: HandlerContext,
  actor: SessionUser,
  factors: readonly TargetFactor[],
): Promise<WriteFailure | undefined> {
  for (const factor of factors) {
    const factorExecutor = factor.kind === "totp" ? executor : emailExecutor;
    const deleted = await factorExecutor.delete({ id: factor.rowId }, actor, ctx.db);
    if (!deleted.isSuccess) return deleted;
  }
  return undefined;
}

// An admin resets the second factor (TOTP or e-mail code) of a member of their own tenant who lost
// access to it; the member's passkeys go with it, since one on the lost device would sign in alone. The actor re-confirms with password and own TOTP code, so a hijacked admin session
// alone cannot strip a colleague's second factor; an admin with only the e-mail factor cannot reset.
export function createAdminResetHandler(opts: AdminResetOptions) {
  return defineWriteHandler({
    name: "admin-reset",
    schema: z.object({
      userId: z.string().min(1),
      currentPassword: z.string().min(1),
      mfaCode: z.string().min(6).max(9),
    }),
    rateLimit: { per: "user+handler", limit: 5, windowSeconds: 300 },
    access: { roles: access.admin },
    escapeHatch: {
      grants: ["systemIdentity"],
      reason:
        "Reads the acting admin's own passwordHash (privileged-only field) via ctx.dispatch.queryAs(SYSTEM, " +
        "user:findForAuth) and revokes the target's sessions and access tokens in the admin's tenant " +
        "through their handlers as the system user. With passkeys present it dispatches the passkey provider's system " +
        "handlers, which remove the member's global passkey rows and revoke their credentials across tenants.",
    },
    description:
      "Removes the second factor (authenticator app or e-mail code) of a member of the admin's own tenant who lost their device, signs the member out in this tenant, revokes their access tokens for this tenant and tells them by mail who did it; the member's passkeys are removed too, and only then the member is signed out of every tenant; the admin re-confirms with password and own authenticator code, so an admin who has only the e-mail factor cannot reset; use it for a locked-out employee.",
    agent: { expose: false, risk: "high" },
    handler: async (event, ctx) => {
      const { userId: targetUserId, currentPassword, mfaCode } = event.payload;
      const tenantId = event.user.tenantId;

      if (targetUserId === event.user.id) return cannotResetOwn();

      const reauth = await reauthFailure(ctx, event.user, currentPassword, mfaCode);
      if (reauth !== undefined) return reauth;

      const target = await loadResetTarget(ctx, event.user, targetUserId);
      if ("failure" in target) return target.failure;
      const { targetUser, factors, passkeyCount } = target;

      const revokeFailure = await revokeTargetCredentials(
        ctx,
        tenantId,
        targetUserId,
        passkeyCount,
      );
      if (revokeFailure !== undefined) return revokeFailure;

      const deleteFailure = await deleteTargetFactors(ctx, event.user, factors);
      if (deleteFailure !== undefined) return deleteFailure;

      const locale = adminResetMailLocale(targetUser.locale);
      await sendBestEffort(ctx, "auth-mfa: admin-reset notification failed", async (notify) => {
        const adminName = (await resolveUserDisplayNames(ctx.db, [event.user.id])).get(
          event.user.id,
        );
        await notify(AdminResetNotificationType, {
          to: targetUserId,
          locale,
          priority: "critical",
          data: {
            app: opts.appName,
            admin: adminName ?? mailT(locale, ADMIN_RESET_UNKNOWN_ADMIN_KEY),
          },
        });
      });

      return { isSuccess: true, data: { reset: true } };
    },
  });
}
