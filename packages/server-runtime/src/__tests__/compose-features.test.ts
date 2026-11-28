// Unit tests for composeFeatures.authOptions — prove that the
// passwordReset / emailVerification options are passed to
// createAuthEmailPasswordFeature, so the request and confirmation handlers
// are registered in the resulting feature. Bug pattern: without this wiring,
// runProdApp.options.auth.passwordReset = {sendResetEmail, appResetUrl} would
// mount the routes, but the handlers would be missing → POST
// /api/auth/request-password-reset would dispatch nowhere → 500.

import { describe, expect, spyOn, test } from "bun:test";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createRendererFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import { createRendererMailHtmlFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-mail-html";
import { createSessionsFeature } from "@cosmicdrift/kumiko-bundled-features/sessions";
import { createTemplateResolverFeature } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { DATA_RIGHTS_MEMBER_ROW_ACTIONS } from "@cosmicdrift/kumiko-bundled-features/user-data-rights";
import {
  defineFeature,
  EXT_ASSIGNABLE_ROLE,
  validateBoot,
} from "@cosmicdrift/kumiko-framework/engine";
import { type ComposeFeaturesOptions, composeFeatures } from "../compose-features.ts";

const noopFeature = defineFeature("noop-app", () => {});

// Mirrors what the create-kumiko-app picker hands back when the user
// ticks an auto-mounted feature: a stub with the same name as a bundled
// one. The dedupe path drops it and warns.
const pickerAuthDupe = defineFeature("auth-email-password", () => {});

const HMAC_SECRET = "test-secret-with-at-least-32-bytes-aaa";

describe("composeFeatures", () => {
  test("includeBundled=false → app features only", () => {
    const features = composeFeatures([noopFeature], { includeBundled: false });
    expect(features.map((f) => f.name)).toEqual(["noop-app"]);
  });

  test("includeBundled=true → bundled Features and the auth mail stack before the app", () => {
    const features = composeFeatures([noopFeature], { includeBundled: true });
    expect(features.map((f) => f.name)).toEqual([
      "config",
      "user",
      "tenant",
      "auth-email-password",
      "template-resolver",
      "renderer-foundation",
      "renderer-mail-html",
      "noop-app",
    ]);
  });

  test("the auth mail stack the app already mounts is not added twice", () => {
    const features = composeFeatures(
      [
        createTemplateResolverFeature(),
        createRendererFoundationFeature(),
        createRendererMailHtmlFeature(),
        noopFeature,
      ],
      {
        includeBundled: true,
      },
    );
    const names = features.map((f) => f.name);
    for (const name of ["template-resolver", "renderer-foundation", "renderer-mail-html"]) {
      expect(names.filter((n) => n === name)).toHaveLength(1);
    }
    expect(() => validateBoot(features)).not.toThrow();
  });

  test("an app mounting only the template-resolver gets the two renderer features", () => {
    const features = composeFeatures([createTemplateResolverFeature(), noopFeature], {
      includeBundled: true,
    });
    const names = features.map((f) => f.name);
    expect(names.filter((n) => n === "template-resolver")).toHaveLength(1);
    expect(names).toContain("renderer-foundation");
    expect(names).toContain("renderer-mail-html");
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
    const features = composeFeatures([appWithRole], {
      includeBundled: true,
      authOptions: { invite: { appUrl: "https://app/invite" } },
    });
    const tenant = features.find((f) => f.name === "tenant");
    const optionsOf = (screenId: string, field: string): readonly string[] => {
      const screen = tenant?.screens[screenId] as unknown as {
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
    const rowActionIds = (memberRowActions?: ComposeFeaturesOptions["memberRowActions"]) => {
      const features = composeFeatures([], {
        includeBundled: true,
        ...(memberRowActions && { memberRowActions }),
      });
      const members = features.find((f) => f.name === "tenant")?.screens["members"];
      if (members?.type !== "projectionList") throw new Error("expected projectionList");
      return (members.rowActions ?? []).map((a) => a.id);
    };
    expect(rowActionIds(DATA_RIGHTS_MEMBER_ROW_ACTIONS)).toEqual(
      expect.arrayContaining([
        "export-member-data",
        "restrict-member-account",
        "delete-member-account",
      ]),
    );
    expect(rowActionIds()).not.toContain("delete-member-account");
  });

  test("authOptions.passwordReset → request-password-reset + reset-password handlers registriert", () => {
    const features = composeFeatures([noopFeature], {
      includeBundled: true,
      authOptions: { passwordReset: { hmacSecret: HMAC_SECRET, appUrl: "https://app/reset" } },
    });
    const auth = features.find((f) => f.name === "auth-email-password");
    expect(auth).toBeDefined();
    if (!auth) return;
    const handlerNames = Array.from(Object.keys(auth.writeHandlers));
    expect(handlerNames).toContain("request-password-reset");
    expect(handlerNames).toContain("reset-password");
  });

  test("authOptions.emailVerification → request-email-verification + verify-email handlers registriert", () => {
    const features = composeFeatures([noopFeature], {
      includeBundled: true,
      authOptions: { emailVerification: { hmacSecret: HMAC_SECRET, appUrl: "https://app/verify" } },
    });
    const auth = features.find((f) => f.name === "auth-email-password");
    expect(auth).toBeDefined();
    if (!auth) return;
    const handlerNames = Array.from(Object.keys(auth.writeHandlers));
    expect(handlerNames).toContain("request-email-verification");
    expect(handlerNames).toContain("verify-email");
  });

  test("authOptions.signup → signup-request + signup-confirm handlers registriert", () => {
    const features = composeFeatures([noopFeature], {
      includeBundled: true,
      authOptions: { signup: { appUrl: "https://app/signup/complete" } },
    });
    const auth = features.find((f) => f.name === "auth-email-password");
    expect(auth).toBeDefined();
    if (!auth) return;
    const handlerNames = Array.from(Object.keys(auth.writeHandlers));
    expect(handlerNames).toContain("signup-request");
    expect(handlerNames).toContain("signup-confirm");
  });

  // Regression: signup-request no-ops silently (always-200 anti-enumeration
  // contract) unless "auth-self-registration" is mounted. composeFeatures
  // must bundle it alongside authOptions.signup, not leave apps using the
  // includeBundled convenience path to mount it by hand.
  test("authOptions.signup → auth-self-registration mounted, default ON", () => {
    const features = composeFeatures([noopFeature], {
      includeBundled: true,
      authOptions: { signup: { appUrl: "https://app/signup/complete" } },
    });
    const toggle = features.find((f) => f.name === "auth-self-registration");
    expect(toggle).toBeDefined();
    // The security-relevant part isn't that the feature is mounted, it's
    // that self-signup defaults ON — a flip to `default: false` upstream
    // would silently no-op signup (always-200 anti-enumeration masks it)
    // while this assertion alone (toBeDefined) stayed green.
    expect(toggle?.toggleableDefault).toBe(true);
  });

  test("no authOptions.signup → auth-self-registration NOT mounted", () => {
    const features = composeFeatures([noopFeature], { includeBundled: true });
    expect(features.map((f) => f.name)).not.toContain("auth-self-registration");
  });

  test("authOptions.signup + app also mounts its own auth-self-registration stub → deduped to exactly one", () => {
    const pickerSelfRegDupe = defineFeature("auth-self-registration", () => {});
    const features = composeFeatures([noopFeature, pickerSelfRegDupe], {
      includeBundled: true,
      authOptions: { signup: { appUrl: "https://app/signup/complete" } },
    });
    const names = features.map((f) => f.name).filter((n) => n === "auth-self-registration");
    expect(names).toEqual(["auth-self-registration"]);
  });

  test("auth-self-registration in APP_FEATURES + signup → deduped without a boot warning", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      composeFeatures([noopFeature, defineFeature("auth-self-registration", () => {})], {
        includeBundled: true,
        authOptions: { signup: { appUrl: "https://app/signup/complete" } },
      });
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  test("composing the output of composeFeatures again does not warn about its own bundled copies", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      const first = composeFeatures([noopFeature], { includeBundled: true });
      const second = composeFeatures(first, { includeBundled: true });
      expect(warn).not.toHaveBeenCalled();
      const names = second.map((f) => f.name);
      expect(new Set(names).size).toBe(names.length);
    } finally {
      warn.mockRestore();
    }
  });

  test("an app-supplied copy of a bundled feature still warns", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      composeFeatures([noopFeature, createConfigFeature()], { includeBundled: true });
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('"config"'));
    } finally {
      warn.mockRestore();
    }
  });

  test("without authOptions → no reset/verify handlers (anti-default-deploy-bug)", () => {
    // The exact bug caught by the review agent: composeFeatures without
    // authOptions does not register the handlers. If someone accidentally
    // wires only the routes (auth-routes-config), requests fail in production.
    // This test proves that the default-deny path is intentionally empty.
    const features = composeFeatures([noopFeature], { includeBundled: true });
    const auth = features.find((f) => f.name === "auth-email-password");
    expect(auth).toBeDefined();
    if (!auth) return;
    const handlerNames = Array.from(Object.keys(auth.writeHandlers));
    expect(handlerNames).not.toContain("request-password-reset");
    expect(handlerNames).not.toContain("reset-password");
    expect(handlerNames).not.toContain("request-email-verification");
    expect(handlerNames).not.toContain("verify-email");
    // The regular auth handlers (login/logout/change-password) must always be
    // present — they are the core flow.
    expect(handlerNames).toContain("login");
    expect(handlerNames).toContain("logout");
  });

  // Regression: without this wiring, includeBundled apps that DO
  // configure authOptions.invite still got /members with no invite button —
  // the screen is bound to auth-email-password's invite-create handler,
  // which only exists when opts.invite is set (feature.ts:238-239).
  test("authOptions.invite → tenant gets invite screen + toolbar action; without invite, boots cleanly without either", () => {
    const withInvite = composeFeatures([noopFeature], {
      includeBundled: true,
      authOptions: { invite: { appUrl: "https://app/invite" } },
    });
    const tenantWith = withInvite.find((f) => f.name === "tenant");
    expect(tenantWith).toBeDefined();
    if (!tenantWith) return;
    const membersScreenWith = tenantWith.screens["members"];
    if (membersScreenWith?.type !== "projectionList") {
      throw new Error("expected members screen to be projectionList");
    }
    expect(membersScreenWith.toolbarActions?.some((a) => a.id === "invite")).toBe(true);
    expect(tenantWith.screens["invite-create"]).toBeDefined();

    const withoutInvite = composeFeatures([noopFeature], { includeBundled: true });
    const tenantWithout = withoutInvite.find((f) => f.name === "tenant");
    expect(tenantWithout).toBeDefined();
    if (!tenantWithout) return;
    const membersScreenWithout = tenantWithout.screens["members"];
    if (membersScreenWithout?.type !== "projectionList") {
      throw new Error("expected members screen to be projectionList");
    }
    expect(membersScreenWithout.toolbarActions ?? []).toHaveLength(0);
    expect(tenantWithout.screens["invite-create"]).toBeUndefined();
    expect(() => validateBoot(withoutInvite)).not.toThrow();
  });

  test("app feature duplicating a bundled name is dropped (no createRegistry crash)", () => {
    // create-kumiko-app's picker hands back createAuthEmailPasswordFeature()
    // because the user ticked it in the recommended set; runDevApp then adds
    // its OWN bundled copy via includeBundled:true, and createRegistry throws
    // "Duplicate feature: auth-email-password". The dedupe path keeps the
    // bundled instance (it carries authOptions wiring) and drops the app stub.
    const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
    const features = composeFeatures([pickerAuthDupe, noopFeature], {
      includeBundled: true,
    });
    // The warn is part of the fix contract (changeset: "warn so the user can
    // remove the line") — without this assertion the warn is removable with no RED.
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("auth-email-password"));
    warnSpy.mockRestore();
    expect(features.map((f) => f.name)).toEqual([
      "config",
      "user",
      "tenant",
      "auth-email-password",
      "template-resolver",
      "renderer-foundation",
      "renderer-mail-html",
      "noop-app",
    ]);
    // The kept instance is the bundled one — confirmed by the presence of
    // login/logout handlers (the picker stub has none).
    const auth = features.find((f) => f.name === "auth-email-password");
    expect(auth).toBeDefined();
    if (!auth) return;
    expect(Object.keys(auth.writeHandlers)).toContain("login");
  });

  test("includeBundled=false → two identical sessions instances collapse to the first one", () => {
    const firstSessions = createSessionsFeature();
    const features = composeFeatures([firstSessions, createSessionsFeature()], {
      includeBundled: false,
    });
    const sessionsEntries = features.filter((f) => f.name === "sessions");
    expect(sessionsEntries).toHaveLength(1);
    expect(sessionsEntries[0]).toBe(firstSessions);
  });
});
