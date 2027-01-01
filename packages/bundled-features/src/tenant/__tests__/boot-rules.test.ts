import { describe, expect, test } from "bun:test";
import {
  BootValidationError,
  defineFeature,
  EXT_ASSIGNABLE_ROLE,
  validateBoot,
} from "@cosmicdrift/kumiko-framework/engine";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createUserFeature } from "../../user/index.ts";
import { createTenantFeature } from "../index.ts";

describe("tenant boot rules", () => {
  test("an assignable role missing from the screens violates assignable-role-missing-from-screens", () => {
    const app = defineFeature("assignable-rule-app", (r) => {
      r.requires({ features: ["tenant"] });
      r.applyExtension({ name: EXT_ASSIGNABLE_ROLE, entity: "PropertyManager" });
    });
    const error = (() => {
      try {
        validateBoot([...identityFeatures(), app]);
      } catch (thrown) {
        if (thrown instanceof BootValidationError) return thrown;
        throw thrown;
      }
      throw new Error("expected validateBoot to throw");
    })();
    expect(error.violations.map((violation) => violation.ruleId)).toEqual([
      "tenant/assignable-role-missing-from-screens",
    ]);
    expect(error.message).toContain('assignable app role "PropertyManager"');
  });

  test.each(["anonymous", "all", "Typo"])(
    "member-directory role %s violates unusable-member-directory-role",
    (role) => {
      const features = [
        createConfigFeature(),
        createUserFeature(),
        createTenantFeature({ additionalMemberDirectoryRoles: [role] }),
      ];
      expect(() => validateBoot(features)).toThrow(`names "${role}"`);
    },
  );
});
