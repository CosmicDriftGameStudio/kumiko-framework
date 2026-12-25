import { describe, expect, test } from "bun:test";
import { setupReasonKey, setupTargetFor } from "../setup-target.ts";

describe("setupTargetFor", () => {
  test("a SystemAdmin fixes a missing key or an EU/ZDR refusal on the platform screen", () => {
    expect(setupTargetFor(["SystemAdmin"], "noKey")?.screenId).toBe("platform");
    expect(setupTargetFor(["SystemAdmin"], "euZdrBlocked")?.screenId).toBe("platform");
  });

  test("a SystemAdmin picks models on the platform standard models screen", () => {
    expect(setupTargetFor(["SystemAdmin"], "noModelSelected")?.screenId).toBe(
      "platform-standard-models",
    );
    expect(setupTargetFor(["SystemAdmin", "TenantAdmin"], undefined)?.screenId).toBe(
      "platform-standard-models",
    );
  });

  test("a TenantAdmin always goes to the tenant's standard models", () => {
    expect(setupTargetFor(["TenantAdmin"], "noKey")?.screenId).toBe("standard-models");
  });

  test("a missing key or EU/ZDR refusal on the tenant's own connection opens the connections list, for both admin roles", () => {
    for (const roles of [["TenantAdmin"], ["SystemAdmin"], ["SystemAdmin", "TenantAdmin"]]) {
      expect(setupTargetFor(roles, "noKey", false)?.screenId).toBe("connections");
      expect(setupTargetFor(roles, "euZdrBlocked", false)?.screenId).toBe("connections");
    }
  });

  test("a platform fault flagged as platform keeps the platform targets", () => {
    expect(setupTargetFor(["SystemAdmin"], "noKey", true)?.screenId).toBe("platform");
    expect(setupTargetFor(["TenantAdmin"], "noKey", true)?.screenId).toBe("standard-models");
  });

  test("a reason the connection list cannot fix keeps its target on an own connection", () => {
    expect(setupTargetFor(["TenantAdmin"], "noModelSelected", false)?.screenId).toBe(
      "standard-models",
    );
  });

  test("without any connection a missing model leads to the connections list, admins only", () => {
    for (const roles of [["TenantAdmin"], ["SystemAdmin"]]) {
      expect(setupTargetFor(roles, "noModelSelected", undefined, false)?.screenId).toBe(
        "connections",
      );
    }
    expect(setupTargetFor(["TenantAdmin"], "noModelSelected", undefined, true)?.screenId).toBe(
      "standard-models",
    );
    expect(setupTargetFor(["Member"], "noModelSelected", undefined, false)).toBeNull();
  });

  test("anyone else gets no target", () => {
    expect(setupTargetFor(["Member"], "noKey")).toBeNull();
    expect(setupTargetFor(undefined, undefined)).toBeNull();
  });
});

describe("setupReasonKey", () => {
  test("a non-SystemAdmin reads that the operator must fix platform-only reasons", () => {
    expect(setupReasonKey("noKey", false)).toBe("ai-agent:ui.setupReasonOperator.noKey");
    expect(setupReasonKey("euZdrBlocked", false)).toBe(
      "ai-agent:ui.setupReasonOperator.euZdrBlocked",
    );
  });

  test("an own connection's key or EU/ZDR fault is never worded as the operator's job", () => {
    for (const isSystemAdmin of [true, false]) {
      expect(setupReasonKey("noKey", isSystemAdmin, false)).toBe(
        "ai-agent:ui.setupReasonOwn.noKey",
      );
      expect(setupReasonKey("euZdrBlocked", isSystemAdmin, false)).toBe(
        "ai-agent:ui.setupReasonOwn.euZdrBlocked",
      );
    }
    expect(setupReasonKey("noKey", false, true)).toBe("ai-agent:ui.setupReasonOperator.noKey");
  });

  test("a SystemAdmin and every other reason get the plain text", () => {
    expect(setupReasonKey("noKey", true)).toBe("ai-agent:ui.setupReason.noKey");
    expect(setupReasonKey("noModelSelected", false)).toBe(
      "ai-agent:ui.setupReason.noModelSelected",
    );
  });
});
