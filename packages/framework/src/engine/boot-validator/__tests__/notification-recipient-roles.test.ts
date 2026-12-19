import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { ROLES } from "../../../auth/roles.ts";
import { validateBoot } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
import { BootRuleViolation, BootValidationError } from "../boot-rule.ts";
import { collectKnownRoles } from "../nav.ts";
import { validateNotificationRecipientRoles } from "../notification-recipient-roles.ts";

const roleSource = defineFeature("recipientRoleSource", (r) => {
  r.queryHandler({
    name: "catalog",
    schema: z.object({}),
    handler: async () => ({}),
    access: { roles: [ROLES.SystemAdmin, ROLES.TenantAdmin] },
  });
});

const featureWith = (roles: readonly string[]) =>
  defineFeature("recipientRoleNotices", (r) => {
    r.notification({
      name: "probe",
      catalog: {
        kind: "notice",
        category: "probe",
        channels: { email: "on" },
        timeToLiveMinutes: 60,
        recipientRoles: roles,
      },
    });
  });

const knownRoles = collectKnownRoles([roleSource]);

describe("notification recipientRoles", () => {
  test("a role no handler declares is an unknown role and the message names it", () => {
    const feature = featureWith(["TenantAdmn"]);
    try {
      validateNotificationRecipientRoles(feature, knownRoles);
      throw new Error("expected to throw");
    } catch (error) {
      if (!(error instanceof BootRuleViolation)) throw error;
      expect(error.rule.id).toBe("ownership/unknown-role");
      expect(error.message).toContain("TenantAdmn");
    }
  });

  test("a known role passes", () => {
    expect(() =>
      validateNotificationRecipientRoles(featureWith([ROLES.TenantAdmin]), knownRoles),
    ).not.toThrow();
  });

  test("validateBoot runs the check", () => {
    try {
      validateBoot([roleSource, featureWith(["TenantAdmn"])]);
      throw new Error("expected to throw");
    } catch (error) {
      if (!(error instanceof BootValidationError)) throw error;
      expect(error.violations.map((v) => v.ruleId)).toContain("ownership/unknown-role");
    }
  });
});
