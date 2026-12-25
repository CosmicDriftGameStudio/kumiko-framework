// Boot + shape assertions for the two
// declarative screen pairs (my-permissions/set-my-permission,
// permissions/set-tenant-permission). Pattern: prompt-admin.boot.test.ts
// (composeFeatures + validateBoot), real assertions on the registered
// FeatureDefinition, not just existence checks.

import { describe, expect, test } from "bun:test";
import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { validateBoot } from "@cosmicdrift/kumiko-framework/engine";
import { promptStoreFeature } from "@cosmicdrift/kumiko-prompt-store";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { rolesOf } from "@cosmicdrift/kumiko-testing/helpers";
import { createAiAgentAttachmentsFeature } from "../attachments-feature.ts";
import { ADMIN_SCREEN_ACCESS } from "../constants.ts";
import {
  buildPermissionRowAccess,
  createAiAgentFeature,
  PERMISSION_ROW_ACCESS,
  SET_PERMISSION_QN,
} from "../feature.ts";
import { AI_AGENT_I18N } from "../i18n/index.ts";
import { AI_AGENT_PERMISSION_ENTITY_NAME } from "../permission-entity.ts";
import {
  MY_PERMISSIONS_SCREEN_ID,
  PERMISSIONS_SCREEN_ID,
  SET_MY_PERMISSION_SCREEN_ID,
  SET_TENANT_PERMISSION_SCREEN_ID,
} from "../screens.ts";

const aiAgentFeature = createAiAgentFeature();

describe("ai-agent permission screens", () => {
  test("boot validates with the permission screens mounted", () => {
    const features = composeFeatures(
      [aiFoundationFeature, promptStoreFeature, createCapCounterFeature(), aiAgentFeature],
      { includeBundled: true },
    );
    expect(() => validateBoot(features)).not.toThrow();
  });

  test("my-permissions is an entityList on ai-agent-permission, reachable by User", () => {
    const screen = aiAgentFeature.screens[MY_PERMISSIONS_SCREEN_ID];
    expect(screen?.type).toBe("entityList");
    if (screen && "entity" in screen) {
      expect(screen.entity).toBe(AI_AGENT_PERMISSION_ENTITY_NAME);
    }
    expect(rolesOf(screen?.access)).toContain("User");
  });

  test("permissions is limited to TenantAdmin/SystemAdmin", () => {
    const screen = aiAgentFeature.screens[PERMISSIONS_SCREEN_ID];
    expect(screen?.type).toBe("entityList");
    expect(rolesOf(screen?.access)).toEqual(["TenantAdmin", "SystemAdmin"]);
  });

  test("the edit row action on my-permissions keeps tenant rows read-only", () => {
    const screen = aiAgentFeature.screens[MY_PERMISSIONS_SCREEN_ID];
    if (screen && "rowActions" in screen) {
      const edit = screen.rowActions?.find((action) => action.id === "edit");
      expect(edit).toMatchObject({ visible: { field: "scope", ne: "tenant" } });
    } else {
      throw new Error("my-permissions screen has no rowActions");
    }
  });

  test("the edit row action on permissions only targets tenant-wide rows", () => {
    const screen = aiAgentFeature.screens[PERMISSIONS_SCREEN_ID];
    if (screen && "rowActions" in screen) {
      const edit = screen.rowActions?.find((action) => action.id === "edit");
      expect(edit).toMatchObject({ visible: { field: "scope", eq: "tenant" } });
    } else {
      throw new Error("permissions screen has no rowActions");
    }
  });

  test("every select option on the actionForm screens has a <=14 char label in de and en", () => {
    const formScreens = [
      aiAgentFeature.screens[SET_MY_PERMISSION_SCREEN_ID],
      aiAgentFeature.screens[SET_TENANT_PERMISSION_SCREEN_ID],
    ];
    let checkedOptions = 0;
    for (const screen of formScreens) {
      if (!screen || !("fields" in screen)) {
        throw new Error("expected an actionForm screen with fields");
      }
      for (const [fieldName, field] of Object.entries(screen.fields)) {
        if (field.type !== "select") continue;
        for (const value of field.options) {
          const key = `ai-agent:entity:__action-form__:field:${fieldName}:option:${value}`;
          const label = AI_AGENT_I18N[key];
          if (!label) throw new Error(`missing i18n key ${key}`);
          expect(label.de.length).toBeLessThanOrEqual(14);
          expect(label.en.length).toBeLessThanOrEqual(14);
          checkedOptions += 1;
        }
      }
    }
    expect(checkedOptions).toBeGreaterThan(0);
  });

  test("PERMISSION_ROW_ACCESS covers every role admitted onto the permissions screen", () => {
    expect(Object.keys(PERMISSION_ROW_ACCESS)).toEqual(
      expect.arrayContaining([...ADMIN_SCREEN_ACCESS.roles]),
    );
  });

  test("with additionalCallerRoles every role on the caller screens has a permission row-access entry", () => {
    const widened = createAiAgentFeature({ additionalCallerRoles: ["Editor"] });
    const callerScreens = [MY_PERMISSIONS_SCREEN_ID, SET_MY_PERMISSION_SCREEN_ID].map(
      (id) => widened.screens[id],
    );
    for (const screen of callerScreens) {
      const roles = rolesOf(screen?.access);
      expect(roles).toContain("Editor");
      const rowAccess = buildPermissionRowAccess(roles);
      expect(Object.keys(rowAccess).sort()).toEqual([...roles].sort());
    }
    expect(rolesOf(widened.screens[PERMISSIONS_SCREEN_ID]?.access)).toEqual([
      "TenantAdmin",
      "SystemAdmin",
    ]);
  });

  test("the attachments feature admits the additional caller roles on attach", () => {
    const attach = (roles?: readonly string[]) =>
      createAiAgentAttachmentsFeature(roles ? { additionalCallerRoles: roles } : {}).writeHandlers[
        "attach"
      ];
    expect(rolesOf(attach(["Editor"])?.access)).toContain("Editor");
    expect(rolesOf(attach()?.access)).not.toContain("Editor");
  });

  test("both actionForms submit against set-permission, not a generic entity write", () => {
    const myForm = aiAgentFeature.screens[SET_MY_PERMISSION_SCREEN_ID];
    const tenantForm = aiAgentFeature.screens[SET_TENANT_PERMISSION_SCREEN_ID];
    expect(myForm?.type).toBe("actionForm");
    expect(tenantForm?.type).toBe("actionForm");
    if (myForm && "handler" in myForm) expect(myForm.handler).toBe(SET_PERMISSION_QN);
    else throw new Error("set-my-permission is not an actionForm");
    if (tenantForm && "handler" in tenantForm) expect(tenantForm.handler).toBe(SET_PERMISSION_QN);
    else throw new Error("set-tenant-permission is not an actionForm");
  });
});
