import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import type { EscapeHatchDeclaration } from "@cosmicdrift/kumiko-types/handlers";
import * as z from "zod";
import { ROLES } from "../../../auth/roles.ts";
import { ruleIdsOf, stubQuery, stubWrite } from "../../__tests__/boot-fixtures.ts";
import { validateBoot } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
import { defineQueryHandler, defineWriteHandler } from "../../define-handler.ts";
import type { FeatureDefinition } from "../../types/index.ts";
import { validateHandlerSystemScope } from "../handler-system-scope.ts";
import { validateHttpRouteSystemDispatch } from "../http-route-system-dispatch.ts";
import { validateJobRunAs } from "../job-run-as.ts";
import { collectKnownRoles } from "../nav.ts";
import { validateNotificationRecipientRoles } from "../notification-recipient-roles.ts";
import { ruleIdOf, violationOf } from "./_access-fixtures.ts";

const roleSource = defineFeature("roleSource", (r) => {
  const access = { roles: [ROLES.SystemAdmin, ROLES.TenantAdmin] };
  r.queryHandler(stubQuery("catalog", { access, result: {} }));
});
const knownRoles = collectKnownRoles([roleSource]);

describe("job runAs", () => {
  type JobOptions = {
    readonly escapeHatch?: EscapeHatchDeclaration;
    readonly systemScope?: boolean;
  };
  const jobRunningAs = (roles: readonly string[], { systemScope, ...rest }: JobOptions = {}) =>
    defineFeature("jobs", (r) => {
      if (systemScope) r.systemScope();
      const trigger = { manual: true } as const;
      r.job({ name: "probe", trigger, runAs: { roles }, handler: async () => {}, ...rest });
    });

  test.each([[[]], [["system"]], [["anonymous"]]])("r.job rejects the roles %j", (roles) => {
    expect(ruleIdOf(() => jobRunningAs(roles))).toBe("job/run-as-invalid");
  });

  test("a role no handler declares is rejected, by validateBoot too", () => {
    const typo = jobRunningAs(["TenantAdmn"]);
    expect(ruleIdOf(() => validateJobRunAs(typo, knownRoles))).toBe("ownership/unknown-role");
    expect(ruleIdsOf(() => validateBoot([roleSource, typo]))).toContain("ownership/unknown-role");
  });

  test("SystemAdmin needs a grant or a system-scoped feature", () => {
    const ungranted = jobRunningAs([ROLES.SystemAdmin]);
    expect(ruleIdOf(() => validateJobRunAs(ungranted, knownRoles))).toBe(
      "job/run-as-system-admin-ungranted",
    );
  });

  test.each<[string, FeatureDefinition]>([
    [
      "SystemAdmin with a systemIdentity grant",
      jobRunningAs([ROLES.SystemAdmin], {
        escapeHatch: {
          reason: "test job reads the operator catalog as SystemAdmin",
          grants: ["systemIdentity"],
        },
      }),
    ],
    [
      "SystemAdmin in an r.systemScope() feature",
      jobRunningAs([ROLES.SystemAdmin], { systemScope: true }),
    ],
    ["a tenant role", jobRunningAs([ROLES.TenantAdmin])],
  ])("%s passes", (_name, feature) => {
    expect(() => validateJobRunAs(feature, knownRoles)).not.toThrow();
  });
});

describe("notification recipientRoles", () => {
  const noticeFor = (...recipientRoles: string[]) =>
    defineFeature("notices", (r) => {
      r.notification({
        name: "probe",
        catalog: {
          kind: "notice",
          category: "probe",
          channels: { email: "on" },
          timeToLiveMinutes: 60,
          recipientRoles,
        },
      });
    });

  test("a role no handler declares is rejected by name, by validateBoot too", () => {
    const typo = noticeFor("TenantAdmn");
    const violation = violationOf(() => validateNotificationRecipientRoles(typo, knownRoles));
    expect(violation.rule.id).toBe("ownership/unknown-role");
    expect(violation.message).toContain("TenantAdmn");
    expect(ruleIdsOf(() => validateBoot([roleSource, typo]))).toContain("ownership/unknown-role");
  });

  test("a known role passes", () => {
    const known = noticeFor(ROLES.TenantAdmin);
    expect(() => validateNotificationRecipientRoles(known, knownRoles)).not.toThrow();
  });
});

describe("handler systemScope marker", () => {
  const RULE_ID = "handler/system-scope-without-feature-system-scope";
  const probe = { name: "probe", schema: z.object({}), access: { roles: ["SystemAdmin"] } };
  const systemScope = true as const;
  const query = async () => ({});

  const markedQuery = (r: FeatureRegistrar) =>
    r.queryHandler(defineQueryHandler({ ...probe, systemScope, handler: query }));
  const markedWrite = (r: FeatureRegistrar) => {
    const handler = async () => ({ isSuccess: true as const, data: {} });
    r.writeHandler(defineWriteHandler({ ...probe, systemScope, handler }));
  };

  test.each([
    ["query", markedQuery],
    ["write", markedWrite],
  ])("a marked %s handler needs an r.systemScope() feature", (_kind, register) => {
    const unscoped = defineFeature("scopeProbe", (r) => void register(r));
    expect(ruleIdsOf(() => validateBoot([unscoped]))).toContain(RULE_ID);
    expect(ruleIdOf(() => validateHandlerSystemScope(unscoped))).toBe(RULE_ID);

    const scoped = defineFeature("scopeProbe", (r) => {
      r.systemScope();
      register(r);
    });
    expect(() => validateBoot([scoped])).not.toThrow();
    expect(() => validateHandlerSystemScope(scoped)).not.toThrow();
  });

  test("an unmarked handler needs no r.systemScope() feature", () => {
    const unmarked = defineFeature("scopeProbe", (r) => {
      r.queryHandler(defineQueryHandler({ ...probe, handler: query }));
    });
    expect(() => validateBoot([unmarked])).not.toThrow();
  });
});

describe("httpRoute systemDispatch", () => {
  const REASON = "Test route that mints tokens without a user session";
  const MINT = "tokens:write:mint";
  const dispatching = (reason: string, ...allow: string[]) =>
    defineFeature("tokens", (r) => {
      r.writeHandler(stubWrite("mint", { access: { roles: ["system"] } }));
      r.httpRoute({
        method: "POST",
        path: "/probe",
        anonymous: true,
        systemDispatch: { reason, allow },
        handler: async (c) => c.json({}),
      });
    });
  const check = (feature: FeatureDefinition) => () =>
    validateHttpRouteSystemDispatch(feature, new Set([MINT]), new Map());

  test("allow may only name registered handlers", () => {
    expect(check(dispatching(REASON, MINT))).not.toThrow();
    expect(ruleIdOf(check(dispatching(REASON, "tokens:write:mnit")))).toBe(
      "http-route/system-dispatch-unknown-handler",
    );
  });

  test("registration rejects an empty reason and an empty allow list", () => {
    expect(ruleIdOf(() => dispatching("", MINT))).toBe("http-route/system-dispatch-invalid");
    expect(ruleIdOf(() => dispatching(REASON))).toBe("http-route/system-dispatch-invalid");
  });
});
