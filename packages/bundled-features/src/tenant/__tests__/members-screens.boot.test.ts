import { describe, expect, test } from "bun:test";
import { access, validateBoot } from "@cosmicdrift/kumiko-framework/engine";
import { applyFormatSpec } from "@cosmicdrift/kumiko-renderer/headless";
import { rolesOf } from "@cosmicdrift/kumiko-testing/helpers";
import { AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { createTenantFeature } from "../feature.ts";
import { TENANT_I18N } from "../i18n.ts";
import {
  INVITE_CREATE_SCREEN_ID,
  MEMBER_LIST_SCREEN_ID,
  MEMBER_ROLES_EDIT_SCREEN_ID,
  MEMBERS_SCREEN_ID,
  OWNER_INVITE_ROLE_OPTIONS,
  TenantHandlers,
  TenantQueries,
} from "../web/constants.ts";

describe("tenant members screen + handler access alignment", () => {
  const features = [createConfigFeature(), createTenantFeature()];

  test("boot-validates with members screen registered (inviteScreen off by default)", () => {
    expect(() => validateBoot(features)).not.toThrow();
  });

  test("with joinLink, /members is the link panel above the same list and boot-validates", () => {
    const joined = [createConfigFeature(), createTenantFeature({ joinLink: true })];
    expect(() => validateBoot(joined)).not.toThrow();

    const tenant = createTenantFeature({ joinLink: true });
    const screen = tenant.screens[MEMBERS_SCREEN_ID];
    if (screen?.type !== "dashboard") throw new Error("expected a dashboard");
    expect(screen.panels.map((panel) => panel.kind)).toEqual(["custom", "screen"]);
    expect(screen.access).toEqual({ roles: access.admin });
    expect(tenant.screens[MEMBER_LIST_SCREEN_ID]?.type).toBe("projectionList");
  });

  // fw-2223 regression: an actionForm screen bound to an OPTIONAL
  // cross-feature handler (auth-email-password's invite-create, only
  // registered when its `invite` option is configured) must not be
  // unconditionally wired into `tenant` — apps that mount tenant with
  // auth-email-password but without `invite` would otherwise fail boot.
  // `inviteScreen` defaults to false so the test above keeps booting clean
  // with no auth-email-password mounted at all.
  test("without inviteScreen, the invite toolbar action and actionForm screen are absent", () => {
    const tenant = createTenantFeature();
    const screen = tenant.screens[MEMBERS_SCREEN_ID];
    if (screen?.type !== "projectionList")
      throw new Error("expected members screen to be projectionList");
    expect(screen.toolbarActions ?? []).toHaveLength(0);
    expect(tenant.screens[INVITE_CREATE_SCREEN_ID]).toBeUndefined();
  });

  // The opt-in path (inviteScreen: true + a real auth-email-password with
  // `invite` configured) boots and works end to end — proven in
  // tenant-security.integration.test.ts's setupTestStack, which composes the
  // full realistic stack (delivery, channel-email, template-resolver, etc.)
  // that a minimal validateBoot() here would otherwise have to duplicate.

  test("members screen is a projectionList backed by team:list, access.admin-gated", () => {
    const tenant = createTenantFeature();
    const screen = tenant.screens[MEMBERS_SCREEN_ID];
    expect(screen?.type).toBe("projectionList");
    if (screen?.type === "projectionList") {
      expect(screen.query).toBe(TenantQueries.teamList);
    }
    if (screen && "access" in screen && screen.access && "roles" in screen.access) {
      expect(screen.access.roles).toEqual(access.admin);
    }
  });

  test("status and roles read as words without any client-side cell component", () => {
    const screen = createTenantFeature().screens[MEMBERS_SCREEN_ID];
    if (screen?.type !== "projectionList")
      throw new Error("expected members screen to be projectionList");
    const translate = (key: string): string => TENANT_I18N[key]?.en ?? key;
    const shown = (field: string, value: unknown): string => {
      const column = screen.columns.find(
        (c): c is Exclude<(typeof screen.columns)[number], string> =>
          typeof c !== "string" && c.field === field,
      );
      const renderer = column?.renderer;
      if (typeof renderer !== "object" || !("format" in renderer))
        throw new Error(`expected ${field} to declare a format`);
      return applyFormatSpec({ ...renderer }, value, translate);
    };
    expect(shown("status", "active")).toBe("Active");
    expect(shown("roles", ["TenantAdmin", "SystemAdmin"])).toBe("Owner, Administration");
  });

  test.each(["createdAt", "lastSeenAt"])(
    "members screen column %s shows the date without the time of day",
    (field) => {
      const tenant = createTenantFeature();
      const screen = tenant.screens[MEMBERS_SCREEN_ID];
      if (screen?.type !== "projectionList")
        throw new Error("expected members screen to be projectionList");
      const column = screen.columns.find(
        (c): c is Exclude<(typeof screen.columns)[number], string> =>
          typeof c !== "string" && c.field === field,
      );
      expect(column?.renderer).toEqual({ format: "date" });
    },
  );

  test("cancel-invitation row action is only visible on pending rows and cancels via TenantHandlers.cancelInvitation", () => {
    const tenant = createTenantFeature();
    const screen = tenant.screens[MEMBERS_SCREEN_ID];
    if (screen?.type !== "projectionList")
      throw new Error("expected members screen to be projectionList");
    const rowAction = screen.rowActions?.find((a) => a.id === "cancel-invitation");
    if (rowAction?.kind !== "writeHandler") throw new Error("expected a writeHandler row action");
    expect(rowAction.handler).toBe(TenantHandlers.cancelInvitation);
    expect(rowAction.payload).toEqual({ map: { invitationId: "id" } });
    expect(rowAction.visible).toEqual({ field: "status", eq: "pending" });
  });

  test("remove-member sends the row's tenant, which a SystemAdmin has to name", () => {
    const screen = createTenantFeature().screens[MEMBERS_SCREEN_ID];
    if (screen?.type !== "projectionList")
      throw new Error("expected members screen to be projectionList");
    const rowAction = screen.rowActions?.find((a) => a.id === "remove-member");
    if (rowAction?.kind !== "writeHandler") throw new Error("expected a writeHandler row action");
    expect(rowAction.payload).toEqual({ map: { userId: "userId", tenantId: "tenantId" } });
  });

  test("edit-roles row action is only visible on active rows and opens member-roles-edit titled with the person", () => {
    const tenant = createTenantFeature();
    const screen = tenant.screens[MEMBERS_SCREEN_ID];
    if (screen?.type !== "projectionList")
      throw new Error("expected members screen to be projectionList");
    const rowAction = screen.rowActions?.find((a) => a.id === "edit-roles");
    if (rowAction?.kind !== "drawer") throw new Error("expected a drawer row action");
    expect(rowAction.screen).toBe(MEMBER_ROLES_EDIT_SCREEN_ID);
    expect(rowAction.params).toEqual({ map: { userId: "userId", roles: "roles" } });
    expect(rowAction.headingFields).toEqual(["name", "secondaryEmail"]);
    expect(rowAction.visible).toEqual({ field: "status", eq: "active" });
  });

  test("member-roles-edit actionForm screen is registered and bound to updateMemberRoles, access.admin-gated", () => {
    const tenant = createTenantFeature();
    const screen = tenant.screens[MEMBER_ROLES_EDIT_SCREEN_ID];
    if (screen?.type !== "actionForm")
      throw new Error("expected member-roles-edit screen to be actionForm");
    expect(screen.handler).toBe(TenantHandlers.updateMemberRoles);
    expect(screen.fields["userId"]).toEqual({ type: "text", required: true });
    const section = screen.layout.sections[0];
    if (section === undefined || !("fields" in section)) {
      throw new Error("expected member-roles-edit layout fields section");
    }
    expect(section.fields).toEqual([
      { field: "userId", visible: false },
      {
        field: "roles",
        optionDescriptions: Object.fromEntries(
          OWNER_INVITE_ROLE_OPTIONS.map((role) => [role, `tenant.members.roleHint.${role}`]),
        ),
      },
    ]);
    expect(screen.fields["roles"]).toEqual({
      type: "multiSelect",
      options: [...OWNER_INVITE_ROLE_OPTIONS],
      display: "checkboxes",
      columns: 1,
      optionsAvailabilityQuery: TenantQueries.memberRoleAvailability,
      required: true,
    });
    if (screen && "access" in screen && screen.access && "roles" in screen.access) {
      expect(rolesOf(screen.access)).toEqual([...access.admin]);
    } else {
      throw new Error("expected member-roles-edit screen to have access.roles");
    }
  });

  // The roles-edit multiSelect is prefilled with a
  // member's current roles, so it must list every rank updateMemberRoles can
  // actually assign (incl. TenantAdmin) — while the invite picker stays a
  // closed allowlist without TenantAdmin, since inviting always
  // starts a brand-new membership rather than editing an existing one.
  test("member-roles-edit options can represent every assignable rank; invite picker stays TenantAdmin-free", () => {
    const tenant = createTenantFeature({ inviteScreen: true });
    const rolesEditScreen = tenant.screens[MEMBER_ROLES_EDIT_SCREEN_ID];
    if (rolesEditScreen?.type !== "actionForm") {
      throw new Error("expected member-roles-edit screen to be actionForm");
    }
    const rolesField = rolesEditScreen.fields["roles"];
    if (rolesField?.type !== "multiSelect") {
      throw new Error("expected roles field to be multiSelect");
    }
    expect(rolesField.options).toContain("TenantAdmin");

    const inviteScreen = tenant.screens[INVITE_CREATE_SCREEN_ID];
    if (inviteScreen?.type !== "actionForm") {
      throw new Error("expected invite-create screen to be actionForm");
    }
    const roleField = inviteScreen.fields["role"];
    if (roleField?.type !== "select") {
      throw new Error("expected role field to be select");
    }
    expect(roleField.options).not.toContain("TenantAdmin");
  });

  // The generic drawer-open/submit/close/refetch mechanics for kind:"drawer"
  // toolbar actions are already covered end-to-end with a synthetic screen in
  // renderer/web's projection-list.test.tsx — this only proves OUR
  // wiring (which screen, which handler, which fields) is correct. The
  // "submit creates the invitation, list shows it afterward" behavior is
  // proven at the backend layer in tenant-security.integration.test.ts.
  test("invite toolbar action opens the same-feature invite-create actionForm, bound to AuthHandlers.inviteCreate", () => {
    const tenant = createTenantFeature({ inviteScreen: true });
    const membersScreenDef = tenant.screens[MEMBERS_SCREEN_ID];
    if (membersScreenDef?.type !== "projectionList") {
      throw new Error("expected members screen to be projectionList");
    }
    const toolbarAction = membersScreenDef.toolbarActions?.find((a) => a.id === "invite");
    if (toolbarAction?.kind !== "drawer") throw new Error("expected a drawer toolbar action");
    expect(toolbarAction.screen).toBe(INVITE_CREATE_SCREEN_ID);

    const inviteScreen = tenant.screens[INVITE_CREATE_SCREEN_ID];
    expect(inviteScreen?.type).toBe("actionForm");
    if (inviteScreen?.type === "actionForm") {
      expect(inviteScreen.handler).toBe(AuthHandlers.inviteCreate);
      expect(Object.keys(inviteScreen.fields)).toEqual(["email", "role"]);
    }
    if (
      inviteScreen &&
      "access" in inviteScreen &&
      inviteScreen.access &&
      "roles" in inviteScreen.access
    ) {
      expect(inviteScreen.access.roles).toEqual(access.admin);
    }
  });

  test("platform-admin invite drawer is SystemAdmin-only and sends globalRoles to invite-create", () => {
    const tenant = createTenantFeature({ inviteScreen: true });
    const membersScreenDef = tenant.screens[MEMBERS_SCREEN_ID];
    if (membersScreenDef?.type !== "projectionList") {
      throw new Error("expected members screen to be projectionList");
    }
    const toolbarAction = membersScreenDef.toolbarActions?.find(
      (a) => a.id === "invite-platform-admin",
    );
    if (toolbarAction?.kind !== "drawer") throw new Error("expected a drawer toolbar action");
    const screen = tenant.screens[toolbarAction.screen];
    if (screen?.type !== "actionForm") throw new Error("expected actionForm");
    expect(screen.handler).toBe(AuthHandlers.inviteCreate);
    expect(Object.keys(screen.fields)).toEqual(["email", "role", "globalRoles"]);
    expect(screen.access).toEqual({ roles: ["SystemAdmin"] });
  });

  test("an app role is offered with its name only, so no app has to translate a sentence for it", () => {
    const tenant = createTenantFeature({
      inviteScreen: true,
      assignableAppRoles: new Map([["PropertyManager", "Admin"]]),
    });
    const invite = tenant.screens[INVITE_CREATE_SCREEN_ID];
    if (invite?.type !== "actionForm") throw new Error("expected actionForm");
    const role = invite.fields["role"];
    if (role?.type !== "select") throw new Error("expected select");
    expect(role.options).toContain("PropertyManager");
    expect(Object.keys(role.optionDescriptions ?? {})).toEqual(["User", "Editor", "Admin"]);
  });

  test("members UI handlers share access.admin (screen ⊆ handler)", () => {
    const tenant = createTenantFeature();
    const adminRoles = [...access.admin];
    expect(rolesOf(tenant.queryHandlers["members"]?.access)).toEqual(adminRoles);
    expect(rolesOf(tenant.queryHandlers["invitations"]?.access)).toEqual(adminRoles);
    expect(rolesOf(tenant.queryHandlers["team:list"]?.access)).toEqual(adminRoles);
    expect(rolesOf(tenant.writeHandlers["cancel-invitation"]?.access)).toEqual(adminRoles);
    expect(rolesOf(tenant.writeHandlers["updateMemberRoles"]?.access)).toEqual([
      "system",
      ...adminRoles,
    ]);
    // invite-create lives on auth feature — checked in tenant-security.integration.test.ts
    void AuthHandlers;
    void TenantHandlers;
    void TenantQueries;
  });

  test("members nav label uses tenantClient i18n key (not feature:nav.* alias)", () => {
    const nav = createTenantFeature().navs["members"];
    expect(nav?.label).toBe("tenant.nav.members");
  });

  test("updateMemberRoles allows system and access.admin", () => {
    const tenant = createTenantFeature();
    expect(rolesOf(tenant.writeHandlers["updateMemberRoles"]?.access)).toEqual([
      "system",
      ...access.admin,
    ]);
  });
});
