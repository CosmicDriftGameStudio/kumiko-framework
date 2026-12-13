import { describe, expect, test } from "bun:test";
import { AccessDeniedError, FrameworkReasons } from "../errors/index.ts";
import { mayOverrideTenant, tenantOverrideDenied } from "./cross-tenant.ts";
import type { SessionUser } from "./types/index.ts";

function user(roles: string[]): SessionUser {
  return { id: "u", tenantId: "t1" as SessionUser["tenantId"], roles };
}

describe("tenantOverrideDenied", () => {
  test("allows a payload without tenantIdOverride", () => {
    expect(tenantOverrideDenied(user(["TenantAdmin"]), { slug: "a" })).toBeUndefined();
    expect(
      tenantOverrideDenied(user(["TenantAdmin"]), { tenantIdOverride: undefined }),
    ).toBeUndefined();
    expect(tenantOverrideDenied(user(["TenantAdmin"]), undefined)).toBeUndefined();
  });

  test("allows a SystemAdmin to target another tenant", () => {
    expect(
      tenantOverrideDenied(user(["SystemAdmin"]), { tenantIdOverride: "other-tenant" }),
    ).toBeUndefined();
  });

  test("denies a TenantAdmin targeting another tenant", () => {
    const denied = tenantOverrideDenied(user(["TenantAdmin"]), { tenantIdOverride: "other" });
    expect(denied).toBeInstanceOf(AccessDeniedError);
    expect(denied?.code).toBe("access_denied");
    expect(denied?.details).toEqual({ reason: FrameworkReasons.tenantOverrideRequiresSystemAdmin });
  });

  test("denies an Admin too — only SystemAdmin clears the override", () => {
    expect(
      tenantOverrideDenied(user(["Admin", "TenantAdmin"]), { tenantIdOverride: "other" }),
    ).toBeInstanceOf(AccessDeniedError);
  });
});

describe("mayOverrideTenant", () => {
  test("is true for SystemAdmin only", () => {
    expect(mayOverrideTenant(user(["SystemAdmin"]))).toBe(true);
    expect(mayOverrideTenant(user(["TenantAdmin", "Admin"]))).toBe(false);
  });
});

describe("token sessions", () => {
  const tokenSystemAdmin: SessionUser = {
    ...user(["SystemAdmin"]),
    pat: { tokenId: "tok", scopes: [], allowedQns: [] },
  };

  test("a SystemAdmin token may not override the tenant", () => {
    expect(mayOverrideTenant(tokenSystemAdmin)).toBe(false);
    const denied = tenantOverrideDenied(tokenSystemAdmin, { tenantIdOverride: "other" });
    expect(denied?.details).toEqual({ reason: FrameworkReasons.tokenSessionTenantBound });
  });

  test("a token payload without an override passes", () => {
    expect(tenantOverrideDenied(tokenSystemAdmin, { slug: "a" })).toBeUndefined();
  });
});
