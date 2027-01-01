import {
  AuthHandlers,
  JOIN_LINK_PANEL_COMPONENT,
} from "@cosmicdrift/kumiko-bundled-features/auth-email-password/constants";
import {
  type AssignableAppRoles,
  access,
  type EntityEditScreenDefinition,
  type EntityListScreenDefinition,
  i18nKey,
  isAssignableByRole,
  type RowAction,
  type ScreenDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { isExplainedInviteRole } from "../shared/index.ts";
import { INVITATION_GLOBAL_ROLE_OPTIONS } from "./invitation-table.ts";
import { memberRoleOptions } from "./member-role-options.ts";
import {
  DEFAULT_INVITE_ROLE_OPTIONS,
  INVITE_CREATE_SCREEN_ID,
  INVITE_PLATFORM_ADMIN_SCREEN_ID,
  MEMBER_LIST_SCREEN_ID,
  MEMBER_ROLES_EDIT_SCREEN_ID,
  MEMBERS_SCREEN_ID,
  TenantHandlers,
  TenantQueries,
} from "./web/constants.ts";

// Cross-tenant SystemAdmin platform view of the tenants themselves. The tenant
// feature runs with `r.systemScope()`, so the entityList returns every tenant.
// Both screens are SystemAdmin-gated and inert until an app navs them.
//
// Backed by the entity-convention handlers registered in feature.ts
// (tenant:query:tenant:{list,detail}, tenant:write:tenant:update). The legacy
// `tenant:query:list` / `tenant:write:update` handlers stay for existing
// callers — these screens bind to the entity-suffixed QNs by convention.

export const tenantListScreen: EntityListScreenDefinition = {
  id: "tenant-list",
  type: "entityList",
  entity: "tenant",
  columns: ["key", "name", "status", "isEnabled"],
  rowActions: [
    {
      kind: "navigate",
      id: "edit",
      label: i18nKey("kumiko.actions.edit"),
      screen: "tenant-edit",
      entityId: "id",
    },
  ],
  defaultSort: { field: "key", dir: "asc" },
  searchable: true,
  access: { roles: ["SystemAdmin"] },
  // Inert until an app navs it (see file header) — no nav area to resolve
  // in isolation.
  dormant: true,
};

export const tenantEditScreen: EntityEditScreenDefinition = {
  id: "tenant-edit",
  type: "entityEdit",
  entity: "tenant",
  layout: {
    // `key` is the unique admin-URL slug — shown in the list, not editable here.
    sections: [{ columns: 2, fields: ["name", "isEnabled"] }],
  },
  // No raw tenant creation (onboarding owns membership/owner setup) and no
  // hard delete (no tenant:write:tenant:delete — disable via isEnabled instead).
  allowCreate: false,
  allowDelete: false,
  access: { roles: ["SystemAdmin"] },
};

// App-defined roles have no sentence and show their name only: every referenced key must be translated at boot.
function roleDescriptionKeys(roles: readonly string[]): Record<string, string> {
  return Object.fromEntries(
    roles.filter(isExplainedInviteRole).map((role) => [role, `tenant.members.roleHint.${role}`]),
  );
}

// Tenant-admin team UI (§2.6 bundled-features-screen-standardisierung.md):
// one list, active members and pending invitations merged into a single
// `status` column, pendings narrowed via the `status` facet instead of a
// separate card. Backed by tenant:query:team:list (no role-edit — that
// stays on updateMemberRoles, SystemAdmin-only, see feature.ts).
//
// `inviteScreen` gates the toolbar's "invite" drawer button: it targets
// `inviteCreateScreen`, whose write-handler is owned by auth-email-password
// and only registered when that feature's `invite` option is configured
// (see feature.ts's `TenantFeatureOptions`). `tenant` has no compile-time way
// to know whether an app configured that — the flag defaults to false so
// `createTenantFeature()` alone (no auth-email-password, or auth-email-password
// without `invite`) keeps booting; apps that DO configure invite opt in.
export function createMembersScreen(options?: {
  readonly inviteScreen?: boolean;
  readonly memberRowActions?: readonly RowAction[];
}): ScreenDefinition {
  return {
    id: MEMBERS_SCREEN_ID,
    type: "projectionList",
    query: TenantQueries.teamList,
    columns: [
      { field: "name", label: i18nKey("tenant.members.col.name"), cardAvatar: true },
      { field: "secondaryEmail", label: i18nKey("tenant.members.col.email") },
      {
        field: "roles",
        label: i18nKey("tenant.members.col.roles"),
        renderer: {
          format: "enumOption",
          keyPrefix: "tenant:entity:__action-form__:field:roles:option:",
        },
      },
      {
        field: "status",
        label: i18nKey("tenant.members.col.status"),
        renderer: {
          format: "enumOption",
          keyPrefix: "tenant.members.filter.status.option.",
          tones: { active: "ok", pending: "neutral" },
        },
      },
      {
        field: "createdAt",
        label: i18nKey("tenant.members.col.created"),
        renderer: { format: "date" },
        hideOnNarrow: true,
      },
      {
        field: "lastSeenAt",
        label: i18nKey("tenant.members.col.lastActivity"),
        renderer: { format: "date" },
        hideOnNarrow: true,
      },
    ],
    defaultSort: { field: "createdAt", dir: "desc" },
    searchable: true,
    facets: [
      {
        field: "status",
        type: "select",
        label: i18nKey("tenant.members.filter.status"),
        options: [
          { value: "active", label: i18nKey("tenant.members.filter.status.option.active") },
          { value: "pending", label: i18nKey("tenant.members.filter.status.option.pending") },
        ],
      },
    ],
    rowActions: [
      {
        kind: "drawer",
        id: "edit-roles",
        label: i18nKey("tenant.members.actions.editRoles"),
        screen: MEMBER_ROLES_EDIT_SCREEN_ID,
        title: i18nKey("tenant.members.roles.edit.title"),
        subtitle: "{secondaryEmail}",
        headingFields: ["name", "secondaryEmail"],
        params: { map: { userId: "userId", roles: "roles" } },
        visible: { field: "status", eq: "active" },
      },
      {
        kind: "writeHandler",
        id: "cancel-invitation",
        label: i18nKey("tenant.members.cancel"),
        handler: TenantHandlers.cancelInvitation,
        payload: { map: { invitationId: "id" } },
        confirm: i18nKey("tenant.members.cancel.confirm"),
        style: "danger",
        visible: { field: "status", eq: "pending" },
      },
      {
        kind: "writeHandler",
        id: "sign-out-member",
        label: i18nKey("tenant.members.actions.signOut"),
        handler: TenantHandlers.signOutMember,
        payload: { map: { userId: "userId" } },
        confirm: {
          key: i18nKey("tenant.members.actions.signOut.confirm"),
          params: { name: "name" },
        },
        icon: "log-out",
        visible: { field: "status", eq: "active" },
      },
      {
        kind: "writeHandler",
        id: "remove-member",
        label: i18nKey("tenant.members.actions.remove"),
        handler: TenantHandlers.removeMember,
        // tenantId: remove-member demands it from a SystemAdmin, who may act across tenants.
        payload: { map: { userId: "userId", tenantId: "tenantId" } },
        confirm: {
          key: i18nKey("tenant.members.actions.remove.confirm"),
          params: { name: "name" },
        },
        style: "danger",
        visible: { field: "status", eq: "active" },
      },
      ...(options?.memberRowActions ?? []),
    ],
    ...(options?.inviteScreen && {
      toolbarActions: [
        {
          kind: "drawer",
          id: "invite",
          label: i18nKey("tenant.members.invite.title"),
          screen: INVITE_CREATE_SCREEN_ID,
          style: "primary",
        },
        // The target screen is SystemAdmin-gated, so the schema projection drops this button for everyone else.
        {
          kind: "drawer",
          id: "invite-platform-admin",
          label: i18nKey("tenant.members.invite.platformAdmin.title"),
          screen: INVITE_PLATFORM_ADMIN_SCREEN_ID,
          style: "secondary",
        },
      ],
    }),
    access: { roles: access.admin },
  } satisfies ScreenDefinition;
}

// With the open invite link, /members is the link panel above the same list.
export function createMembersWithJoinLinkScreens(members: ScreenDefinition): ScreenDefinition[] {
  return [
    { ...members, id: MEMBER_LIST_SCREEN_ID },
    {
      id: MEMBERS_SCREEN_ID,
      type: "dashboard",
      showTitle: true,
      showUpdatedAt: false,
      panels: [
        {
          kind: "custom",
          id: "join-link",
          component: {
            react: { __component: JOIN_LINK_PANEL_COMPONENT },
            native: { hint: "tenant.members.joinLink.webOnly" },
          },
        },
        { kind: "screen", id: "list", screen: MEMBER_LIST_SCREEN_ID, chromeless: true },
      ],
      access: { roles: access.admin },
    },
  ];
}

// Drawer target for membersScreen's "invite" toolbar action — kind:"drawer"
// only resolves same-feature actionForm screens, so this lives here even
// though its handler is owned by auth-email-password. Not `r.nav()`'d: the
// only entry point is the drawer button on /members. Only registered by
// feature.ts when `TenantFeatureOptions.inviteScreen` is set — see
// createMembersScreen's doc comment above for why.
export function createInviteCreateScreen(assignableAppRoles: AssignableAppRoles = new Map()) {
  // Admin sees this screen too, so only app roles Admin may grant are offered.
  const appRoleOptions = [...assignableAppRoles]
    .filter(([, assignableFrom]) => isAssignableByRole(assignableFrom, "Admin"))
    .map(([role]) => role);
  return {
    id: INVITE_CREATE_SCREEN_ID,
    type: "actionForm",
    handler: AuthHandlers.inviteCreate,
    fields: {
      email: { type: "text", required: true, format: "email" },
      role: {
        type: "select",
        options: [...DEFAULT_INVITE_ROLE_OPTIONS, ...appRoleOptions],
        required: true,
        display: "radio",
        optionDescriptions: roleDescriptionKeys(DEFAULT_INVITE_ROLE_OPTIONS),
      },
    },
    layout: {
      sections: [{ fields: ["email", "role"] }],
    },
    summary: { title: i18nKey("tenant.members.invite.next") },
    submitLabel: i18nKey("tenant.members.invite.submit"),
    access: { roles: access.admin },
  } satisfies ScreenDefinition;
}

export const inviteCreateScreen = createInviteCreateScreen();

// SystemAdmin-only drawer: the same invite-create handler, plus the global role the invitee receives on accepting.
export function createInvitePlatformAdminScreen(
  assignableAppRoles: AssignableAppRoles = new Map(),
) {
  const inviteScreen = createInviteCreateScreen(assignableAppRoles);
  return {
    id: INVITE_PLATFORM_ADMIN_SCREEN_ID,
    type: "actionForm",
    handler: AuthHandlers.inviteCreate,
    fields: {
      ...inviteScreen.fields,
      globalRoles: { type: "multiSelect", options: INVITATION_GLOBAL_ROLE_OPTIONS, required: true },
    },
    layout: {
      sections: [{ fields: ["email", "role", "globalRoles"] }],
    },
    submitLabel: i18nKey("tenant.members.invite.platformAdmin.submit"),
    access: { roles: access.systemAdmin },
  } satisfies ScreenDefinition;
}

export function createMemberRolesEditScreen(assignableAppRoles: AssignableAppRoles = new Map()) {
  const roleOptions = memberRoleOptions(assignableAppRoles);
  return {
    id: MEMBER_ROLES_EDIT_SCREEN_ID,
    type: "actionForm",
    handler: TenantHandlers.updateMemberRoles,
    redirect: MEMBERS_SCREEN_ID,
    cancelTarget: MEMBERS_SCREEN_ID,
    fields: {
      userId: { type: "text", required: true },
      // Prefilled with the member's current roles, so the static options must
      // represent every rank (DEFAULT_INVITE_ROLE_OPTIONS omits TenantAdmin and
      // would silently strip it on submit); the availability query hides what the
      // caller may not assign. Enforcement stays server-side via
      // findForbiddenRoleAssignment (update-member-roles.write.ts).
      roles: {
        type: "multiSelect",
        options: roleOptions,
        display: "checkboxes",
        columns: 1,
        optionsAvailabilityQuery: TenantQueries.memberRoleAvailability,
        required: true,
      },
    },
    layout: {
      // userId comes prefilled from the row and is only there to be submitted.
      sections: [
        {
          fields: [
            { field: "userId", visible: false },
            { field: "roles", optionDescriptions: roleDescriptionKeys(roleOptions) },
          ],
        },
      ],
    },
    submitLabel: i18nKey("tenant.members.roles.edit.submit"),
    access: { roles: access.admin },
  } satisfies ScreenDefinition;
}

export const memberRolesEditScreen = createMemberRolesEditScreen();
