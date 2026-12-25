import { describe, expect, test } from "bun:test";
import { type PermissionRule, resolveDecidingRule, resolvePermission } from "../permissions.ts";

function rule(
  handlerQn: string,
  scope: PermissionRule["scope"],
  decision: PermissionRule["decision"],
): PermissionRule {
  return { handlerQn, scope, decision };
}

describe("resolvePermission", () => {
  test("no matching rule defaults to ask", () => {
    expect(resolvePermission([], "widget:activate")).toBe("ask");
    expect(resolvePermission([rule("other:qn", "user", "always")], "widget:activate")).toBe("ask");
  });

  test("a tenant rule outranks a user rule for the same handler", () => {
    const rules = [
      rule("widget:activate", "user", "always"),
      rule("widget:activate", "tenant", "ask"),
    ];
    expect(resolvePermission(rules, "widget:activate")).toBe("ask");
  });

  test("a user rule applies when no tenant rule exists", () => {
    expect(resolvePermission([rule("widget:activate", "user", "always")], "widget:activate")).toBe(
      "always",
    );
  });

  test("a never rule beats an always rule regardless of scope", () => {
    const userAlwaysBeatenByTenantNever = [
      rule("widget:activate", "user", "always"),
      rule("widget:activate", "tenant", "never"),
    ];
    expect(resolvePermission(userAlwaysBeatenByTenantNever, "widget:activate")).toBe("never");

    const tenantAlwaysBeatenByUserNever = [
      rule("widget:activate", "tenant", "always"),
      rule("widget:activate", "user", "never"),
    ];
    expect(resolvePermission(tenantAlwaysBeatenByUserNever, "widget:activate")).toBe("never");
  });
});

describe("resolvePermission strictness", () => {
  test("a user ask rule narrows a tenant always rule", () => {
    const rules = [
      rule("widget:activate", "tenant", "always"),
      rule("widget:activate", "user", "ask"),
    ];
    expect(resolvePermission(rules, "widget:activate")).toBe("ask");
  });
});

describe("resolveDecidingRule", () => {
  const userAlways = rule("widget:activate", "user", "always");
  const tenantAlways = rule("widget:activate", "tenant", "always");

  test("a never rule wins over a tenant always rule", () => {
    const userNever = rule("widget:activate", "user", "never");
    expect(resolveDecidingRule([tenantAlways, userNever], "widget:activate")).toBe(userNever);
  });

  test("a tenant rule wins over a user rule", () => {
    expect(resolveDecidingRule([userAlways, tenantAlways], "widget:activate")).toBe(tenantAlways);
  });

  test("a user ask rule wins over a tenant always rule", () => {
    const userAsk = rule("widget:activate", "user", "ask");
    expect(resolveDecidingRule([tenantAlways, userAsk], "widget:activate")).toBe(userAsk);
  });

  test("a tenant ask rule still wins over a user always rule", () => {
    const tenantAsk = rule("widget:activate", "tenant", "ask");
    expect(resolveDecidingRule([tenantAsk, userAlways], "widget:activate")).toBe(tenantAsk);
  });

  test("a user rule decides when it is the only one", () => {
    expect(resolveDecidingRule([userAlways], "widget:activate")).toBe(userAlways);
  });

  test("no matching rule yields undefined", () => {
    expect(resolveDecidingRule([], "widget:activate")).toBeUndefined();
    expect(resolveDecidingRule([userAlways], "other:qn")).toBeUndefined();
  });
});
