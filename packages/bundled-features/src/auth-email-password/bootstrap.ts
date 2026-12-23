// Passwordless, idempotent first-run provisioning: tenants plus invitations
// (optionally carrying global roles such as SystemAdmin). Every write goes
// through the dispatcher as the system user, so hooks, events and jobs fire
// exactly as for any other writer. Nobody gets a role before accepting: the
// invitation row holds membership role + global roles until the invitee
// accepts through the regular invite-accept routes.

import {
  makeDispatchSystemWrite,
  makeDispatchWriteAs,
  type RoleDispatchArgs,
} from "@cosmicdrift/kumiko-framework/api";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import {
  ConfigScopes,
  createSystemUser,
  type Registry,
  type TenantId,
  type WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import { runInSystemRowLevelSecurityScope } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type { Dispatcher } from "@cosmicdrift/kumiko-framework/pipeline";
import type { EnvelopeCipher } from "@cosmicdrift/kumiko-framework/secrets";
import { parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import type { Redis } from "ioredis";
// kumiko-lint-ignore cross-feature-import bootstrap sets per-tenant config through the config feature's write handler
import { ConfigHandlers } from "../config/web/constants.ts";
// kumiko-lint-ignore cross-feature-import bootstrap compares against the stored config row to stay idempotent
import { configRowHoldsValue, findConfigRow } from "../config/write-helpers.ts";
// kumiko-lint-ignore cross-feature-import bootstrap provisions tenant + invitation rows owned by the tenant feature
import { INVITATION_STATUS, tenantInvitationsTable } from "../tenant/invitation-table.ts";
// kumiko-lint-ignore cross-feature-import bootstrap checks existing memberships
import { tenantMembershipsTable } from "../tenant/membership-table.ts";
// kumiko-lint-ignore cross-feature-import bootstrap checks for an existing tenant
import { tenantTable } from "../tenant/schema/tenant.ts";
// kumiko-lint-ignore cross-feature-import bootstrap provisions tenant + invitation rows owned by the tenant feature
import { TenantHandlers } from "../tenant/web/constants.ts";
// kumiko-lint-ignore cross-feature-import bootstrap skips already activated users
import { userTable } from "../user/schema/user.ts";
// kumiko-lint-ignore cross-feature-import global-role options are owned by the user feature
import type { GlobalRole } from "../user/web/constants.ts";
import { hasLiveInviteToken } from "./invite-token-store.ts";
import { AuthHandlers } from "./web/constants.ts";

export type BootstrapInvite = {
  readonly email: string;
  /** Membership role in the tenant, validated like a tenant-admin invite
   *  (reserved roles such as SystemAdmin are rejected here). */
  readonly role: string;
};

export type BootstrapSeedDeps = {
  readonly tenantId: TenantId;
  readonly db: DbConnection;
  readonly dispatchSystemWrite: ReturnType<typeof makeDispatchSystemWrite>;
  /** Writes as the system user with the given tenant roles in the seeded
   *  tenant; use it when the app gates tenant data on its own roles rather
   *  than SystemAdmin. */
  readonly dispatchWriteAs: (args: Omit<RoleDispatchArgs, "tenantId">) => Promise<WriteResult>;
};

export type BootstrapConfigValue = string | number | boolean;

export type BootstrapTenant = {
  readonly id: TenantId;
  readonly key: string;
  readonly name: string;
  /** Tenant-scope config values by qualified key (e.g.
   *  `"auth-mfa:config:required": "admins"`), written as system writes on
   *  EVERY run: config is declarative, so a rerun converges to the plan and
   *  a value that already matches is not rewritten. Unlike `seed` it also
   *  applies to tenants that already exist. */
  readonly config?: Readonly<Record<string, BootstrapConfigValue>>;
  readonly invites?: readonly BootstrapInvite[];
};

export type BootstrapSystemAdmin = {
  readonly email: string;
  /** Home tenant: login needs a membership, so the SystemAdmin is invited
   *  into this tenant with `role` and receives the global role on accept. */
  readonly tenantId: TenantId;
  readonly role: string;
};

export type BootstrapPlan = {
  readonly tenants: readonly BootstrapTenant[];
  readonly systemAdmins?: readonly BootstrapSystemAdmin[];
  /** Runs for each tenant right after this run created it. An existing
   *  tenant is never seeded again — also not when a previous run failed
   *  inside the seed (that run fails; clean up by hand). */
  readonly seed?: (deps: BootstrapSeedDeps) => Promise<void>;
};

export type BootstrapDeps = {
  readonly db: DbConnection;
  readonly redis: Redis;
  readonly dispatcher: Dispatcher;
  /** With these, a rerun can compare `encrypted`/`piiEncrypted` config keys by
   *  their decrypted value; without them such keys are rewritten on every run. */
  readonly registry?: Registry;
  readonly configCipher?: EnvelopeCipher;
};

export type BootstrapTenantOutcome = "created" | "exists";

export type BootstrapInviteOutcome =
  // fresh invitation mailed
  | "invited"
  // the previous invitation expired unused, a new link was mailed
  | "resent"
  // a still-valid invitation is pending, nothing sent
  | "pending"
  // the invitee accepted earlier or already holds the access
  | "active"
  // a tenant admin cancelled the invitation; bootstrap respects that
  | "cancelled"
  // a tenant admin re-invited the address without the planned global roles;
  // bootstrap does not override that, the operator has to decide
  | "role-mismatch";

export type BootstrapReport = {
  readonly tenants: ReadonlyArray<{
    readonly id: TenantId;
    readonly outcome: BootstrapTenantOutcome;
    readonly seeded: boolean;
    /** Qualified keys this run wrote (new or changed); empty on a no-op rerun. */
    readonly configApplied: readonly string[];
  }>;
  readonly invites: ReadonlyArray<{
    readonly tenantId: TenantId;
    readonly email: string;
    readonly globalRoles: readonly GlobalRole[];
    readonly outcome: BootstrapInviteOutcome;
  }>;
};

type PlannedInvite = {
  readonly tenantId: TenantId;
  readonly email: string;
  readonly role: string;
  readonly globalRoles: readonly GlobalRole[];
};

type InvitationRow = {
  readonly id: string;
  readonly status: string;
  readonly globalRoles: unknown;
};
type UserRow = { readonly id: string; readonly roles: unknown };

export class BootstrapPlanError extends Error {}

export class BootstrapWriteError extends Error {}

function planInvites(plan: BootstrapPlan): readonly PlannedInvite[] {
  const tenantIds = new Set(plan.tenants.map((t) => t.id));
  const adminInvites = (plan.systemAdmins ?? []).map((admin): PlannedInvite => {
    if (!tenantIds.has(admin.tenantId)) {
      throw new BootstrapPlanError(
        `systemAdmins: ${admin.email} references tenant ${admin.tenantId}, which is not in tenants`,
      );
    }
    const { tenantId, role } = admin;
    return { tenantId, email: admin.email.toLowerCase(), role, globalRoles: ["SystemAdmin"] };
  });
  const tenantInvites = plan.tenants.flatMap((tenant) =>
    (tenant.invites ?? []).map((invite): PlannedInvite => {
      const email = invite.email.toLowerCase();
      return { tenantId: tenant.id, email, role: invite.role, globalRoles: [] };
    }),
  );
  const invites = [...adminInvites, ...tenantInvites];
  // One invitation row per (tenant, email): a second entry would overwrite
  // the first one's role or global roles.
  const seen = new Set<string>();
  for (const invite of invites) {
    const key = `${invite.tenantId}\u0000${invite.email}`;
    if (seen.has(key)) {
      throw new BootstrapPlanError(
        `${invite.email} is listed twice for tenant ${invite.tenantId} (systemAdmins and tenants[].invites share one invitation per tenant)`,
      );
    }
    seen.add(key);
  }
  return invites;
}

async function ensureTenant(
  deps: BootstrapDeps,
  tenant: BootstrapTenant,
): Promise<BootstrapTenantOutcome> {
  const existing = await fetchOne(deps.db, tenantTable, { id: tenant.id });
  if (existing) return "exists";
  const result = await deps.dispatcher.write(
    TenantHandlers.create,
    { id: tenant.id, key: tenant.key, name: tenant.name },
    createSystemUser(tenant.id),
  );
  if (!result.isSuccess) {
    throw new BootstrapWriteError(
      `creating tenant ${tenant.key} (${tenant.id}) failed: ${result.error.code} — ${result.error.message}`,
    );
  }
  return "created";
}

async function isConfigAlreadySet(
  deps: BootstrapDeps,
  tenantId: TenantId,
  key: string,
  value: BootstrapConfigValue,
): Promise<boolean> {
  const existing = await findConfigRow(deps.db, key, tenantId, null);
  const keyDef = deps.registry?.getConfigKey(key);
  return configRowHoldsValue(existing, keyDef, deps.configCipher, key, JSON.stringify(value));
}

async function applyTenantConfig(
  deps: BootstrapDeps,
  tenant: BootstrapTenant,
): Promise<readonly string[]> {
  const applied: string[] = [];
  for (const [key, value] of Object.entries(tenant.config ?? {})) {
    if (await isConfigAlreadySet(deps, tenant.id, key, value)) continue;
    const result = await deps.dispatcher.write(
      ConfigHandlers.set,
      { key, value, scope: ConfigScopes.tenant },
      // SystemAdmin on top of the system role: keys with the default tenant
      // write access (admin roles) reject a bare system user, system-only keys
      // accept it.
      createSystemUser(tenant.id, ["SystemAdmin"]),
    );
    if (!result.isSuccess) {
      throw new BootstrapWriteError(
        `setting config ${key} for tenant ${tenant.id} failed: ${result.error.code} — ${result.error.message}`,
      );
    }
    applied.push(key);
  }
  return applied;
}

async function holdsInvitedAccess(deps: BootstrapDeps, invite: PlannedInvite): Promise<boolean> {
  const user = await fetchOne<UserRow>(deps.db, userTable, {
    email: invite.email,
    isDeleted: false,
  });
  if (!user) return false;
  const membership = await fetchOne(deps.db, tenantMembershipsTable, {
    userId: user.id,
    tenantId: invite.tenantId,
  });
  if (!membership) return false;
  const userGlobalRoles = parseRoles(user.roles);
  return invite.globalRoles.every((role) => userGlobalRoles.includes(role));
}

async function decideInvite(
  deps: BootstrapDeps,
  invite: PlannedInvite,
): Promise<BootstrapInviteOutcome> {
  if (await holdsInvitedAccess(deps, invite)) return "active";
  const invitation = await fetchOne<InvitationRow>(deps.db, tenantInvitationsTable, {
    tenantId: invite.tenantId,
    email: invite.email,
  });
  if (!invitation) return "invited";
  if (invitation.status === INVITATION_STATUS.cancelled) return "cancelled";
  const storedGlobalRoles = parseRoles(invitation.globalRoles);
  if (!invite.globalRoles.every((role) => storedGlobalRoles.includes(role))) {
    return "role-mismatch";
  }
  if (invitation.status === INVITATION_STATUS.accepted) return "active";
  // The plan dropped a global role (e.g. an admin moved to tenants[].invites):
  // the stored invitation would still grant it on accept, so it is re-issued.
  if (storedGlobalRoles.some((role) => !invite.globalRoles.some((planned) => planned === role))) {
    return "resent";
  }
  if (await hasLiveInviteToken(deps.redis, invitation.id)) return "pending";
  return "resent";
}

function isMailingOutcome(outcome: BootstrapInviteOutcome): boolean {
  return outcome === "invited" || outcome === "resent";
}

async function provisionTenant(
  deps: BootstrapDeps,
  plan: BootstrapPlan,
  tenant: BootstrapTenant,
): Promise<BootstrapReport["tenants"][number]> {
  const outcome = await ensureTenant(deps, tenant);
  const seeded = outcome === "created" && plan.seed !== undefined;
  if (seeded) {
    const dispatchWriteAsRoles = makeDispatchWriteAs(deps.dispatcher);
    await plan.seed?.({
      tenantId: tenant.id,
      db: deps.db,
      dispatchSystemWrite: makeDispatchSystemWrite(deps.dispatcher),
      dispatchWriteAs: (args) => dispatchWriteAsRoles({ ...args, tenantId: tenant.id }),
    });
  }
  const configApplied = await applyTenantConfig(deps, tenant);
  return { id: tenant.id, outcome, seeded, configApplied };
}

async function processInvite(
  deps: BootstrapDeps,
  invite: PlannedInvite,
): Promise<BootstrapReport["invites"][number]> {
  const { tenantId, email, role, globalRoles } = invite;
  const outcome = await decideInvite(deps, invite);
  if (isMailingOutcome(outcome)) {
    const result = await deps.dispatcher.write(
      AuthHandlers.systemInviteCreate,
      { email, role, globalRoles },
      createSystemUser(tenantId),
    );
    if (!result.isSuccess) {
      throw new BootstrapWriteError(
        `inviting ${email} into tenant ${tenantId} failed: ${result.error.code} — ${result.error.message}`,
      );
    }
  }
  return { tenantId, email, globalRoles, outcome };
}

// A one-shot operator process, not a tenant request: it looks up users, memberships and invitations across tenants.
// guard:dup-ok the single runInSystemRowLevelSecurityScope call with this entry point's own reason
export function bootstrapTenants(
  deps: BootstrapDeps,
  plan: BootstrapPlan,
): Promise<BootstrapReport> {
  return runInSystemRowLevelSecurityScope(
    "boot tenant bootstrap creates tenants and memberships before any tenant exists",
    () => bootstrapTenantsInScope(deps, plan),
  );
}

async function bootstrapTenantsInScope(
  deps: BootstrapDeps,
  plan: BootstrapPlan,
): Promise<BootstrapReport> {
  const plannedInvites = planInvites(plan);

  const tenants: Array<BootstrapReport["tenants"][number]> = [];
  for (const tenant of plan.tenants) {
    tenants.push(await provisionTenant(deps, plan, tenant));
  }

  const invites: Array<BootstrapReport["invites"][number]> = [];
  for (const invite of plannedInvites) {
    invites.push(await processInvite(deps, invite));
  }

  return { tenants, invites };
}
