import { describe, expect, test } from "bun:test";
import type { AccessRule } from "@cosmicdrift/kumiko-types/handlers";
import { createTestUser } from "../../seeding/seed-users.ts";
import { hasAccess } from "../access.ts";
import { ANY_USER } from "./_schema-fixtures.ts";

describe("hasAccess", () => {
  test.each([
    { userRoles: ["Admin"], requiredRoles: ["Admin"], expected: true },
    { userRoles: ["Admin"], requiredRoles: ["Admin", "SystemAdmin"], expected: true },
    { userRoles: ["Employee"], requiredRoles: ["Admin", "SystemAdmin"], expected: false },
    { userRoles: ["Admin", "Employee"], requiredRoles: ["Employee"], expected: true },
    { userRoles: [], requiredRoles: ["Admin"], expected: false },
    // Empty required-roles list denies everyone under default-deny.
    { userRoles: ["Admin"], requiredRoles: [], expected: false },
  ])("user $userRoles vs required $requiredRoles → $expected", (row) => {
    const user = createTestUser({ roles: row.userRoles });
    expect(hasAccess(user, { roles: row.requiredRoles })).toBe(row.expected);
  });

  // The casts simulate JSON/Designer input that doesn't match the static union.
  test.each<[string, string[], AccessRule | undefined, boolean]>([
    ["missing access rule (default-deny)", ["Employee"], undefined, false],
    ["openToAll, user with a role", ["Employee"], ANY_USER, true],
    ["openToAll, user with no roles", [], ANY_USER, true],
    [
      "malformed openToAll false",
      ["Employee"],
      { openToAll: false } as unknown as AccessRule,
      false,
    ],
    ["malformed openToAll {}", ["Employee"], { openToAll: {} } as unknown as AccessRule, false],
  ])("%s", (_name, roles, access, expected) => {
    expect(hasAccess(createTestUser({ roles }), access)).toBe(expected);
  });

  // Without the anonymous role, anySignedIn is not a public rule and widens nothing.
  test.each<[string, AccessRule, boolean]>([
    ["Hausmeister", { roles: ["anonymous"], anySignedIn: true }, true],
    ["anonymous", { roles: ["anonymous"], anySignedIn: true }, true],
    ["Hausmeister", { roles: ["Admin"], anySignedIn: true }, false],
    ["Hausmeister", { roles: ["anonymous"] }, false],
  ])("user %s vs %j → %p", (role, rule, expected) => {
    expect(hasAccess(createTestUser({ roles: [role] }), rule)).toBe(expected);
  });
});
