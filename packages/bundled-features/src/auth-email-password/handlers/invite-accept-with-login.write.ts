// Tenant-Invite Step 2 — Branch 2 (anon user with an existing email).
//
// Flow:
//   1. User (not logged in) clicks the invite link → /invite/accept?token=...
//   2. Frontend shows a login form with the pre-filled email (delivered by
//      the invitation page via a separate lookup query, or typed by the user)
//   3. User submits email + password + token to this handler
//   4. Server: login + accept in one step:
//      a. Token → invitationId → invitation row
//      b. Login check: password against userTable for invitation.email — via
//         the same login.write.ts gates (lockout, password, email-verified,
//         account-status, MFA), not a standalone verifyPassword call
//      c. Email match (from user input) === invitation.email
//      d. Membership added in the invited tenant
//      e. Invitation → status=accepted, token deleted
//   5. Response: SessionUser + tenantId/role for auto-login (analog to
//      signup-confirm), or an mfa-challenge/mfa-setup-required if an MFA
//      gate fires — identical shape to login.write.ts (see LoginResult).
//
// Unlike signup-confirm: no new tenant is created, no new user is created —
// both already exist. The magic is the combined login+accept operation in
// one round trip.

import {
  buildSessionRoles,
  defineWriteHandler,
  type HandlerContext,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { failField, InternalError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { credentialsChangedSince, mintAuthSession } from "../../shared/index.ts";
// kumiko-lint-ignore cross-feature-import membership grant for a privileged cross-tenant add
import { grantInvitedMembershipRole } from "../../tenant/invited-membership.ts";
// kumiko-lint-ignore cross-feature-import global roles granted on invite accept live on the user row
import {
  grantInvitedGlobalRoles,
  parseInvitedGlobalRoles,
} from "../../user/invited-global-roles.ts";
// kumiko-lint-ignore cross-feature-import the handler verifies the invited email password against the user row, like login
import { userTable } from "../../user/schema/user.ts";
import { invalidCredentials, invalidLoginCode, inviteEmailMismatch } from "../errors.ts";
import { consumeInviteToken, markInvitationAccepted } from "../invite-consumption.ts";
import { verifyLoginCode } from "../login-code-store.ts";
import { passwordSchema } from "../password-policy.ts";
import {
  AUTH_LOCKOUT_DEFAULT_DURATION_MINUTES,
  AUTH_LOCKOUT_DEFAULT_MAX_FAILED_ATTEMPTS,
} from "../web/constants.ts";

import {
  claimAccountForProvenMailbox,
  gateEnforceAccountStatus,
  gateEnforceEmailVerified,
  gateEnforceLockout,
  gateEnforceMfa,
  gateVerifyPassword,
  type LoginHandlerOptions,
  type LoginResult,
} from "./login.write.ts";

const InviteAcceptWithLoginSchema = z.object({
  token: z.string().min(1),
  email: z.email(),
  // Apps with the code login take the `requestId` + `code` of request-login-code, the others `password`.
  password: passwordSchema.optional(),
  requestId: z.string().min(1).optional(),
  code: z.string().min(1).optional(),
});

function missingFieldFailure(path: string) {
  return failField(path, "required", "errors.validation.required");
}

// Reuses login.write.ts's MFA branches unmodified (see LoginResult) so a
// client handles an invite-accept-with-login MFA challenge exactly like a
// regular login one. The auth-session branch stays invite-specific — it
// additionally carries tenantId/role for the invited tenant.
export type InviteAcceptWithLoginData =
  | {
      readonly kind: "auth-session";
      readonly session: SessionUser;
      readonly tenantId: TenantId;
      readonly role: string;
    }
  | Exclude<LoginResult, { readonly kind: "auth-session" }>;

export type InviteAcceptWithLoginOptions = {
  readonly mfaStatusChecker?: LoginHandlerOptions["mfaStatusChecker"];
  readonly accountLockout?: LoginHandlerOptions["accountLockout"];
  readonly strictEmailVerification?: boolean;
  /** The app offers the code login: the existing account may prove itself with a mailed code. */
  readonly codeLogin?: boolean;
  /** With both methods on, a supplied password is checked as a password. */
  readonly passwordLogin?: boolean;
};

type UserAuthRow = {
  readonly id: string;
  readonly version?: number;
  readonly passwordHash: string | null;
  readonly timezone?: string | null;
  readonly locale?: string | null;
  readonly emailVerified?: boolean | null;
  readonly status?: string | null;
};

function provesByCode(opts: InviteAcceptWithLoginOptions, password: string | undefined): boolean {
  return opts.codeLogin === true && (password === undefined || opts.passwordLogin !== true);
}

// The existing account proves itself with the mailed login code or its password,
// through the same lockout and password gates as login.write.ts. Returns the failure, or undefined on success.
async function proveInviteeIdentity(
  ctx: HandlerContext,
  opts: InviteAcceptWithLoginOptions,
  payload: z.infer<typeof InviteAcceptWithLoginSchema>,
  userRow: UserAuthRow,
) {
  if (provesByCode(opts, payload.password)) {
    const { requestId, code } = payload;
    if (requestId === undefined) return missingFieldFailure("requestId");
    if (code === undefined) return missingFieldFailure("code");
    if (!ctx.services.redis) {
      return writeFailure(
        new InternalError({
          message: "invite-accept-with-login requires ctx.services.redis to verify the code",
        }),
      );
    }
    const verified = await verifyLoginCode(ctx.services.redis, requestId, code);
    if (!verified.ok || verified.subject !== userRow.id) return invalidLoginCode();
    return undefined;
  }
  const { password } = payload;
  if (password === undefined) return missingFieldFailure("password");
  if (!userRow.passwordHash) return invalidCredentials();

  const lockoutGate = await gateEnforceLockout(ctx, userRow.id);
  if (!lockoutGate.ok) return lockoutGate.result;

  const passwordGate = await gateVerifyPassword(
    ctx,
    { id: userRow.id, passwordHash: userRow.passwordHash },
    password,
    opts.accountLockout?.maxFailedAttempts ?? AUTH_LOCKOUT_DEFAULT_MAX_FAILED_ATTEMPTS,
    opts.accountLockout?.lockoutDurationMinutes ?? AUTH_LOCKOUT_DEFAULT_DURATION_MINUTES,
  );
  return passwordGate.ok ? undefined : invalidCredentials();
}

export function createInviteAcceptWithLoginHandler(opts: InviteAcceptWithLoginOptions = {}) {
  const strictVerification = opts.strictEmailVerification === true;

  return defineWriteHandler<
    "invite-accept-with-login",
    typeof InviteAcceptWithLoginSchema,
    InviteAcceptWithLoginData
  >({
    name: "invite-accept-with-login",
    returnsSecret: true,
    schema: InviteAcceptWithLoginSchema,
    access: { roles: ["anonymous"] },
    rateLimit: { per: "ip+handler", limit: 20, windowSeconds: 60 },
    escapeHatch: {
      grants: ["unsafeRaw", "systemIdentity"],
      reason:
        "Anonymous invite-accept has no session in the invited tenant yet — reads the pending " +
        "invitation by id (the invitee is not yet a member of the " +
        "invitation's tenant), adds the membership and accepts the invitation in the " +
        "invitation's tenant, which differs from the caller's tenant, and reads the MFA " +
        "enrollment of that tenant via the mfaStatusChecker callback. A mailed code that proves " +
        "an unconfirmed account's mailbox confirms the address through " +
        "ctx.dispatch.writeAs(SYSTEM, user:update) and revokes the credentials of every tenant.",
    },
    agent: { expose: false, risk: "high" },
    handler: async (event, ctx) =>
      consumeInviteToken<InviteAcceptWithLoginData>(
        ctx,
        {
          token: event.payload.token,
          handlerName: "invite-accept-with-login",
          piiReason: "auth:invite-accept-with-login",
        },
        async (invitation, dbConn) => {
          let loginStartedAtMs = Date.now();
          const byCode = provesByCode(opts, event.payload.password);
          // Email match from user input (not from session — user is anon)
          if (event.payload.email.toLowerCase() !== invitation.email) {
            return inviteEmailMismatch();
          }

          // Password check against userTable, through the same gates
          // login.write.ts runs (see login-gates.test.ts for the gate contracts).
          // Email uniqueness is partial on live rows — without
          // this filter the lookup can resolve a soft-deleted row.
          const userRow = await ctx.db.global(userTable).fetchOne<UserAuthRow>({
            email: invitation.email,
            isDeleted: false,
          });
          // No enumeration risk: reaching here already required a valid, open
          // invite token plus the matching invitation email.
          if (!userRow) return invalidCredentials();

          const proofFailure = await proveInviteeIdentity(ctx, opts, event.payload, userRow);
          if (proofFailure !== undefined) return proofFailure;

          // A code proves the mailbox itself; the claim below confirms the address.
          if (!byCode) {
            const emailGate = gateEnforceEmailVerified(
              { id: userRow.id, emailVerified: userRow.emailVerified },
              strictVerification,
            );
            if (!emailGate.ok) return emailGate.result;
          }

          const statusGate = gateEnforceAccountStatus({
            id: userRow.id,
            status: userRow.status,
          });
          if (!statusGate.ok) return statusGate.result;

          if (byCode) {
            const claimFailure = await claimAccountForProvenMailbox(ctx, userRow);
            if (claimFailure !== undefined) return claimFailure;
            // The claim stamps the credentials epoch; this login starts after it.
            loginStartedAtMs = Date.now();
          }

          const userId = userRow.id;

          const grant = await grantInvitedMembershipRole(dbConn, {
            userId,
            tenantId: invitation.tenantId,
            role: invitation.role,
            invitation,
          });
          if (!grant.isSuccess) return grant;

          const globalGrant = await grantInvitedGlobalRoles(dbConn, {
            userId,
            globalRoles: parseInvitedGlobalRoles(invitation.globalRoles),
          });
          if (!globalGrant.isSuccess) return globalGrant;

          const updateResult = await markInvitationAccepted(dbConn, invitation);
          if (!updateResult.isSuccess) return updateResult;

          // buildSessionRoles calls stripForbiddenMembershipRoles internally —
          // a reserved role on an existing membership must never reach the session.
          const mergedRoles = buildSessionRoles(globalGrant.data.roles, grant.data.roles);

          // The MFA gate runs before the token is deleted, so a throwing check
          // leaves the link usable again; a challenge halts the session mint,
          // not the invite acceptance itself.
          // A claim or revoke of this account that landed since the proof began refuses the login.
          if (await credentialsChangedSince(ctx.services.redis, userId, loginStartedAtMs)) {
            return invalidCredentials();
          }

          const mfaGate = await gateEnforceMfa(
            ctx,
            { mfaStatusChecker: opts.mfaStatusChecker },
            userId,
            invitation.tenantId,
            mergedRoles,
            byCode ? "code" : "password",
            "sign-in",
          );
          if (mfaGate !== undefined) {
            return { isSuccess: true, data: mfaGate };
          }

          // SessionUser for the JWT mint in the invited tenant. Roles =
          // mergedRoles (Admin/Editor/User depending on the invite).
          const session = await mintAuthSession(ctx, {
            userId,
            tenantId: invitation.tenantId,
            roles: mergedRoles,
            timezone: userRow.timezone,
            locale: userRow.locale,
          });

          return {
            isSuccess: true,
            data: {
              kind: "auth-session",
              session,
              tenantId: invitation.tenantId,
              role: invitation.role,
            },
          };
        },
      ),
  });
}
