// Tenant-Invite Step 1 (create).
//
// An admin invites an email address → a DB row is created via
// event-store-executor (or reused for a re-invite), a random token is stored
// bidirectionally in Redis, and the handler sends the invite email to the
// invitee via delivery (ctx.notify), as with reset/verify/signup. The token
// is NOT returned to the admin, so the admin cannot impersonate acceptance.
//
// Re-invite for the same (tenantId, email): the existing row is reused
// regardless of its prior status (pending/cancelled/accepted), reset to
// status=pending, and a fresh token is minted every time — any token
// still live for that invitation is invalidated first, so the previous
// mail's link stops working (see invite-token-store.ts).
//
// Always-200 for an unknown user: an invite is created even when the
// invitee's email does not exist in users — the Branch-3-Accept-Flow
// permits new-user-signup with the token. invite-create does not enable
// enumeration.

import { generateToken } from "@cosmicdrift/kumiko-framework/api";
import { createEventStoreExecutor, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  assignableAppRolesOf,
  defineWriteHandler,
  type FeatureDefinition,
  type HandlerContext,
  type Registry,
  type SessionUser,
  type WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  AccessDeniedError,
  InternalError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import { isValidLocaleTag } from "@cosmicdrift/kumiko-framework/i18n";
import type { PayloadRateLimitOption, RateLimitOption } from "@cosmicdrift/kumiko-types/handlers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import {
  type InviteSender,
  inviteRoleNameKey,
  resolveHandlerMailLocale,
} from "../../shared/index.ts";
import {
  INVITATION_STATUS,
  TenantQueries,
  tenantInvitationEntity,
  tenantInvitationsTable,
} from "../../tenant/index.ts";
// kumiko-lint-ignore cross-feature-import membership version read is owned by the tenant feature
import { membershipVersionOf } from "../../tenant/invited-membership.ts";
// kumiko-lint-ignore cross-feature-import membership-role validation owned by tenant-feature
import {
  findForbiddenMembershipRole,
  findForbiddenRoleAssignment,
  reservedMembershipRoleError,
  unassignableMembershipRoleError,
} from "../../tenant/membership-roles.ts";
// kumiko-lint-ignore cross-feature-import invitee lookup by email reads the user row
import { userTable } from "../../user/schema/user.ts";
// kumiko-lint-ignore cross-feature-import global-role options are owned by the user feature
import { GLOBAL_ROLE_OPTIONS, type GlobalRole, UserQueries } from "../../user/web/constants.ts";
import type { AuthMailLocale } from "../email-templates.ts";
import { inviteAlreadyAccepted } from "../errors.ts";
import { invalidateExistingInviteToken, storeInviteToken } from "../invite-token-store.ts";
import { dispatchMagicLinkMail } from "../magic-link-mail.ts";
import { AuthMailNotificationTypes } from "../mail-notifications.ts";
import { AUTH_INVITE_DEFAULT_TTL_MINUTES } from "../web/constants.ts";

const INVITE_LIMIT_WINDOW_SECONDS = 24 * 60 * 60;

// A freshly registered tenant must not turn into a mail relay; a team of up to 50 people still fits into day one.
export const INVITE_CREATE_TENANT_RATE_LIMIT = {
  per: "tenant+handler",
  limit: 50,
  windowSeconds: INVITE_LIMIT_WINDOW_SECONDS,
} as const satisfies RateLimitOption;

// Resends to one address stay possible, repeated mails to the same inbox do not.
export const INVITE_CREATE_RECIPIENT_RATE_LIMIT = {
  per: { payloadField: "email" },
  limit: 5,
  windowSeconds: INVITE_LIMIT_WINDOW_SECONDS,
  normalize: "email",
} as const satisfies PayloadRateLimitOption;

const GlobalRolesSchema = z
  .array(z.enum(GLOBAL_ROLE_OPTIONS))
  .max(GLOBAL_ROLE_OPTIONS.length)
  .default([]);

const InviteCreateSchema = z.object({
  email: z.email(),
  role: z.string().min(1).max(50),
  globalRoles: GlobalRolesSchema,
  // Becomes the display name of an account the invitee creates; an existing account keeps its own.
  name: z.string().trim().min(1).max(120).optional(),
});

export type InviteCreateData = {
  readonly kind: "invite-created";
  readonly invitationId: string;
  readonly tenantId: string;
  readonly email: string;
  readonly role: string;
  readonly globalRoles: readonly GlobalRole[];
  readonly expiresAt: string;
};

