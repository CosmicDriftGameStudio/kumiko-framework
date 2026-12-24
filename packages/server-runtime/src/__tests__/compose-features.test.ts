// What composeFeatures adds to the app's own features, and how buildComposeAuthOptions hands the
// auth block to it. Without the authOptions wiring, runProdApp.options.auth.passwordReset would
// mount the routes while the handlers are missing: POST /api/auth/request-password-reset would
// dispatch nowhere and answer 500.

import { describe, expect, test } from "bun:test";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createFilesTenantDataFeature } from "@cosmicdrift/kumiko-bundled-features/files-tenant-data";
import { createRendererFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import { createRendererMailHtmlFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-mail-html";
import { createSessionsFeature } from "@cosmicdrift/kumiko-bundled-features/sessions";
import { createTemplateResolverFeature } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { createTenantLifecycleFeature } from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle";
import { DATA_RIGHTS_MEMBER_ROW_ACTIONS } from "@cosmicdrift/kumiko-bundled-features/user-data-rights";
import {
  defineFeature,
  EXT_ASSIGNABLE_ROLE,
  type FeatureDefinition,
  validateBoot,
} from "@cosmicdrift/kumiko-framework/engine";
import { createFilesFeature } from "@cosmicdrift/kumiko-framework/files";
import { type AuthOptionsCarrier, buildComposeAuthOptions } from "../compose-auth-options.ts";
import { type ComposeFeaturesOptions, composeFeatures } from "../compose-features.ts";
import type { AppRuntimeAuthOptions } from "../run-prod-app.ts";
import { captureConsoleForEachTest } from "./captured-io.ts";

const noopFeature = defineFeature("noop-app", () => {});
// Same name as a bundled feature, as the create-kumiko-app picker hands it back.
const selfRegistrationStub = defineFeature("auth-self-registration", () => {});

const HMAC_SECRET = "test-secret-with-at-least-32-bytes-aaa";
const SIGNUP = { signup: { appUrl: "https://app/signup/complete" } };
const INVITE = { invite: { appUrl: "https://app/invite" } };

const BUNDLED_THEN_APP = [
  "config",
  "user",
  "tenant",
  "auth-email-password",
  "template-resolver",
  "renderer-foundation",
  "renderer-mail-html",
  "noop-app",
];

const output = captureConsoleForEachTest();

const composeBundled = (
  app: readonly FeatureDefinition[],
  options: Omit<ComposeFeaturesOptions, "includeBundled"> = {},
) => composeFeatures(app, { includeBundled: true, ...options });

const namesOf = (features: readonly FeatureDefinition[]) => features.map((f) => f.name);

function featureNamed(features: readonly FeatureDefinition[], name: string): FeatureDefinition {
  const feature = features.find((f) => f.name === name);
  if (feature === undefined) throw new Error(`feature ${name} missing`);
  return feature;
}

const authHandlers = (features: readonly FeatureDefinition[]) =>
  Object.keys(featureNamed(features, "auth-email-password").writeHandlers);

function membersScreen(features: readonly FeatureDefinition[]) {
  const members = featureNamed(features, "tenant").screens["members"];
  if (members?.type !== "projectionList") throw new Error("expected projectionList");
  return members;
}

describe("composeFeatures", () => {
  test("includeBundled=false → app features only", () => {
    expect(namesOf(composeFeatures([noopFeature], { includeBundled: false }))).toEqual([
      "noop-app",
    ]);
  });

  test("includeBundled=true → bundled features and the auth mail stack before the app", () => {
    expect(namesOf(composeBundled([noopFeature]))).toEqual(BUNDLED_THEN_APP);
  });

  test("the auth mail stack the app already mounts is not added twice", () => {
    const features = composeBundled([
      createTemplateResolverFeature(),
      createRendererFoundationFeature(),
      createRendererMailHtmlFeature(),
      noopFeature,
    ]);
    expect(namesOf(features).toSorted()).toEqual(BUNDLED_THEN_APP.toSorted());
    expect(() => validateBoot(features)).not.toThrow();
  });

  test("an app mounting only the template-resolver gets the two renderer features", () => {
    const names = namesOf(composeBundled([createTemplateResolverFeature(), noopFeature]));
    expect(names.toSorted()).toEqual(BUNDLED_THEN_APP.toSorted());
  });

  test("includeBundled threads app-declared assignable roles into the tenant screens", () => {
    const appWithRole = defineFeature("role-app", (r) => {
      r.requires({ features: ["tenant"] });
      r.applyExtension({ name: EXT_ASSIGNABLE_ROLE, entity: "PropertyManager" });
      r.applyExtension({
        name: EXT_ASSIGNABLE_ROLE,
        entity: "Auditor",
        assignableFrom: "TenantAdmin",
      });
    });
    const tenant = featureNamed(composeBundled([appWithRole], { authOptions: INVITE }), "tenant");
    const optionsOf = (screenId: string, field: string): readonly string[] => {
      const screen = tenant.screens[screenId] as unknown as {
        fields: Record<string, { options: readonly string[] }>;
      };
      return screen.fields[field]?.options ?? [];
    };
    expect(optionsOf("member-roles-edit", "roles")).toEqual(
      expect.arrayContaining(["PropertyManager", "Auditor"]),
    );
    expect(optionsOf("invite-create", "role")).toContain("PropertyManager");
    expect(optionsOf("invite-create", "role")).not.toContain("Auditor");
  });

  test("memberRowActions land in the members screen of the bundled tenant, and only then", () => {
    const rowActionIds = (options?: Pick<ComposeFeaturesOptions, "memberRowActions">) =>
      (membersScreen(composeBundled([], options)).rowActions ?? []).map((a) => a.id);
    expect(rowActionIds({ memberRowActions: DATA_RIGHTS_MEMBER_ROW_ACTIONS })).toEqual(
      expect.arrayContaining([
        "export-member-data",
        "restrict-member-account",
        "delete-member-account",
      ]),
    );
    expect(rowActionIds()).not.toContain("delete-member-account");
  });

  // /members only gets its invite button when the invite-create handler behind it exists.
  test("authOptions.invite → invite screen and toolbar action; without it neither, boots cleanly", () => {
    const withInvite = composeBundled([noopFeature], { authOptions: INVITE });
    expect(membersScreen(withInvite).toolbarActions?.some((a) => a.id === "invite")).toBe(true);
    expect(featureNamed(withInvite, "tenant").screens["invite-create"]).toBeDefined();

    const withoutInvite = composeBundled([noopFeature]);
    expect(membersScreen(withoutInvite).toolbarActions ?? []).toHaveLength(0);
    expect(featureNamed(withoutInvite, "tenant").screens["invite-create"]).toBeUndefined();
    expect(() => validateBoot(withoutInvite)).not.toThrow();
  });
});

describe("composeFeatures authOptions → auth handlers", () => {
  test.each<[string, ComposeFeaturesOptions["authOptions"], string[]]>([
    [
      "passwordReset",
      { passwordReset: { hmacSecret: HMAC_SECRET, appUrl: "https://app/reset" } },
      ["request-password-reset", "reset-password"],
    ],
    [
      "emailVerification",
      { emailVerification: { hmacSecret: HMAC_SECRET, appUrl: "https://app/verify" } },
      ["request-email-verification", "verify-email"],
    ],
    ["signup", SIGNUP, ["signup-request", "signup-confirm"]],
  ])("%s registers its request and confirmation handlers", (_name, authOptions, handlers) => {
    expect(authHandlers(composeBundled([noopFeature], { authOptions }))).toEqual(
      expect.arrayContaining(handlers),
    );
  });

  test("without authOptions → no reset/verify handlers, the core flow stays", () => {
    const handlers = authHandlers(composeBundled([noopFeature]));
    expect(handlers).not.toContain("request-password-reset");
    expect(handlers).not.toContain("reset-password");
    expect(handlers).not.toContain("request-email-verification");
    expect(handlers).not.toContain("verify-email");
    expect(handlers).toContain("login");
    expect(handlers).toContain("logout");
  });

  // signup-request no-ops silently (always-200 anti-enumeration contract) unless the toggle
  // feature is mounted and ON, so a flip of its default would go unnoticed.
  test("signup mounts auth-self-registration, default ON", () => {
    const features = composeBundled([noopFeature], { authOptions: SIGNUP });
    expect(featureNamed(features, "auth-self-registration").toggleableDefault).toBe(true);
  });

  test("without signup auth-self-registration is not mounted", () => {
    expect(namesOf(composeBundled([noopFeature]))).not.toContain("auth-self-registration");
  });
});

describe("composeFeatures duplicates", () => {
  test("signup and the app's own auth-self-registration → exactly one, without a warning", () => {
    const features = composeBundled([noopFeature, selfRegistrationStub], { authOptions: SIGNUP });
    expect(namesOf(features).filter((n) => n === "auth-self-registration")).toHaveLength(1);
    expect(output.lines.warn).toHaveLength(0);
  });

  test("composing the output of composeFeatures again does not warn about its own copies", () => {
    const names = namesOf(composeBundled(composeBundled([noopFeature])));
    expect(output.lines.warn).toHaveLength(0);
    expect(new Set(names).size).toBe(names.length);
  });

  test("an app-supplied copy of a bundled feature still warns", () => {
    composeBundled([noopFeature, createConfigFeature()]);
    expect(output.lines.warn).toContainEqual(expect.stringContaining('"config"'));
  });

  test("an app stub of a bundled name is dropped with a warning, the bundled instance stays", () => {
    const pickerAuthStub = defineFeature("auth-email-password", () => {});
    const features = composeBundled([pickerAuthStub, noopFeature]);
    expect(output.lines.warn).toContainEqual(expect.stringContaining("auth-email-password"));
    expect(namesOf(features)).toEqual(BUNDLED_THEN_APP);
    // The stub has no handlers.
    expect(authHandlers(features)).toContain("login");
  });

  test("includeBundled=false → two identical sessions instances collapse to the first one", () => {
    const firstSessions = createSessionsFeature();
    const features = composeFeatures([firstSessions, createSessionsFeature()], {
      includeBundled: false,
    });
    const sessions = features.filter((f) => f.name === "sessions");
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toBe(firstSessions);
  });
});

describe("composeFeatures files-tenant-data auto-mount", () => {
  const lifecycleApp = () => [createComplianceProfilesFeature(), createTenantLifecycleFeature()];

  test("appends files-tenant-data exactly once and boots without its warning", () => {
    const composed = composeBundled([...lifecycleApp(), createFilesFeature()]);
    const names = namesOf(composed);
    expect(names.filter((n) => n === "files-tenant-data")).toHaveLength(1);
    expect(names.at(-1)).toBe("files-tenant-data");

    validateBoot(composed);
    expect(output.lines.warn.filter((line) => line.includes("files-tenant-data"))).toHaveLength(0);
  });

  test.each([
    ["without tenant-lifecycle", () => [createFilesFeature()], true],
    ["without files", lifecycleApp, true],
    ["with includeBundled=false", () => [...lifecycleApp(), createFilesFeature()], false],
  ])("does not append it %s", (_name, app, includeBundled) => {
    expect(namesOf(composeFeatures(app(), { includeBundled }))).not.toContain("files-tenant-data");
  });

  test("keeps an app-supplied copy without duplicating it", () => {
    const names = namesOf(
      composeBundled([...lifecycleApp(), createFilesFeature(), createFilesTenantDataFeature()]),
    );
    expect(names.filter((n) => n === "files-tenant-data")).toHaveLength(1);
  });
});

describe("buildComposeAuthOptions", () => {
  // A new auth option is a type error here until it is listed (Required) and until the run*App auth
  // block takes it (Pick); the assertion then fails until buildComposeAuthOptions passes it on.
  test("passes every option of the auth feature through", () => {
    const appUrl = "https://app.example/page";
    const auth: Required<AuthOptionsCarrier> &
      Pick<AppRuntimeAuthOptions, keyof AuthOptionsCarrier> = {
      passwordReset: { hmacSecret: "secret", appUrl },
      emailVerification: { hmacSecret: "secret", appUrl },
      emailChange: { appUrl, tokenTtlMinutes: 30 },
      accountUnlock: { hmacSecret: "secret", appUrl },
      accountLockout: { maxFailedAttempts: 5 },
      signup: { appUrl },
      signupConsent: { notificationTypes: ["app:notify:offers"] },
      invite: { appUrl },
      loginMethods: ["password"],
      loginCode: {},
      loginLink: { appUrl, landingPath: "/offers", reasonKey: "app:reason", tokenTtlMinutes: 60 },
    };
    expect(buildComposeAuthOptions(auth)).toEqual(auth);
  });

  test("leaves the signup consent out when the app sets none", () => {
    const options = buildComposeAuthOptions({ signup: { appUrl: "https://app.example/signup" } });
    expect(options).toBeDefined();
    expect(options && "signupConsent" in options).toBe(false);
  });
});
