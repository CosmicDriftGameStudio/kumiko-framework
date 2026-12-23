import { describe, expect, test } from "bun:test";
import {
  access,
  type ConfigKeyDefinition,
  ConfigScopes,
  createSystemConfig,
  createTenantConfig,
  createUserConfig,
  type Registry,
  type SessionUser,
  SYSTEM_ROLE,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { prepareConfigWrite, validateBounds } from "../../write-helpers.ts";

// Minimal Registry stub — only getConfigKey is exercised by prepareConfigWrite.
function registryStub(keys: Record<string, unknown>): Registry {
  return {
    getConfigKey: (name: string) => keys[name] as never,
    // biome-ignore lint/suspicious/noExplicitAny: the other Registry methods aren't touched by prepareConfigWrite — cast documents the intent.
  } as any;
}

// Minimal user shape — prepareConfigWrite reads roles / tenantId / id.
function userStub(
  roles: readonly string[],
  tenantId = "tenant-1" as TenantId,
  id = "user-1",
): SessionUser {
  return { id, tenantId, roles } as SessionUser;
}

// Built via the public factory (same path a feature-dev takes in r.config).
const TENANT_KEY_DEF = createTenantConfig("text", { write: access.roles("Admin") });
const SYSTEM_ONLY_KEY = createTenantConfig("text", { write: access.system });
// "system" in the write-set means machine-OR-operator, not machine-only.
const PRIVILEGED_KEY = createSystemConfig("boolean", { write: access.privileged });
const ADMIN_TENANT_KEY = createTenantConfig("text", { write: access.admin });
// A tenant self-service key that provisioning must ALSO set via ctx.systemWriteAs.
const PROVISIONABLE_KEY = createTenantConfig("text", { write: access.withSystem(access.admin) });
const KEY = "ns:config:foo";

function prepare(keyDef: unknown, user: SessionUser, scope?: "system" | "user") {
  return prepareConfigWrite({
    registry: registryStub({ [KEY]: keyDef }),
    user,
    key: KEY,
    ...(scope && { scope }),
  });
}

function failureOf(result: ReturnType<typeof prepareConfigWrite>) {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error("unreachable");
  return result.failure;
}

function acceptedOf(result: ReturnType<typeof prepareConfigWrite>) {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error("unreachable");
  return result;
}

describe("prepareConfigWrite", () => {
  test("returns NotFound failure when the key is not registered", () => {
    const failure = failureOf(
      prepareConfigWrite({
        registry: registryStub({}),
        user: userStub(["Admin"]),
        key: "unknown:key",
      }),
    );
    expect(failure.isSuccess).toBe(false);
    expect(failure.error.code).toBe("not_found");
    expect(failure.error.i18nKey).toBe("config.errors.unknownKey");
  });

  test("returns AccessDenied when the user's roles do not include the key's write roles", () => {
    const failure = failureOf(prepare(TENANT_KEY_DEF, userStub(["ReadOnly"])));
    expect(failure.error.code).toBe("access_denied");
  });

  // "Admin + Billing": role aggregation must not loosen the system-only gate.
  test.each([[["SystemAdmin"]], [["Admin", "Billing"]]])(
    "system-only key stays blocked (system-only) for roles %p",
    (roles) => {
      const failure = failureOf(prepare(SYSTEM_ONLY_KEY, userStub(roles)));
      expect(failure.error.i18nKey).toBe("config.errors.systemOnly");
    },
  );

  // The handler is the only write path, so jobs and seeds need SYSTEM_ROLE to flow through.
  test("system-only key is writable by a caller that actually carries SYSTEM_ROLE", () => {
    const result = acceptedOf(prepare(SYSTEM_ONLY_KEY, userStub([SYSTEM_ROLE])));
    expect<unknown>(result.keyDef).toBe(SYSTEM_ONLY_KEY);
  });

  test("privileged key (system + SystemAdmin) is writable by a human SystemAdmin", () => {
    const user = userStub(["SystemAdmin"], SYSTEM_TENANT_ID, "sysadmin-1");
    const result = acceptedOf(prepare(PRIVILEGED_KEY, user, ConfigScopes.system));
    expect<unknown>(result.keyDef).toBe(PRIVILEGED_KEY);
  });

  // The human half of `privileged` is SystemAdmin only, and the key has a human writer,
  // so the error is the generic denial rather than systemOnly.
  test("privileged key stays blocked for a non-SystemAdmin human (generic denied, not system-only)", () => {
    const failure = failureOf(prepare(PRIVILEGED_KEY, userStub(["Admin"]), ConfigScopes.system));
    expect(failure.error.code).toBe("access_denied");
    expect(failure.error.i18nKey).not.toBe("config.errors.systemOnly");
  });

  test("ok-path falls back to the key's declared scope when no scope is passed", () => {
    const result = acceptedOf(prepare(TENANT_KEY_DEF, userStub(["Admin"])));
    expect(result.scope).toBe(ConfigScopes.tenant);
    expect(result.tenantId).toBe("tenant-1");
    expect(result.userId).toBeNull();
    expect(result.keyDef).toBe(TENANT_KEY_DEF);
  });

  test("ok-path: scope=system maps tenantId to SYSTEM_TENANT_ID, userId to null", () => {
    // Default system-scope write role is "system" (programmatic-only), so override to admin.
    const systemKey = createSystemConfig("text", { write: access.admin });
    const result = acceptedOf(prepare(systemKey, userStub(["SystemAdmin"]), ConfigScopes.system));
    expect(result.tenantId).toBe(SYSTEM_TENANT_ID);
    expect(result.userId).toBeNull();
  });

  test("ok-path: scope=user maps both tenantId and userId from the caller", () => {
    const user = userStub(["Admin"], "t-99" as TenantId, "u-99");
    const result = acceptedOf(prepare(createUserConfig("text"), user, ConfigScopes.user));
    expect(result.tenantId).toBe("t-99");
    expect(result.userId).toBe("u-99");
  });

  test("TenantAdmin cannot write tenant-scoped key at system scope (platform default row)", () => {
    const user = userStub(["TenantAdmin"]);
    const failure = failureOf(prepare(ADMIN_TENANT_KEY, user, ConfigScopes.system));
    expect(failure.error.code).toBe("access_denied");
    expect(failure.error.i18nKey).toBe("config.errors.systemScopeWriteDenied");
  });

  test("SystemAdmin can write tenant-scoped key at system scope", () => {
    const user = userStub(["SystemAdmin"], SYSTEM_TENANT_ID, "sys-1");
    const result = acceptedOf(prepare(ADMIN_TENANT_KEY, user, ConfigScopes.system));
    expect(result.scope).toBe(ConfigScopes.system);
  });

  // access.withSystem(admin) adds SYSTEM_ROLE without collapsing the key to system-only.
  describe("access.withSystem (provisionable tenant key)", () => {
    test("the system actor (systemWriteAs roles) may provision it", () => {
      const result = acceptedOf(prepare(PROVISIONABLE_KEY, userStub([SYSTEM_ROLE])));
      expect<unknown>(result.keyDef).toBe(PROVISIONABLE_KEY);
    });

    test("a tenant admin still self-services it (NOT collapsed to system-only)", () => {
      const result = acceptedOf(prepare(PROVISIONABLE_KEY, userStub(["TenantAdmin"])));
      expect(result.scope).toBe(ConfigScopes.tenant);
    });

    test("an unrelated role is still denied (generic, not system-only)", () => {
      const failure = failureOf(prepare(PROVISIONABLE_KEY, userStub(["ReadOnly"])));
      expect(failure.error.code).toBe("access_denied");
      expect(failure.error.i18nKey).not.toBe("config.errors.systemOnly");
    });
  });
});

describe("access.withSystem", () => {
  test.each([
    ["the admin roles", access.admin, ["TenantAdmin", "Admin", "SystemAdmin"]],
    ["custom roles (studio's own lists)", access.roles("Editor", "Owner"), ["Editor", "Owner"]],
  ])("prepends SYSTEM_ROLE and preserves %s", (_name, composed, preserved) => {
    expect(access.withSystem(composed)).toEqual([SYSTEM_ROLE, ...preserved]);
  });
});

describe("validateBounds", () => {
  const numberKey = createTenantConfig("number", { default: 10, bounds: { min: 1, max: 100 } });

  test.each([50, 1, 100])("returns null for %d, inside the bounds (ends included)", (value) => {
    expect(validateBounds(value, numberKey)).toBeNull();
  });

  test.each([0, 101])("returns out_of_bounds error for %d", (value) => {
    const err = validateBounds(value, numberKey);
    expect(err).not.toBeNull();
    expect(err?.code).toBe("validation_error");
    const details = err?.details as { fields: Array<{ code: string; params: unknown }> };
    expect(details.fields[0]?.code).toBe("out_of_bounds");
    expect(details.fields[0]?.params).toMatchObject({ value, min: 1, max: 100 });
  });

  test.each<[string, ConfigKeyDefinition["bounds"], number, number]>([
    ["min (no max)", { min: 1 }, 9999, 0],
    ["max (no min)", { max: 100 }, -9999, 101],
  ])("honours bounds declared with only %s", (_name, bounds, allowed, rejected) => {
    const oneSided: ConfigKeyDefinition = { ...numberKey, bounds };
    expect(validateBounds(allowed, oneSided)).toBeNull();
    expect(validateBounds(rejected, oneSided)).not.toBeNull();
  });

  test("returns null for keys without bounds declared (unrestricted)", () => {
    const { bounds: _bounds, ...unrestricted } = numberKey;
    expect(validateBounds(99999, unrestricted)).toBeNull();
    expect(validateBounds(-99999, unrestricted)).toBeNull();
  });

  // Non-number values are unreachable here: validateType runs first and rejects them.
  test("returns null for non-number key types (bounds only applies to number)", () => {
    expect(validateBounds("any", createTenantConfig("text"))).toBeNull();
  });
});