export type InviteCreateOptions = {
  /** TTL for the activation token. Default: 7 days. */
  readonly tokenTtlMinutes?: number;
  /** App page that receives the magic-link; the handler appends `?token=…`
   *  and dispatches the invite mail via delivery (ctx.notify). Apps with
   *  language-in-path routing pass a function to pick the right page for
   *  the resolved locale; everyone else keeps a plain string. */
  readonly appUrl: string | ((locale: string) => string);
  readonly appName?: string;
  /** Static fallback mail locale, used only when the request itself
   *  carries no locale signal (no X-Locale header, no usable
   *  Accept-Language) — see the locale resolution in the handler below. */
  readonly locale?: AuthMailLocale;
  // Optional app policy on top of the default elevation guard
  // (findForbiddenRoleAssignment). Cannot authorize reserved or unranked
  // roles, and cannot raise above the inviter's max framework rank — only
  // further restrict assignable ranked roles.
  readonly canAssignRole?: (inviterRoles: readonly string[], targetRole: string) => boolean;
  /** Opt-in allow-list for app-defined (unranked) roles the elevation guard
   *  would otherwise reject with unassignable_membership_role.
   *  Rank-aware alternative: declare roles via EXT_ASSIGNABLE_ROLE. */
  readonly additionalAssignableRoles?: readonly string[];
};

export type InviteRolePolicy = Pick<
  InviteCreateOptions,
  "canAssignRole" | "additionalAssignableRoles"
>;

function isInviteRolePolicy(value: unknown): value is InviteRolePolicy {
  if (!isPlainObject(value)) return false;
  const { canAssignRole, additionalAssignableRoles } = value;
  return (
    (canAssignRole === undefined || typeof canAssignRole === "function") &&
    (additionalAssignableRoles === undefined || Array.isArray(additionalAssignableRoles))
  );
}

/** The role rules of the mounted `invite` option; undefined when the app has no invitations. */
export function inviteRolePolicyOf(
  auth: FeatureDefinition | undefined,
): InviteRolePolicy | undefined {
  const exports = auth?.exports;
  if (!isPlainObject(exports)) return undefined;
  const policy = exports["inviteRolePolicy"];
  return isInviteRolePolicy(policy) ? policy : undefined;
}

const executor = createEventStoreExecutor(tenantInvitationsTable, tenantInvitationEntity, {
  entityName: "tenant-invitation",
});

// A framework-ranked role is one the highest actor ("system") may assign without the
// unknown-role fail-closed rejection; allow-listing it would let a lower-ranked inviter
// bypass the elevation guard for it.
function findRankedRole(roles: readonly string[]): string | undefined {
  return roles.find((role) => findForbiddenRoleAssignment(["system"], [role], []) === undefined);
}

type InviteIssueRequest = {
  readonly email: string;
  readonly role: string;
  readonly globalRoles: readonly GlobalRole[];
  readonly locale?: string | undefined;
  readonly name?: string | undefined;
};

export function checkAssignableInviteRole(
  opts: InviteRolePolicy,
  inviterRoles: readonly string[],
  role: string,
  ctx: HandlerContext,
): WriteFailure | undefined {
  const forbiddenRole = findForbiddenMembershipRole([role]);
  if (forbiddenRole !== undefined) return writeFailure(reservedMembershipRoleError(forbiddenRole));

  const elevationForbidden = findForbiddenRoleAssignment(
    inviterRoles,
    [role],
    [],
    assignableAppRolesOf(ctx.registry),
  );
  if (
    elevationForbidden !== undefined &&
    !opts.additionalAssignableRoles?.includes(elevationForbidden)
  ) {
    return writeFailure(unassignableMembershipRoleError(elevationForbidden));
  }

  if (opts.canAssignRole && !opts.canAssignRole(inviterRoles, role)) {
    return writeFailure(unassignableMembershipRoleError(role));
  }
  return undefined;
}

function isSystemAdminCaller(inviterRoles: readonly string[]): boolean {
  return access.systemAdmin.some((role) => inviterRoles.includes(role));
}

function globalRolesRequireSystemAdmin(): WriteFailure {
  return writeFailure(
    new AccessDeniedError({
      message: "only a SystemAdmin may invite with global roles",
      details: { reason: "global_roles_require_system_admin" },
    }),
  );
}

// 0 = the invitee has no membership in the tenant yet (or no account at all).
export async function currentMembershipVersion(
  db: TenantDb,
  tenantId: string,
  email: string,
): Promise<number> {
  const user = await db.global(userTable).fetchOne<{ readonly id: string }>({
    email,
    isDeleted: false,
  });
  if (!user) return 0;
  return membershipVersionOf(db, tenantId, user.id);
}

