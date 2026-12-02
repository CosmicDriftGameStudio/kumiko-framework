import { describe, expect, test } from "bun:test";
import { ConfigScopes } from "@cosmicdrift/kumiko-framework/engine";
import { ValidationError } from "@cosmicdrift/kumiko-framework/errors";
import type { ConfigCascadeLevel, ConfigValueSource } from "@cosmicdrift/kumiko-types/config";
import {
  isPolicyNotWeaker,
  MFA_REQUIRED_POLICIES,
  type MfaRequiredPolicy,
  onlyTightenPolicy,
} from "../config.ts";

function level(source: ConfigValueSource, value: string | undefined): ConfigCascadeLevel {
  return { label: source, value, source, isActive: false, hasValue: value !== undefined };
}

function validateTenantWrite(value: string, levels: readonly ConfigCascadeLevel[]) {
  return onlyTightenPolicy(value, {
    scope: ConfigScopes.tenant,
    readCascade: async () => ({ value: undefined, source: "missing", levels }),
  });
}

const ADMINS_DEFAULT = [
  level("tenant-row", "all"),
  level("system-row", undefined),
  level("default", "admins"),
];

describe("isPolicyNotWeaker", () => {
  test("orders the policies from optional to all", () => {
    for (const [index, candidate] of MFA_REQUIRED_POLICIES.entries()) {
      for (const [floorIndex, floor] of MFA_REQUIRED_POLICIES.entries()) {
        expect(isPolicyNotWeaker(candidate, floor)).toBe(index >= floorIndex);
      }
    }
  });
});

describe("onlyTightenPolicy", () => {
  test.each<MfaRequiredPolicy>(["admins", "all"])(
    "accepts %s on top of an admins default",
    async (value) => {
      await expect(validateTenantWrite(value, ADMINS_DEFAULT)).resolves.toBeUndefined();
    },
  );

  test.each<MfaRequiredPolicy>(["optional", "systemAdmins"])(
    "rejects %s below an admins default, even though the tenant row currently says all",
    async (value) => {
      await expect(validateTenantWrite(value, ADMINS_DEFAULT)).rejects.toBeInstanceOf(
        ValidationError,
      );
    },
  );

  test("a system value above the default raises the floor", async () => {
    const levels = [level("system-row", "all"), level("default", "optional")];
    await expect(validateTenantWrite("admins", levels)).rejects.toBeInstanceOf(ValidationError);
    await expect(validateTenantWrite("all", levels)).resolves.toBeUndefined();
  });

  test("falls back to optional when no level above the tenant holds a value", async () => {
    await expect(
      validateTenantWrite("optional", [level("tenant-row", "all")]),
    ).resolves.toBeUndefined();
  });

  test("rejects a value outside the policy list", async () => {
    await expect(validateTenantWrite("sometimes", ADMINS_DEFAULT)).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  test("does not limit system writes", async () => {
    await expect(
      onlyTightenPolicy("optional", {
        scope: ConfigScopes.system,
        readCascade: async () => ({ value: undefined, source: "missing", levels: ADMINS_DEFAULT }),
      }),
    ).resolves.toBeUndefined();
  });
});
