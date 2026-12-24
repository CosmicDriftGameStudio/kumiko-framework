// Which features each compose*Stack() mounts, how its options reach them, and that the stacks boot
// together. The boot options a stack asks for are in stack-boot-requires.test.ts.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { createAuditFeature } from "@cosmicdrift/kumiko-bundled-features/audit";
import { createAuthEmailPasswordFeature } from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createCryptoShreddingFeature } from "@cosmicdrift/kumiko-bundled-features/crypto-shredding";
import { createDataRetentionFeature } from "@cosmicdrift/kumiko-bundled-features/data-retention";
import { createPersonalAccessTokensFeature } from "@cosmicdrift/kumiko-bundled-features/personal-access-tokens";
import { createSessionsFeature } from "@cosmicdrift/kumiko-bundled-features/sessions";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import type { CreateTierEngineOptions } from "@cosmicdrift/kumiko-bundled-features/tier-engine";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { createUserDataRightsFeature } from "@cosmicdrift/kumiko-bundled-features/user-data-rights";
import { createUserDataRightsDefaultsFeature } from "@cosmicdrift/kumiko-bundled-features/user-data-rights-defaults";
import { createUserProfileFeature } from "@cosmicdrift/kumiko-bundled-features/user-profile";
import {
  createRegistry,
  defineFeature,
  type FeatureDefinition,
  SECURITY_BASELINE_FEATURE_NAMES,
  validateBoot,
} from "@cosmicdrift/kumiko-framework/engine";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { rolesOf } from "@cosmicdrift/kumiko-testing/helpers";
import {
  composeAuthStack,
  composeFileStack,
  composeGdprStack,
  composeIdentityStack,
  composeMailStack,
  composeOpsStack,
  composePagesStack,
  composeRendererStack,
  composeSaasStack,
  composeSecurityStack,
  composeUserDataRightsStack,
  stackFeatureNames,
} from "../compose-stacks.ts";
import { textOf } from "./dev-server-stage.ts";

type Features = readonly FeatureDefinition[];

const TEST_MFA = {
  setupTokenSecret: "compose-stacks-mfa-setup-secret-at-least-32b!!",
  challengeTokenSecret: "compose-stacks-mfa-challenge-secret-32b!!",
  issuer: "Kumiko ComposeStacks",
} as const;

const PASSKEY = { rpId: "localhost", rpName: "Test", origins: ["http://localhost"] };

const TIERS: CreateTierEngineOptions<{ readonly seats: number }> = {
  defaultTier: "free",
  tierMap: {
    free: { features: [], caps: { seats: 1 } },
    pro: { features: [], caps: { seats: 10 } },
  },
};

const SEAT_CAP = { id: "seats", label: "Seats", limit: () => null, usage: async () => null };

const featureIn = (features: Features, name: string): FeatureDefinition | undefined =>
  features.find((feature) => feature.name === name);

const withBundled = (features: Features) => composeFeatures(features, { includeBundled: true });

const timesMounted = (features: Features, name: string): number =>
  stackFeatureNames(features).filter((mounted) => mounted === name).length;