// The mail goes to an address the inviter picked and carries the operator's brand: a name like
// "Locked, see evil.example" must not become a link there. Mail programs link bare domains.
export function nameWithoutAutolinks(name: string): string {
  return name.replace(/([.:@/])(?=\S)/g, "$1\u200b");
}

// Read as the inviter: both queries only ever answer about the caller. A provisioning (system)
// caller has no user record, so its mail names the company alone.
async function readInviteSender(ctx: HandlerContext): Promise<InviteSender> {
  const [me, tenant] = await Promise.all([
    ctx.dispatch.query(UserQueries.me, {}),
    ctx.dispatch.query(TenantQueries.me, {}),
  ]);
  const inviterName = isPlainObject(me) ? me["displayName"] : undefined;
  const companyName = isPlainObject(tenant) ? tenant["name"] : undefined;
  return {
    ...(typeof inviterName === "string" &&
      inviterName !== "" && { inviterName: nameWithoutAutolinks(inviterName) }),
    ...(typeof companyName === "string" &&
      companyName !== "" && { companyName: nameWithoutAutolinks(companyName) }),
  };
}

// Same lookup the client does for the member list: the raw keys of every mounted feature,
// so app roles and locale packs count.
function translatedRoleName(registry: Registry, role: string, locale: string): string | undefined {
  const key = inviteRoleNameKey(role);
  const language = locale.split("-")[0] ?? locale;
  for (const feature of [...registry.features.values()].reverse()) {
    const text = feature.translations?.[key]?.[language];
    if (typeof text === "string") return text;
  }
  return undefined;
}

async function issueInvitation(
  opts: InviteCreateOptions,
  ttlSeconds: number,
  request: InviteIssueRequest,
  inviter: SessionUser,
  ctx: HandlerContext,
  refuseAccepted = false,
): Promise<WriteResult<InviteCreateData>> {
  if (!ctx.services.redis) {
    return writeFailure(
      new InternalError({ message: "invite-create requires ctx.services.redis for token store" }),
    );
  }

  const email = request.email.toLowerCase();
  const tenantId = inviter.tenantId;
  const issuedAt = Temporal.Now.instant();
  const expiresAt = issuedAt.add({ seconds: ttlSeconds });

  // The unique index allows one row per (tenantId, email). Whatever its
  // status, a re-invite resets it to pending with a fresh token.
  const existing = await ctx.db.fetchOne(tenantInvitationsTable, { tenantId, email });
  const membershipVersion = await currentMembershipVersion(ctx.db, tenantId, email);

  let invitationId: string;
  if (existing) {
    // Provisioning callers (waitlist) must not flip an accepted invite back to
    // pending: that would let them cancel a live membership's invitation.
    // The tenant-admin path keeps resetting because re-inviting a member is
    // how roles get re-assigned.
    if (refuseAccepted && existing["status"] === INVITATION_STATUS.accepted) {
      return inviteAlreadyAccepted();
    }
    invitationId = existing["id"] as string; // @cast-boundary db-row
    const existingVersion = existing["version"] as number; // @cast-boundary db-row
    // At most one live invite token per invitation: invalidate
    // whatever's there before minting the new one.
    await invalidateExistingInviteToken(ctx.services.redis, invitationId);

    const updateResult = await executor.update(
      {
        id: invitationId,
        version: existingVersion,
        changes: {
          role: request.role,
          // Always written, also as []: a tenant-admin resend must drop
          // global roles a previous system invite put on this row.
          globalRoles: [...request.globalRoles],
          status: INVITATION_STATUS.pending,
          invitedBy: inviter.id,
          membershipVersion,
          expiresAt,
          // A resend without a name keeps the one the row already carries.
          ...(request.name !== undefined && { inviteeName: request.name }),
        },
      },
      inviter,
      ctx.db,
    );
    if (!updateResult.isSuccess) return updateResult;
  } else {
    const createResult = await executor.create(
      {
        email,
        role: request.role,
        globalRoles: [...request.globalRoles],
        status: INVITATION_STATUS.pending,
        invitedBy: inviter.id,
        membershipVersion,
        expiresAt,
        ...(request.name !== undefined && { inviteeName: request.name }),
      },
      inviter,
      ctx.db,
    );
    if (!createResult.isSuccess) return createResult;
    invitationId = (createResult.data as { id: string }).id; // @cast-boundary engine-payload
  }

  const token = generateToken();
  await storeInviteToken(ctx.services.redis, { invitationId, token, ttlSeconds });

  const locale = request.locale ?? resolveHandlerMailLocale(ctx, opts.locale);
  const sender = await readInviteSender(ctx);

  await dispatchMagicLinkMail(
    ctx.notify,
    {
      handlerName: "invite-create",
      notificationType: AuthMailNotificationTypes.invite,
      fallbackAppName: "Workspace",
    },
    {
      email,
      appUrl: opts.appUrl,
      token,
      expiresAt: expiresAt.toString(),
      issuedAt: issuedAt.toString(),
      timeZone: ctx.tz.user,
      role: request.role,
      roleName: (mailLocale) => translatedRoleName(ctx.registry, request.role, mailLocale),
      ...sender,
      ...(opts.appName !== undefined && { appName: opts.appName }),
      locale,
    },
  );

  return {
    isSuccess: true,
    data: {
      kind: "invite-created",
      invitationId,
      tenantId,
      email,
      role: request.role,
      globalRoles: request.globalRoles,
      expiresAt: expiresAt.toString(),
    },
  };
}

