import { describe, expect, test } from "bun:test";
import { validateBoot } from "@cosmicdrift/kumiko-framework/engine";
import { createFilesFeature } from "@cosmicdrift/kumiko-framework/files";
import type { ListRowAction } from "@cosmicdrift/kumiko-framework/ui-types";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import { createComplianceProfilesFeature } from "../../compliance-profiles/feature.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { createDataRetentionFeature } from "../../data-retention/feature.ts";
import { createPersonalAccessTokensFeature } from "../../personal-access-tokens/index.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { MEMBERS_SCREEN_ID } from "../../tenant/web/constants.ts";
import { createUserFeature } from "../../user/feature.ts";
import { createUserDataRightsDefaultsFeature } from "../../user-data-rights-defaults/feature.ts";
import { createUserDataRightsFeature } from "../feature.ts";
import { DATA_RIGHTS_MEMBER_ROW_ACTIONS } from "../member-row-actions.ts";
import { UserDataRightsHandlers } from "../web/constants.ts";

function userDataRightsStack() {
  return [
    createConfigFeature(),
    createUserFeature(),
    createAuthFoundationFeature(),
    createPersonalAccessTokensFeature({ scopes: {} }),
    createSessionsFeature(),
    createDataRetentionFeature(),
    createComplianceProfilesFeature(),
    createFilesFeature(),
    createUserDataRightsFeature(),
    createUserDataRightsDefaultsFeature(),
  ];
}

function memberRowActionsOf(
  tenant: ReturnType<typeof createTenantFeature>,
): readonly ListRowAction[] {
  const screen = tenant.screens[MEMBERS_SCREEN_ID];
  if (screen?.type !== "projectionList") throw new Error("expected projectionList");
  return screen.rowActions ?? [];
}

const writeHandlerOf = (action: ListRowAction | undefined): string | undefined =>
  action &&
  action.kind !== "navigate" &&
  action.kind !== "drawer" &&
  action.kind !== "clientAction" &&
  action.kind !== "download"
    ? action.handler
    : undefined;

describe("tenant members screen with data-rights row actions", () => {
  test("without memberRowActions the menu has no data-rights entries", () => {
    const ids = memberRowActionsOf(createTenantFeature()).map((a) => a.id);
    expect(ids).toEqual(["edit-roles", "cancel-invitation", "sign-out-member"]);
  });

  test("with memberRowActions the four actions follow the tenant's own, bound to the admin handlers with userId", () => {
    const actions = memberRowActionsOf(
      createTenantFeature({ memberRowActions: DATA_RIGHTS_MEMBER_ROW_ACTIONS }),
    );
    expect(actions.map((a) => a.id)).toEqual([
      "edit-roles",
      "cancel-invitation",
      "sign-out-member",
      "export-member-data",
      "restrict-member-account",
      "lift-member-restriction",
      "delete-member-account",
    ]);
    const added = actions.slice(3);
    expect(added.map(writeHandlerOf)).toEqual([
      UserDataRightsHandlers.requestExportForUser,
      UserDataRightsHandlers.restrictAccount,
      UserDataRightsHandlers.liftRestriction,
      UserDataRightsHandlers.requestDeletionForUser,
    ]);
    for (const action of added) {
      expect(action).toMatchObject({ payload: { map: { userId: "userId" } } });
      if (action.kind !== "writeHandler") throw new Error("expected writeHandler");
      expect(typeof action.confirm).toBe("string");
      expect(typeof action.confirmLabel).toBe("string");
    }
    expect(added[3]).toMatchObject({ style: "danger" });
  });

  test("visibility follows the user status on top of the active membership", () => {
    const actions = memberRowActionsOf(
      createTenantFeature({ memberRowActions: DATA_RIGHTS_MEMBER_ROW_ACTIONS }),
    ).slice(2);
    const membership = { field: "status", eq: "active" };
    const visibleOf = (id: string) => actions.find((a) => a.id === id)?.visible;
    expect(visibleOf("export-member-data")).toEqual(membership);
    expect(visibleOf("restrict-member-account")).toEqual({
      all: [membership, { field: "userStatus", eq: "active" }],
    });
    expect(visibleOf("delete-member-account")).toEqual({
      all: [membership, { field: "userStatus", eq: "active" }],
    });
    expect(visibleOf("lift-member-restriction")).toEqual({
      all: [membership, { field: "userStatus", eq: "restricted" }],
    });
  });

  test("boots next to user-data-rights, which owns the handlers", () => {
    expect(() =>
      validateBoot([
        ...userDataRightsStack(),
        createTenantFeature({ memberRowActions: DATA_RIGHTS_MEMBER_ROW_ACTIONS }),
      ]),
    ).not.toThrow();
  });

  test("fails boot without user-data-rights, naming the missing handler", () => {
    expect(() =>
      validateBoot([
        createConfigFeature(),
        createTenantFeature({ memberRowActions: DATA_RIGHTS_MEMBER_ROW_ACTIONS }),
      ]),
    ).toThrow(/request-export-for-user/);
  });
});