describe("features of each stack, in mount order", () => {
  test.each<[string, () => Features, string[]]>([
    [
      "composeRendererStack",
      () => composeRendererStack(),
      ["template-resolver", "renderer-foundation", "renderer-mail-html"],
    ],
    // template-resolver comes from the renderer stack.
    ["composePagesStack", () => composePagesStack(), ["legal-pages"]],
    [
      "composeMailStack with two transports",
      () => composeMailStack({ transports: ["inmemory", "smtp"] }),
      ["mail-foundation", "mail-transport-inmemory", "mail-transport-smtp"],
    ],
    [
      "composeFileStack with two providers",
      () => composeFileStack({ providers: ["inmemory", "s3"] }),
      ["file-foundation", "file-provider-inmemory", "file-provider-s3", "files"],
    ],
    [
      "composeUserDataRightsStack",
      () => composeUserDataRightsStack(),
      ["user-data-rights", "user-data-rights-defaults"],
    ],
    ["composeOpsStack", () => composeOpsStack(), ["delivery", "audit", "jobs"]],
    [
      "composeOpsStack with rateLimiting",
      () => composeOpsStack({ rateLimiting: true }),
      ["delivery", "audit", "jobs", "rate-limiting"],
    ],
  ])("%s", (_stack, compose, names) => {
    expect(stackFeatureNames(compose())).toEqual(names);
  });

  test.each<[string, () => Features, string[]]>([
    [
      "retention first, with tenantLifecycle and sessions",
      () => composeGdprStack({ tenantLifecycle: true, sessions: true }),
      ["data-retention", "compliance-profiles", "tenant-lifecycle", "auth-foundation", "sessions"],
    ],
    [
      "compliance first",
      () => composeGdprStack({ order: "compliance-first" }),
      ["compliance-profiles", "data-retention"],
    ],
    [
      "selfService, in the order the features require each other",
      () => composeGdprStack({ selfService: {} }),
      ["data-retention", "compliance-profiles", "sessions", "user-data-rights", "user-profile"],
    ],
  ])("composeGdprStack: %s", (_case, compose, names) => {
    expect(stackFeatureNames(compose())).toEqual(names);
  });

  test.each<[string, () => Features, string[]]>([
    ["composeIdentityStack", () => composeIdentityStack(), ["auth-foundation", "sessions"]],
    [
      "composeIdentityStack with mfa",
      () => composeIdentityStack({ mfa: TEST_MFA }),
      ["auth-foundation", "sessions", "auth-mfa"],
    ],
    [
      "composeIdentityStack with mfa and without sessions",
      () => composeIdentityStack({ sessions: false, mfa: TEST_MFA }),
      ["auth-mfa"],
    ],
    ["composeAuthStack", () => composeAuthStack(), ["auth-foundation", "sessions"]],
    [
      "composeAuthStack with mfa",
      () => composeAuthStack({ mfa: TEST_MFA }),
      ["auth-foundation", "sessions", "auth-mfa", "account-security"],
    ],
    [
      "composeAuthStack with mfa and passkey",
      () => composeAuthStack({ mfa: TEST_MFA, passkey: PASSKEY }),
      ["auth-foundation", "sessions", "auth-mfa", "auth-passkey", "account-security"],
    ],
    [
      "composeSecurityStack",
      () => composeSecurityStack(),
      ["sessions", "crypto-shredding", "rate-limiting", "audit"],
    ],
    [
      "composeSecurityStack without sessions",
      () => composeSecurityStack({ includeSessions: false }),
      ["crypto-shredding", "rate-limiting", "audit"],
    ],
  ])("%s", (_stack, compose, names) => {
    expect(stackFeatureNames(compose())).toEqual(names);
  });

  test("composeSaasStack stripe leaves subscription-stripe to the billing option", () => {
    const stack = composeSaasStack({
      billing: "stripe",
      tiers: TIERS,
      caps: { caps: [SEAT_CAP] },
      waitlist: {},
    });
    expect(stackFeatureNames(stack)).toEqual([
      "billing-foundation",
      "tier-engine",
      "cap-counter",
      "cap-overview",
      "waitlist",
    ]);
  });

  test("composeSaasStack mollie mounts subscription-mollie itself", () => {
    const stack = composeSaasStack({
      billing: "mollie",
      mollie: {
        apiKey: "test_mollie_key",
        webhookUrl: "https://app.example/api/subscription/webhook/mollie",
        priceToTier: {},
        priceToConfig: {},
      },
      tiers: TIERS,
    });
    expect(stackFeatureNames(stack)).toEqual([
      "billing-foundation",
      "tier-engine",
      "subscription-mollie",
    ]);
  });

  test("composeSecurityStack is exactly the security baseline of the engine", () => {
    expect(stackFeatureNames(composeSecurityStack())).toEqual([...SECURITY_BASELINE_FEATURE_NAMES]);
  });
});