function assertAppDefinedAdditionalRoles(opts: InviteCreateOptions): void {
  const rankedRole = findRankedRole(opts.additionalAssignableRoles ?? []);
  if (rankedRole !== undefined) {
    throw new Error(
      `[auth-email-password] invite.additionalAssignableRoles must list app-defined roles only; "${rankedRole}" is a framework-ranked role`,
    );
  }
}

export function createInviteCreateHandler(opts: InviteCreateOptions) {
  assertAppDefinedAdditionalRoles(opts);
  const ttlSeconds = (opts.tokenTtlMinutes ?? AUTH_INVITE_DEFAULT_TTL_MINUTES) * 60;

  return defineWriteHandler<"invite-create", typeof InviteCreateSchema, InviteCreateData>({
    name: "invite-create",
    schema: InviteCreateSchema,
    access: { roles: access.admin },
    rateLimit: INVITE_CREATE_TENANT_RATE_LIMIT,
    // A cost books the tenant bucket after the access check instead of before it, so a member without
    // the right to invite cannot use up the tenant's invitations with rejected calls.
    rateLimitCost: () => 1,
    additionalRateLimits: [INVITE_CREATE_RECIPIENT_RATE_LIMIT],
    agent: { expose: false },
    description:
      "Invites an email address into the caller's tenant with a chosen membership role, creating or reusing the invitation and mailing the invitee a fresh accept link; re-inviting the same address invalidates the previous link.",
    handler: async (event, ctx) => {
      const roleRejection = checkAssignableInviteRole(
        opts,
        event.user.roles,
        event.payload.role,
        ctx,
      );
      if (roleRejection) return roleRejection;
      if (event.payload.globalRoles.length > 0 && !isSystemAdminCaller(event.user.roles)) {
        return globalRolesRequireSystemAdmin();
      }
      return issueInvitation(
        opts,
        ttlSeconds,
        {
          email: event.payload.email,
          role: event.payload.role,
          globalRoles: event.payload.globalRoles,
          name: event.payload.name,
        },
        event.user,
        ctx,
      );
    },
  });
}

const SystemInviteCreateSchema = z.object({
  email: z.email(),
  role: z.string().min(1).max(50),
  globalRoles: GlobalRolesSchema,
  // Preferred over the request locale: provisioning callers know the invitee's language.
  locale: z.string().max(35).refine(isValidLocaleTag, "invalid locale tag").optional(),
});

// System-only sibling of invite-create for provisioning: no session mint path
// yields the "system" role (users.roles only accepts GLOBAL_ROLE_OPTIONS), so
// only in-process callers dispatching as createSystemUser (runBootstrap) get
// here. invite-create carries global roles too, but only for a SystemAdmin.
export function createSystemInviteCreateHandler(opts: InviteCreateOptions) {
  assertAppDefinedAdditionalRoles(opts);
  const ttlSeconds = (opts.tokenTtlMinutes ?? AUTH_INVITE_DEFAULT_TTL_MINUTES) * 60;

  return defineWriteHandler<
    "system-invite-create",
    typeof SystemInviteCreateSchema,
    InviteCreateData
  >({
    name: "system-invite-create",
    schema: SystemInviteCreateSchema,
    access: { roles: access.system },
    agent: { expose: false },
    description:
      "System-only invite into the dispatching tenant that may additionally carry global roles, which the invitee receives only when accepting; used by provisioning such as runBootstrap.",
    handler: async (event, ctx) => {
      const roleRejection = checkAssignableInviteRole(
        opts,
        event.user.roles,
        event.payload.role,
        ctx,
      );
      if (roleRejection) return roleRejection;
      return issueInvitation(opts, ttlSeconds, event.payload, event.user, ctx, true);
    },
  });
}
