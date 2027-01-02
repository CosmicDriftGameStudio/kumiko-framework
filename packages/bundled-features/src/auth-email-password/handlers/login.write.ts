import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import {
  buildSessionRoles,
  createSystemUser,
  defineWriteHandler,
  type SessionUser,
  TENANT_MEMBERSHIPS_QUERY,
  type TenantId,
  type WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  InternalError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import { parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import type { MfaGatePurpose, SignInMethod } from "@cosmicdrift/kumiko-types/handlers";
import * as z from "zod";
import {
  removeFactorsOfClaimedAccount,
  revokeAllUserCredentials,
} from "../../auth-foundation/index.ts";
import {
  beginClaim,
  chooseActiveMembership,
  credentialsChangedSince,
  mintAuthSession,
  normalizeEmail,
  verifyDummyPassword,
  verifyPassword,
} from "../../shared/index.ts";
import {
  isPrincipalBlockedForNewAuth,
  USER_STATUS,
  UserHandlers,
  UserQueries,
} from "../../user/index.ts";
import { type AuthUserRow, parseAuthUserRow } from "../auth-user-row.ts";
import {
  accountLocked,
  accountRestricted,
  emailNotVerified,
  invalidCredentials,
  noMembership,
} from "../errors.ts";
import { clearLockoutState, getLockoutState, recordFailedAttempt } from "../lockout-store.ts";
import {
  AUTH_LOCKOUT_DEFAULT_DURATION_MINUTES,
  AUTH_LOCKOUT_DEFAULT_MAX_FAILED_ATTEMPTS,
} from "../web/constants.ts";

export type LoginHandlerOptions = {
  // When true, a valid (email + password) login fails with email_not_verified
  // if the user row's emailVerified flag is false. Enumeration-leak is
  // accepted: UX benefit ("check your email") outweighs the marginal
  // signal since signup already surfaces the same fact.
  readonly strictEmailVerification?: boolean;
  // Brute-force protection: after N wrong-password attempts the account
  // locks for the configured duration. State lives in Redis (see
  // lockout-store.ts) — if ctx.services.redis is unset, lockout is skipped and the
  // handler falls back to classic invalid-credentials. Counter is monotonic
  // and only resets on a successful login, so a re-lock after the cooldown
  // happens on the FIRST miss, not the Nth (strict semantic — favours
  // brute-force resistance over UX).
  readonly accountLockout?: {
    readonly maxFailedAttempts?: number;
    readonly lockoutDurationMinutes?: number;
  };
  // Optional second-factor gate. auth-mfa (if mounted) wires this in at
  // app-composition time. Deliberately generic here — auth-email-password
  // must not import auth-mfa's config, only this shape. Called AFTER a
  // successful password verification (never before — the point is to add
  // a second factor to a real credential match, not to gate on identity
  // alone).
  readonly mfaStatusChecker?: (
    ctx: HandlerContext,
    userId: string,
    tenantId: TenantId,
    // Merged global+tenant roles, computed by this handler BEFORE the
    // gate runs — needed for policy values like "admins" that key off role.
    roles: readonly string[],
    // Set only after this way of signing in was verified; a tenant switch leaves it out.
    signInMethod: SignInMethod | undefined,
    // "session-renewal": the session already passed its sign-in, so an enrolled user owes no new
    // challenge; only a factor that is required and missing may still block.
    purpose: MfaGatePurpose,
  ) => Promise<
    | { readonly required: false }
    | { readonly required: true; readonly challengeToken: string }
    | { readonly setupRequired: true; readonly preauthSetupToken: string }
  >;
};

const SYSTEM_USER_ID = "00000000-0000-4000-8000-000000000000";

// Two possible success shapes: a straight login mints a session; a login
// gated by MFA hands back a challenge instead — auth-routes.ts branches on
// `kind` to decide whether to mint a JWT now or wait for /auth/mfa/verify.
export type LoginResult =
  | { readonly kind: "auth-session"; readonly session: SessionUser }
  | { readonly kind: "mfa-challenge"; readonly challengeToken: string }
  | { readonly kind: "mfa-setup-required"; readonly preauthSetupToken: string };

type Membership = { readonly tenantId: TenantId; readonly roles: readonly string[] };

const MembershipList = z.array(z.object({ tenantId: z.string(), roles: z.array(z.string()) }));

// result is always a WriteFailure at construction (every reject() call site
// passes one) — typing it that way, not WriteResult<LoginResult>, lets other
// handlers with a different success-data type reuse these gates unchanged.
type GateReject = { readonly ok: false; readonly result: WriteFailure };
type GateOk<T> = { readonly ok: true; readonly value: T };
type GateOutcome<T> = GateReject | GateOk<T>;

function reject(result: WriteFailure): GateReject {
  return { ok: false, result };
}

function ok<T>(value: T): GateOk<T> {
  return { ok: true, value };
}

type AuthenticatableUserRow = AuthUserRow & { readonly passwordHash: string };

/** Uniform response on any credential miss — burns argon2 cost. */
export async function gateResolveAuthUser(
  found: AuthUserRow | null,
  password: string,
): Promise<GateOutcome<AuthenticatableUserRow>> {
  if (!found?.passwordHash || found.isDeleted) {
    await verifyDummyPassword(password);
    return reject(invalidCredentials());
  }
  return ok({ ...found, passwordHash: found.passwordHash });
}

// Unknown and deleted addresses are counted too, under a keyed digest of the
// address. The handler normalizes the email like all storage paths, so another spelling
// hits the same account and counts in the same lockout bucket.
// ctx.rateLimitDigest is derived from the JWT secret, so that after the
// threshold they answer account_locked exactly like a registered address.
// Without a digest key (no rate-limit wiring) they stay plain invalid_credentials.
function unknownEmailLockoutSubject(ctx: HandlerContext, email: string): string | undefined {
  const digest = ctx.rateLimitDigest?.(email);
  return digest === undefined ? undefined : `email:${digest}`;
}

export async function gateCountUnknownUser(
  ctx: HandlerContext,
  email: string,
  maxFailedAttempts: number,
  lockoutDurationMinutes: number,
): Promise<GateOutcome<undefined>> {
  const subject = unknownEmailLockoutSubject(ctx, email);
  if (!ctx.services.redis || subject === undefined) return ok(undefined);
  const locked = await gateEnforceLockout(ctx, subject);
  if (!locked.ok) return locked;
  await recordFailedAttempt(ctx.services.redis, subject, maxFailedAttempts, lockoutDurationMinutes);
  return ok(undefined);
}

/**
 * Lockout BEFORE password verify — locked accounts can't be password-probed.
 * Fail-open without Redis (IP rate-limit still covers partially).
 */
export async function gateEnforceLockout(
  ctx: HandlerContext,
  userId: string,
): Promise<GateOutcome<undefined>> {
  if (!ctx.services.redis) return ok(undefined);
  const state = await getLockoutState(ctx.services.redis, userId);
  const lockedUntil = state?.lockedUntil;
  if (lockedUntil === null || lockedUntil === undefined) return ok(undefined);
  const remainingMs = lockedUntil - Date.now();
  if (remainingMs <= 0) return ok(undefined);
  return reject(accountLocked(Math.max(1, Math.ceil(remainingMs / 1000))));
}

/** Verify password; record miss / clear lockout on hit. */
export async function gateVerifyPassword(
  ctx: HandlerContext,
  found: AuthenticatableUserRow,
  password: string,
  maxFailedAttempts: number,
  lockoutDurationMinutes: number,
): Promise<GateOutcome<undefined>> {
  const passwordOk = await verifyPassword(found.passwordHash, password);
  if (!passwordOk) {
    if (ctx.services.redis) {
      await recordFailedAttempt(
        ctx.services.redis,
        found.id,
        maxFailedAttempts,
        lockoutDurationMinutes,
      );
    }
    return reject(invalidCredentials());
  }
  // Clear before MFA — MFA has its own attempt-cap; don't password-lock
  // users who occasionally mistype across otherwise-successful logins.
  if (ctx.services.redis) {
    await clearLockoutState(ctx.services.redis, found.id);
  }
  return ok(undefined);
}

/** Strict email verification — after password, before session. */
export function gateEnforceEmailVerified(
  found: AuthUserRow,
  strictVerification: boolean,
): GateOutcome<undefined> {
  if (strictVerification && found.emailVerified !== true) {
    return reject(emailNotVerified());
  }
  return ok(undefined);
}

/** DSGVO Art. 18 freeze + forget-path anti-enumeration. */
export function gateEnforceAccountStatus(found: AuthUserRow): GateOutcome<undefined> {
  if (found.status === USER_STATUS.Restricted) {
    return reject(accountRestricted());
  }
  if (isPrincipalBlockedForNewAuth(found.status)) {
    return reject(invalidCredentials());
  }
  return ok(undefined);
}

/** Pick membership (last-active preferred); merge global + tenant roles. */
export async function gateResolveMembership(
  ctx: HandlerContext,
  found: AuthUserRow,
  memberships: ReadonlyArray<Membership>,
): Promise<GateOutcome<{ readonly chosen: Membership; readonly mergedRoles: readonly string[] }>> {
  if (memberships.length === 0) {
    return reject(noMembership());
  }

  const choice = await chooseActiveMembership(ctx, found.id, found.lastActiveTenantId, memberships);
  if (choice.kind === "principal-blocked") return reject(invalidCredentials());
  if (choice.kind === "none") return reject(noMembership());

  const chosen: Membership = choice.membership;
  // buildSessionRoles calls stripForbiddenMembershipRoles to strip reserved
  // roles only (globalRoles keeps SystemAdmin) — read-time backstop against a
  // rebuild-resurrected role.
  const mergedRoles = buildSessionRoles(parseRoles(found.roles ?? null), chosen.roles);
  return ok({ chosen, mergedRoles });
}

// Shared by the password login and sessionForVerifiedUser: status gate, membership
// query, membership choice. A malformed query answer is a server fault, not a client one.
async function gateAccountMemberships(
  ctx: HandlerContext,
  found: AuthUserRow,
): Promise<GateOutcome<{ readonly chosen: Membership; readonly mergedRoles: readonly string[] }>> {
  const statusGate = gateEnforceAccountStatus(found);
  if (!statusGate.ok) return statusGate;

  const parsed = MembershipList.safeParse(
    await ctx.dispatch.queryAs(createSystemUser(SYSTEM_USER_ID), TENANT_MEMBERSHIPS_QUERY, {
      userId: found.id,
    }),
  );
  if (!parsed.success) {
    return reject(
      writeFailure(
        new InternalError({
          message: "tenant memberships query returned an unexpected shape",
          cause: parsed.error,
        }),
      ),
    );
  }
  return gateResolveMembership(ctx, found, parsed.data);
}

// MFA challenge / setup-required / proceed. Excludes "auth-session" (this
// gate never builds one) so callers with their own session shape reuse it as-is.
export async function gateEnforceMfa(
  ctx: HandlerContext,
  opts: LoginHandlerOptions,
  userId: string,
  tenantId: TenantId,
  mergedRoles: readonly string[],
  signInMethod: SignInMethod | undefined,
  purpose: MfaGatePurpose,
): Promise<Exclude<LoginResult, { readonly kind: "auth-session" }> | undefined> {
  if (!opts.mfaStatusChecker) return undefined;
  const mfaStatus = await opts.mfaStatusChecker(
    ctx,
    userId,
    tenantId,
    mergedRoles,
    signInMethod,
    purpose,
  );
  if ("challengeToken" in mfaStatus) {
    return { kind: "mfa-challenge", challengeToken: mfaStatus.challengeToken };
  }
  if ("setupRequired" in mfaStatus) {
    return { kind: "mfa-setup-required", preauthSetupToken: mfaStatus.preauthSetupToken };
  }
  return undefined;
}

/** Auth-claims hooks → session. */
export async function gateBuildSession(
  ctx: HandlerContext,
  userId: string,
  tenantId: TenantId,
  mergedRoles: readonly string[],
  timezone?: string | null,
  locale?: string | null,
): Promise<{ readonly kind: "auth-session"; readonly session: SessionUser }> {
  const session = await mintAuthSession(ctx, {
    userId,
    tenantId,
    roles: mergedRoles,
    timezone,
    locale,
  });
  return { kind: "auth-session", session };
}

async function signInSuccess(
  ctx: HandlerContext,
  found: AuthUserRow,
  { chosen, mergedRoles }: { readonly chosen: Membership; readonly mergedRoles: readonly string[] },
): Promise<WriteResult<{ readonly kind: "auth-session"; readonly session: SessionUser }>> {
  const { id, timezone, locale } = found;
  const data = await gateBuildSession(ctx, id, chosen.tenantId, mergedRoles, timezone, locale);
  return { isSuccess: true, data };
}

export type VerifiedUserLookup = { readonly email: string } | { readonly userId: string };

// Login gate chain AFTER an app-defined method (ID token, email code) proved
// the identity: account status, membership choice, claims. No password or
// lockout gate. A lookup by email requires a verified address,
// otherwise an attacker who pre-registered the victim's email with a known
// password would share the account the victim later reaches via this method.
// A lookup by userId trusts that the app linked the identity itself. There is
// no MFA gate here: boot refuses sessionExchangeHandlers next to auth-mfa, except login-with-link,
// which runs its own MFA gate.
export async function sessionForVerifiedUser(
  ctx: HandlerContext,
  lookup: VerifiedUserLookup,
): Promise<WriteResult<{ readonly kind: "auth-session"; readonly session: SessionUser }>> {
  // findForAuth validates `id` as a uuid; an app-supplied non-uuid is a miss, not a validation error.
  if ("userId" in lookup && !z.uuid().safeParse(lookup.userId).success) {
    return invalidCredentials();
  }
  const found = parseAuthUserRow(
    await ctx.dispatch.queryAs(
      createSystemUser(SYSTEM_USER_ID),
      UserQueries.findForAuth,
      "email" in lookup ? { email: lookup.email } : { id: lookup.userId },
    ),
  );
  if (!found || found.isDeleted) return invalidCredentials();

  if ("email" in lookup) {
    const emailGate = gateEnforceEmailVerified(found, true);
    if (!emailGate.ok) return emailGate.result;
  }

  const membershipGate = await gateAccountMemberships(ctx, found);
  if (!membershipGate.ok) return membershipGate.result;
  return signInSuccess(ctx, found, membershipGate.value);
}

// A mailed code proved the mailbox of this account. If its address was never confirmed, the
// account may have been registered by someone else with a password of their choice (and maybe a
// TOTP or passkey): drop all of that and confirm the address, so the rightful owner does not share
// the account. Callers must run this inside the handler's transaction, before any session is minted.
// A confirmed account is left alone.
export async function claimAccountForProvenMailbox(
  ctx: HandlerContext,
  account: {
    readonly id: string;
    readonly version?: number | undefined;
    readonly emailVerified?: boolean | null | undefined;
  },
): Promise<WriteFailure | undefined> {
  if (account.emailVerified === true) return undefined;
  if (account.version === undefined) {
    return writeFailure(
      new InternalError({ message: `[auth] user ${account.id} has no version to claim` }),
    );
  }

  const claim = await ctx.dispatch.writeAs(createSystemUser(SYSTEM_USER_ID), UserHandlers.update, {
    id: account.id,
    version: account.version,
    changes: { emailVerified: true, passwordHash: null },
  });
  if (!claim.isSuccess) return claim;

  const runner = ctx.db.unsafeRawAllTenants();
  await removeFactorsOfClaimedAccount(ctx.registry, runner, account.id);
  await revokeAllUserCredentials(ctx.registry, runner, account.id, {
    redis: ctx.services.redis,
    afterCommit: ctx.lifecycle.afterCommit,
    claimId: beginClaim(ctx),
  });
  return undefined;
}

// Everything after the credential proof: status and membership gates, MFA gate,
// session. Shared by the password login and the e-mail code login so both answer
// with the same LoginResult and a TOTP user is challenged either way.
export async function completeLoginAfterCredentials(
  ctx: HandlerContext,
  opts: LoginHandlerOptions,
  found: AuthUserRow,
  // When the proof began: a claim or revoke that lands after this refuses the login.
  loginStartedAtMs: number,
  // Undefined for a mail link, which does not count as a fresh sign-in.
  signInMethod: SignInMethod | undefined,
): Promise<WriteResult<LoginResult>> {
  const membershipGate = await gateAccountMemberships(ctx, found);
  if (!membershipGate.ok) return membershipGate.result;
  const { chosen, mergedRoles } = membershipGate.value;

  if (await credentialsChangedSince(ctx.services.redis, found.id, loginStartedAtMs)) {
    return invalidCredentials();
  }

  const mfaGate = await gateEnforceMfa(
    ctx,
    opts,
    found.id,
    chosen.tenantId,
    mergedRoles,
    signInMethod,
    "sign-in",
  );
  if (mfaGate !== undefined) {
    return { isSuccess: true, data: mfaGate };
  }

  return signInSuccess(ctx, found, membershipGate.value);
}

// Login — unauthenticated entry point. The route is wired public (no JWT
// middleware), dispatching with the framework's anonymous identity for the
// handler's access check. Everything inside the handler goes through
// ctx.dispatch.queryAs(system, ...) so the user feature stays the single owner of its
// table.
export function createLoginHandler(opts: LoginHandlerOptions = {}) {
  const strictVerification = opts.strictEmailVerification === true;
  const maxFailedAttempts =
    opts.accountLockout?.maxFailedAttempts ?? AUTH_LOCKOUT_DEFAULT_MAX_FAILED_ATTEMPTS;
  const lockoutDurationMinutes =
    opts.accountLockout?.lockoutDurationMinutes ?? AUTH_LOCKOUT_DEFAULT_DURATION_MINUTES;

  return defineWriteHandler({
    name: "login",
    returnsSecret: true,
    schema: z.object({
      email: z.email(),
      password: z.string().min(1),
    }),
    access: { roles: ["anonymous"] },
    rateLimit: { per: "ip+handler", limit: 20, windowSeconds: 60 },
    escapeHatch: {
      grants: ["systemIdentity", "unsafeRaw"],
      reason:
        "Unauthenticated login has no caller identity yet — it looks up the user row by " +
        "email via ctx.dispatch.queryAs(SYSTEM, ...) and resolves tenant membership via " +
        "ctx.auth.resolveActiveMembership before a session exists. It also reads the MFA " +
        "enrollment of the tenant named in the signed login/setup token, not the guest " +
        "dispatch tenant, via the mfaStatusChecker callback.",
    },
    // Anonymous credential intake (password) — must never enter an LLM transcript.
    agent: { expose: false },
    description:
      "Signs a user in with email and password, running the lockout, email-verification, account-status, tenant-membership and MFA gates, and answering with a session or with an MFA challenge or setup requirement.",
    handler: async (event, ctx): Promise<WriteResult<LoginResult>> => {
      const loginStartedAtMs = Date.now();
      const systemUser = createSystemUser(SYSTEM_USER_ID);

      const email = normalizeEmail(event.payload.email);
      const foundRow = parseAuthUserRow(
        await ctx.dispatch.queryAs(systemUser, UserQueries.findForAuth, { email }),
      );
      if (!foundRow?.passwordHash || foundRow.isDeleted) {
        const unknown = await gateCountUnknownUser(
          ctx,
          email,
          maxFailedAttempts,
          lockoutDurationMinutes,
        );
        if (!unknown.ok) return unknown.result;
      }
      const userGate = await gateResolveAuthUser(foundRow, event.payload.password);
      if (!userGate.ok) return userGate.result;
      const found = userGate.value;

      const lockoutGate = await gateEnforceLockout(ctx, found.id);
      if (!lockoutGate.ok) return lockoutGate.result;

      const passwordGate = await gateVerifyPassword(
        ctx,
        found,
        event.payload.password,
        maxFailedAttempts,
        lockoutDurationMinutes,
      );
      if (!passwordGate.ok) return passwordGate.result;

      const emailGate = gateEnforceEmailVerified(found, strictVerification);
      if (!emailGate.ok) return emailGate.result;

      return completeLoginAfterCredentials(ctx, opts, found, loginStartedAtMs, "password");
    },
  });
}