describe("options that reach the mounted features", () => {
  test("templateResolver opens the template-resolver write access", () => {
    const upsertTenantRoles = (features: Features) =>
      rolesOf(featureIn(features, "template-resolver")?.writeHandlers["upsert-tenant"]?.access);
    const access = { roles: ["TenantAdmin"] };
    const unlocked = composeRendererStack({
      templateResolver: { tenantEditable: [{ kind: "mail", slug: "status-update", access }] },
    });
    expect(upsertTenantRoles(unlocked)).toContain("TenantAdmin");
    expect(upsertTenantRoles(composeRendererStack())).toEqual(["SystemAdmin"]);
  });

  test("mailPlatformBrand is checked by the mail renderer on creation", () => {
    const branded = (title: string, accentColor?: string) =>
      composeRendererStack({ mailPlatformBrand: { title, accentColor } });
    expect(() => branded("Status", "red")).toThrow(
      /platformBrand\.accentColor must be a hex color/,
    );
    expect(() => branded(" ")).toThrow(/platformBrand\.title must not be empty/);
    expect(stackFeatureNames(branded("Status", "#1f5468"))).toContain("renderer-mail-html");
  });

  test("terms also serves the terms routes", () => {
    const paths = (features: Features) =>
      Object.values(features[0]?.httpRoutes ?? {}).map((route) => route.path);
    expect(paths(composePagesStack({ terms: true }))).toContain("/legal/terms");
    expect(paths(composePagesStack())).not.toContain("/legal/terms");
  });

  test("composeGdprStack access sets the compliance-profiles handler roles", () => {
    const firstWriteRoles = (features: Features) =>
      rolesOf(
        Object.values(featureIn(features, "compliance-profiles")?.writeHandlers ?? {})[0]?.access,
      );
    expect(firstWriteRoles(composeGdprStack({ access: ["SystemAdmin"] }))).toEqual(["SystemAdmin"]);
    expect(firstWriteRoles(composeGdprStack())).toContain("TenantAdmin");
  });

  test("composeOpsStack access sets the delivery handler roles", () => {
    const stack = composeOpsStack({ delivery: true, access: ["SystemAdmin"] });
    const queries = Object.values(featureIn(stack, "delivery")?.queryHandlers ?? {});
    expect(rolesOf(queries[0]?.access)).toEqual(["SystemAdmin"]);
  });

  test("composeAuthStack passes sessions options on and keeps account-security", () => {
    const listRoles = (features: Features) =>
      rolesOf(featureIn(features, "sessions")?.queryHandlers["user-session:list"]?.access);
    const sessions = { adminAccess: "systemAdmin" } as const;
    expect(listRoles(composeAuthStack({ sessions }))).toEqual(["SystemAdmin"]);
    expect(listRoles(composeAuthStack())).toContain("Admin");
    expect(stackFeatureNames(composeAuthStack({ sessions, mfa: TEST_MFA }))).toContain(
      "account-security",
    );
  });

  test("passkey adds its panel to the account-security screen", () => {
    const stack = composeAuthStack({ mfa: TEST_MFA, passkey: PASSKEY });
    const screen = featureIn(stack, "account-security")?.screens["account-security"];
    if (screen?.type !== "dashboard") throw new Error("expected a dashboard");
    expect(screen.panels.map((panel) => panel.id)).toContain("passkey-add");
  });
});

