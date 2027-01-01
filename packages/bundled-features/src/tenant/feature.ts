import {
  type AssignableAppRoles,
  access,
  assignableAppRolesFromUsages,
  bootRuleError,
  createSystemConfig,
  createTenantConfig,
  defineEntityDetailHandler,
  defineEntityListHandler,
  defineFeature,
  EXT_ASSIGNABLE_ROLE,
  type FeatureDefinition,
  i18nKey,
  type RowAction,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { TENANT_BOOT_RULES } from "./boot-rules.ts";
import { companyDataConfig } from "./company-config.ts";
import { activeTenantIdsQuery } from "./handlers/active-tenant-ids.query.ts";
import { addMemberWrite } from "./handlers/add-member.write.ts";
import { cancelInvitationWrite } from "./handlers/cancel-invitation.write.ts";
import { createConventionUpdateWrite } from "./handlers/convention-update.write.ts";
import { createWrite } from "./handlers/create.write.ts";
import { invitationsQuery } from "./handlers/invitations.query.ts";
import { listQuery } from "./handlers/list.query.ts";
import { meQuery } from "./handlers/me.query.ts";
import { createMemberDirectoryQuery } from "./handlers/member-directory.query.ts";
import { memberRoleAvailabilityQuery } from "./handlers/member-role-availability.query.ts";
import { membersQuery } from "./handlers/members.query.ts";
import { membershipsQuery } from "./handlers/memberships.query.ts";
import { removeMemberWrite } from "./handlers/remove-member.write.ts";
import { resolveUserIdsQuery } from "./handlers/resolve-user-ids.query.ts";
import { createSignOutMemberWrite } from "./handlers/sign-out-member.write.ts";
import { teamListQuery } from "./handlers/team-list.query.ts";
import { tenantDirectoryQuery } from "./handlers/tenant-directory.query.ts";
import { createDisableWrite, enableWrite } from "./handlers/toggle-enabled.write.ts";
import { createUpdateWrite } from "./handlers/update.write.ts";
import { updateMemberRolesWrite } from "./handlers/update-member-roles.write.ts";
import { TENANT_HANDLER_I18N, TENANT_I18N } from "./i18n.ts";
import { tenantInvitationEntity } from "./invitation-table.ts";
import { MEMBER_SIGNED_OUT_EVENT_SHORT, memberSignedOutSchema } from "./member-signed-out-event.ts";
import { tenantMembershipEntity } from "./membership-table.ts";
import { tenantEntity } from "./schema/tenant.ts";
import {
  createInviteCreateScreen,
  createInvitePlatformAdminScreen,
  createMemberRolesEditScreen,
  createMembersScreen,
  createMembersWithJoinLinkScreens,
  tenantEditScreen,
  tenantListScreen,
} from "./screens.ts";
import { DEFAULT_INVITE_ROLE_OPTIONS } from "./web/constants.ts";

export { tenantEntity, tenantTable } from "./schema/tenant.ts";

export type TenantFeatureOptions = {
  /** Adds the /members "invite" drawer button + its `invite-create`
   *  actionForm, bound to auth-email-password's `invite-create` write-
   *  handler. That handler only exists when the app also mounts
   *  `createAuthEmailPasswordFeature({ invite: {...} })` — the boot
   *  validator rejects the actionForm's handler QN otherwise (cross-feature
   *  handler lookup fails). Off by default: `tenant` cannot see whether an
   *  app configured that optional auth-email-password flow. */
  readonly inviteScreen?: boolean;
  /** Puts the open invite link and its waiting requests above the /members list. Set it together
   *  with createAuthJoinLinkFeature, which owns the handlers behind the panel. */
  readonly joinLink?: boolean;
  /** Roles besides the administrators that may resolve their own tenant's members to id and
   *  display name, so `user:user` columns and pickers work for them. Each must be a role the app
   *  uses elsewhere. */
  readonly additionalMemberDirectoryRoles?: readonly string[];
  /** Extra row actions appended to the /members menu. Their handlers must exist in the
   *  app (boot rejects unknown handlers); apps that mount user-data-rights opt in
   *  with user-data-rights' DATA_RIGHTS_MEMBER_ROW_ACTIONS. */
  readonly memberRowActions?: readonly RowAction[];
  /** Screen options only — the elevation guard always reads the registry. */
  readonly assignableAppRoles?: AssignableAppRoles;
  /** Tenants that tenant:write:update and tenant:write:disable reject with `tenant_protected`
   *  (e.g. the platform operator tenant). Enable stays open. */
  readonly protectedTenantIds?: readonly TenantId[];
};

export function collectAssignableAppRoles(
  features: readonly FeatureDefinition[],
): AssignableAppRoles {
  return assignableAppRolesFromUsages(
    features
      .flatMap((feature) => feature.extensionUsages)
      .filter((usage) => usage.extensionName === EXT_ASSIGNABLE_ROLE),
  );
}

// --- Feature ---

export function createTenantFeature(options?: TenantFeatureOptions): FeatureDefinition {
  const protectedTenantIds = options?.protectedTenantIds ?? [];
  const directoryRoles = options?.additionalMemberDirectoryRoles ?? [];
  return defineFeature("tenant", (r) => {
    r.describe(
      "Registers the three core multi-tenancy entities \u2014 `tenant`, `tenant-membership`, and `tenant-invitation` (DB tables `read_tenants`, `read_tenant_memberships`, and `read_tenant_invitations`) \u2014 along with write handlers for create/update/disable/enable/addMember/removeMember/updateMemberRoles and the matching queries. It also declares a set of per-tenant config keys (companyName, timezone, locale, SMTP credentials) and system-only keys (priceModel, maxUsers) via `r.config({ keys: { ... } })`. Use this feature in every multi-tenant app; membership resolution and invitation flows depend on it, and `auth-email-password` requires it.",
    );
    r.uiHints({
      displayLabel: "Multi-Tenant Core",
      category: "identity",
      recommended: true,
    });
    r.systemScope();
    r.requires({ features: ["config"] });
    r.extendsRegistrar(EXT_ASSIGNABLE_ROLE, {});
    // The elevation guards read the registry, the screens only these options: a role the
    // server accepts but the screen omits is silently stripped on the next member-roles save.
    r.bootCheck(({ features }) => {
      for (const [role, assignableFrom] of collectAssignableAppRoles(features)) {
        if (options?.assignableAppRoles?.get(role) === assignableFrom) continue;
        throw bootRuleError(TENANT_BOOT_RULES.assignableRoleMissingFromScreens, {
          message: `[tenant] assignable app role "${role}" (assignableFrom "${assignableFrom}") is declared but missing from the tenant screens' options; pass assignableAppRoles: collectAssignableAppRoles(appFeatures) to createTenantFeature.`,
        });
      }
    });
    // The handler's own access list would make any typo a "known" role, so the others have to name it.
    r.bootCheck(({ features }) => {
      const used = new Set<string>([
        ...DEFAULT_INVITE_ROLE_OPTIONS,
        ...collectAssignableAppRoles(features).keys(),
        ...features.flatMap((feature) =>
          [
            ...Object.entries(feature.writeHandlers),
            ...Object.entries(feature.queryHandlers),
          ].flatMap(([name, handler]) =>
            name !== "memberDirectory" && handler.access && "roles" in handler.access
              ? handler.access.roles
              : [],
          ),
        ),
      ]);
      for (const role of directoryRoles) {
        if (role !== "anonymous" && role !== "all" && used.has(role)) continue;
        throw bootRuleError(TENANT_BOOT_RULES.unusableMemberDirectoryRole, {
          message: `[tenant] additionalMemberDirectoryRoles names "${role}", which is anonymous or a role no handler of this app grants.`,
        });
      }
    });
    r.entity(tenantEntity);
    r.entity(tenantMembershipEntity);
    r.entity(tenantInvitationEntity);

    r.config({
      keys: {
        // Core tenant settings — tenant admins can change them; all users can read them.
        companyName: companyDataConfig("companyName"),
        companyAddress: companyDataConfig("companyAddress"),
        companyPhone: companyDataConfig("companyPhone"),
        companyEmail: companyDataConfig("companyEmail"),
        companyWebsite: companyDataConfig("companyWebsite"),
        companyRegister: companyDataConfig("companyRegister"),
        companyVatId: companyDataConfig("companyVatId"),
        companyManagement: companyDataConfig("companyManagement"),
        companyBank: companyDataConfig("companyBank"),
        companyIban: companyDataConfig("companyIban"),
        companyBic: companyDataConfig("companyBic"),
        // Curated subset of IANA time zones covering the most relevant practical cases.
        // Extend it when a real need arises.
        timezone: createTenantConfig("select", {
          default: "Europe/Berlin",
          options: [
            "UTC",
            "Europe/Berlin",
            "Europe/London",
            "Europe/Paris",
            "Europe/Madrid",
            "Europe/Rome",
            "America/New_York",
            "America/Los_Angeles",
            "America/Sao_Paulo",
            "Asia/Tokyo",
            "Asia/Singapore",
            "Australia/Sydney",
          ],
        }),
        locale: createTenantConfig("select", {
          default: "de",
          options: ["de", "en", "fr", "es"],
        }),

        // SMTP settings — only SystemAdmin (platform operator) can change them; smtpPass is
        // encrypted and readable only by SystemAdmin.
        smtpHost: createTenantConfig("text", { write: access.systemAdmin, read: access.admin }),
        smtpPass: createTenantConfig("text", {
          write: access.systemAdmin,
          read: access.systemAdmin,
          encrypted: true,
        }),

        // System settings — changeable only programmatically by SYSTEM_USER;
        // tenant admins see them as read-only.
        priceModel: createSystemConfig("select", {
          default: "basic",
          options: ["basic", "pro", "enterprise"],
        }),
        maxUsers: createSystemConfig("number", { default: 50 }),
      },
    });

    const memberSignedOut = r.defineEvent(MEMBER_SIGNED_OUT_EVENT_SHORT, memberSignedOutSchema, {
      piiFields: "none",
    });

    // Tenant CRUD
    const handlers = {
      create: r.writeHandler(createWrite),
      update: r.writeHandler(createUpdateWrite(protectedTenantIds)),
      disable: r.writeHandler(createDisableWrite(protectedTenantIds)),
      enable: r.writeHandler(enableWrite),
      addMember: r.writeHandler(addMemberWrite),
      removeMember: r.writeHandler(removeMemberWrite),
      signOutMember: r.writeHandler(createSignOutMemberWrite(memberSignedOut)),
      updateMemberRoles: r.writeHandler(updateMemberRolesWrite),
      cancelInvitation: r.writeHandler(cancelInvitationWrite),
    };

    // Queries
    const queries = {
      me: r.queryHandler(meQuery),
      list: r.queryHandler(listQuery),
      memberships: r.queryHandler(membershipsQuery),
      members: r.queryHandler(membersQuery),
      memberDirectory: r.queryHandler(createMemberDirectoryQuery(directoryRoles)),
      tenantDirectory: r.queryHandler(tenantDirectoryQuery),
      activeTenantIds: r.queryHandler(activeTenantIdsQuery),
      resolveUserIds: r.queryHandler(resolveUserIdsQuery),
      invitations: r.queryHandler(invitationsQuery),
      teamList: r.queryHandler(teamListQuery),
      memberRoleAvailability: r.queryHandler(memberRoleAvailabilityQuery),
    };

    // Entity-convention handlers for the SystemAdmin entityList/entityEdit
    // screens. The feature's original handlers predate the `<entity>:<verb>`
    // naming (they sit on tenant:query:list / tenant:write:update); entityList/
    // entityEdit resolve tenant:query:tenant:{list,detail} + tenant:write:tenant:
    // update by convention, so these are added alongside (no rename = no break
    // for existing callers). Cross-tenant because the feature is systemScope.
    r.queryHandler(
      defineEntityListHandler("tenant", tenantEntity, {
        access: { roles: ["SystemAdmin"] },
        // Duplicate of tenant:query:list for agents.
        agent: { expose: false },
      }),
    );
    r.queryHandler(
      defineEntityDetailHandler("tenant", tenantEntity, {
        access: { roles: ["SystemAdmin"] },
        description:
          "Loads a single tenant by id under the entity-convention name the generated SystemAdmin tenant-edit screen resolves.",
      }),
    );
    r.writeHandler(createConventionUpdateWrite(protectedTenantIds));
    r.screen(tenantListScreen);
    r.screen(tenantEditScreen);
    // Tenant-admin team UI: one list (active members + pending invitations,
    // §2.6), invite via a drawer-hosted actionForm, role-edit via
    // actionForm. Screen access matches handler access.admin.
    const members = createMembersScreen(options);
    const memberScreens = options?.joinLink ? createMembersWithJoinLinkScreens(members) : [members];
    for (const screen of memberScreens) r.screen(screen);
    r.screen(createMemberRolesEditScreen(options?.assignableAppRoles));
    if (options?.inviteScreen) {
      r.screen(createInviteCreateScreen(options.assignableAppRoles));
      r.screen(createInvitePlatformAdminScreen(options.assignableAppRoles));
    }
    r.nav({
      id: "members",
      label: i18nKey("tenant.nav.members"),
      icon: "users",
      screen: "tenant:screen:members",
      order: 20,
      adminArea: "tenant",
      menuGroup: "main",
    });

    r.translations({ keys: TENANT_I18N });
    r.translations({ keys: TENANT_HANDLER_I18N });

    return { handlers, queries };
  });
}