// Copied by hand from the run-configs of real apps; a run-config that changes later stays green.
describe("block combinations of real apps", () => {
  test("studio", () => {
    const names = stackFeatureNames([
      ...composeOpsStack({ rateLimiting: true }),
      ...composePagesStack(),
      ...composeRendererStack(),
      ...composeMailStack({ transports: ["inmemory", "smtp"] }),
      ...composeFileStack({ providers: ["inmemory", "s3"] }),
      ...composeGdprStack({ order: "compliance-first" }),
      ...composeUserDataRightsStack(),
    ]);
    const expected = [
      "delivery",
      "audit",
      "jobs",
      "rate-limiting",
      "template-resolver",
      "legal-pages",
      "mail-foundation",
      "file-foundation",
      "files",
      "compliance-profiles",
      "data-retention",
      "user-data-rights",
      "user-data-rights-defaults",
    ];
    expect(names).toEqual(expect.arrayContaining(expected));
  });

  test("money-horse", () => {
    const names = stackFeatureNames([
      ...composePagesStack(),
      ...composeRendererStack(),
      ...composeOpsStack({ delivery: true, audit: false, jobs: false }),
      ...composeGdprStack({ sessions: true }),
      ...composeFileStack({ providers: ["s3-env"] }),
      ...composeUserDataRightsStack(),
    ]);
    const expected = [
      "template-resolver",
      "legal-pages",
      "data-retention",
      "compliance-profiles",
      "sessions",
      "file-foundation",
      "file-provider-s3-env",
      "files",
      "user-data-rights",
    ];
    expect(names).toEqual(expect.arrayContaining(expected));
  });

  test("publicstatus", () => {
    const names = stackFeatureNames([
      ...composePagesStack(),
      ...composeGdprStack({ tenantLifecycle: true }),
      ...composeOpsStack({ delivery: true, audit: true, jobs: true }),
      ...composeRendererStack(),
      ...composeFileStack({ providers: ["inmemory"] }),
      ...composeUserDataRightsStack(),
    ]);
    const expected = [
      "template-resolver",
      "legal-pages",
      "tenant-lifecycle",
      "audit",
      "delivery",
      "jobs",
      "renderer-mail-html",
      "files",
    ];
    expect(names).toEqual(expect.arrayContaining(expected));
  });

  // auth-mfa's encrypted fields need a runtime key, so identity boots only in
  // saas-identity-wire.integration.test.ts.
  test("identity, ops, renderer and mail with the bundled features", () => {
    const features = withBundled([
      ...composeIdentityStack({ mfa: TEST_MFA }),
      ...composeOpsStack(),
      ...composeRendererStack(),
      ...composeMailStack({ transports: ["inmemory"] }),
    ]);
    expect(stackFeatureNames(features)).toEqual(
      expect.arrayContaining(["auth-email-password", "sessions", "auth-mfa", "delivery"]),
    );
  });
});

describe("combined stacks pass validateBoot", () => {
  const tokens = () => createPersonalAccessTokensFeature({ scopes: {} });

  test.each<[string, () => Features]>([
    [
      "a studio-shaped app",
      () => [
        tokens(),
        ...composeOpsStack({ rateLimiting: true }),
        ...composePagesStack(),
        ...composeRendererStack(),
        ...composeMailStack({ transports: ["inmemory"] }),
        ...composeFileStack({ providers: ["inmemory"] }),
        ...composeGdprStack({ order: "compliance-first", sessions: true }),
        ...composeUserDataRightsStack({ userDataRights: { mailDefaults: { appName: "Studio" } } }),
      ],
    ],
    // Cookie auth needs no tokenVerifier provider.
    ["GDPR with sessions, no tokenVerifier", () => composeGdprStack({ sessions: true })],
    [
      "GDPR with sessions and a tokenVerifier provider",
      () => composeGdprStack({ sessions: true, providers: [tokens()] }),
    ],
  ])("%s", (_case, compose) => {
    const features = withBundled(compose());
    expect(() => validateBoot(features)).not.toThrow();
  });

  test("identical sessions of the identity and the GDPR stack collapse to one", () => {
    const stacks = [...composeIdentityStack(), ...composeGdprStack({ sessions: true })];
    expect(timesMounted(stacks, "sessions")).toBe(2);
    const composed = withBundled([tokens(), ...stacks]);
    expect(timesMounted(composed, "sessions")).toBe(1);
    expect(() => validateBoot(composed)).not.toThrow();
  });

  test("a standalone crypto-shredding and the one of the security stack collapse to one", () => {
    const composed = withBundled([
      ...composeAuthStack(),
      createCryptoShreddingFeature(),
      ...composeSecurityStack(),
    ]);
    expect(timesMounted(composed, "crypto-shredding")).toBe(1);
    expect(() => validateBoot(composed)).not.toThrow();
  });

  test("auth, security, gdpr, ops and saas have no duplicates", () => {
    const composed = withBundled([
      ...composeAuthStack(),
      ...composeSecurityStack(),
      ...composeGdprStack({ selfService: {}, tenantLifecycle: true }),
      ...composeFileStack({ providers: ["inmemory"] }),
      createUserDataRightsDefaultsFeature(),
      ...composeOpsStack({ rateLimiting: true }),
      ...composeSaasStack({ billing: "stripe", tiers: TIERS }),
    ]);
    expect(timesMounted(composed, "sessions")).toBe(1);
    expect(timesMounted(composed, "audit")).toBe(1);
    expect(() => validateBoot(composed)).not.toThrow();
  });
});

describe("composeSecurityStack next to features the app mounts itself", () => {
  /** sessions requires user and auth-foundation, audit requires tenant, tenant requires config. */
  const securityHost = (): Features => [
    createConfigFeature(),
    createUserFeature(),
    createTenantFeature(),
    createAuthFoundationFeature(),
  ];
  const selfService = (): Features => [
    createDataRetentionFeature(),
    createComplianceProfilesFeature(),
    createSessionsFeature(),
    createUserDataRightsFeature({}),
    createUserProfileFeature(),
  ];

  test.each([{}, { includeSessions: false }])("%j gives new features on each call", (options) => {
    const first = composeSecurityStack(options);
    const second = composeSecurityStack(options);
    expect(stackFeatureNames(first)).toEqual(stackFeatureNames(second));
    expect(first.filter((feature) => second.includes(feature))).toEqual([]);
  });

  test("identical sessions and crypto-shredding are no conflict", () => {
    const registry = createRegistry([
      ...securityHost(),
      createSessionsFeature(),
      createCryptoShreddingFeature(),
      ...composeSecurityStack(),
    ]);
    expect(registry.getFeature("sessions")?.name).toBe("sessions");
    expect(registry.getFeature("crypto-shredding")?.name).toBe("crypto-shredding");
  });

  test("includeSessions: false with self-service has no duplicates and covers the baseline", () => {
    const names = stackFeatureNames([
      ...selfService(),
      ...composeSecurityStack({ includeSessions: false }),
    ]);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(expect.arrayContaining([...SECURITY_BASELINE_FEATURE_NAMES]));
  });

  test("self-service features boot with exactly one sessions", () => {
    const registry = createRegistry([
      ...securityHost(),
      createAuthEmailPasswordFeature({}),
      // user-data-rights-defaults requires "files"; a bare stub is enough here.
      defineFeature("files", () => {}),
      createUserDataRightsDefaultsFeature(),
      ...selfService(),
      ...composeSecurityStack(),
    ]);
    expect(registry.getFeature("sessions")).toBeDefined();
  });

  test("sessions with different options is a duplicate", () => {
    expect(() =>
      createRegistry([
        ...securityHost(),
        createSessionsFeature({ expiresInMs: 1000 }),
        ...composeSecurityStack(),
      ]),
    ).toThrow(/Duplicate feature: "sessions".*different options/);
  });

  test("audit with a toggleable gate is a duplicate until the stack's copy is dropped", () => {
    const mount = (security: Features) =>
      createRegistry([
        ...securityHost(),
        createAuditFeature({ toggleable: { default: false } }),
        ...security,
      ]);
    expect(() => mount(composeSecurityStack())).toThrow(
      /Duplicate feature: "audit".*different options.*remove one copy, or drop it from the stack that adds it: compose\*Stack\(\)\.filter\(\(feature\) => feature\.name !== "audit"\)/,
    );
    const withoutAudit = composeSecurityStack().filter((feature) => feature.name !== "audit");
    expect(mount(withoutAudit).getFeature("audit")?.name).toBe("audit");
  });
});

// The infra guard runtime-isolation-classify.ts only reads the first 600 bytes and 8 lines, so a
// reformat of compose-stacks.ts could push the directive out of its sight.
test("compose-stacks.ts declares its runtime where the guard looks for it", () => {
  const head = textOf(join(import.meta.dir, ".."))("compose-stacks.ts").slice(0, 600);
  const directives = head
    .split("\n")
    .slice(0, 8)
    .flatMap((line) => line.match(/\/\/\s*@runtime\s+(\w+)/)?.[1] ?? []);
  expect(directives[0]).toBe("runtime");
});
