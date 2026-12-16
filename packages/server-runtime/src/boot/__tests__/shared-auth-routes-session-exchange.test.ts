import { describe, expect, test } from "bun:test";
import {
  AuthErrors,
  AuthHandlers,
  AuthQueries,
  LOGIN_LINK_SESSION_EXCHANGE_METHOD,
} from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import type { FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { buildSharedAuthRoutes, composeAppFeatures } from "../shared-boot-steps.ts";

describe("buildSharedAuthRoutes with sessionExchangeHandlers", () => {
  const handlers = { code: "demo-exchange:write:code" };

  test("aborts boot when auth-mfa is mounted", () => {
    expect(() => buildSharedAuthRoutes({ sessionExchangeHandlers: handlers }, true, [])).toThrow(
      /session-exchange handlers cannot enforce MFA yet/,
    );
  });

  test("passes the handlers through without auth-mfa", () => {
    expect(buildSharedAuthRoutes({ sessionExchangeHandlers: handlers }, false, [])).toMatchObject({
      sessionExchangeHandlers: handlers,
    });
  });

  test("auth-mfa with no or empty handlers is fine", () => {
    expect(() => buildSharedAuthRoutes({}, true, [])).not.toThrow();
    expect(() => buildSharedAuthRoutes({ sessionExchangeHandlers: {} }, true, [])).not.toThrow();
  });

  describe("with the loginLink option on the auth feature", () => {
    // Only the registered handler names matter to the route builder.
    const authFeature = {
      name: "auth-email-password",
      writeHandlers: {
        "login-with-link": {},
        "request-login-link": {},
        "issue-login-link": {},
      },
    } as unknown as FeatureDefinition;

    test("boots next to auth-mfa and wires the request route, exchange method and 422", () => {
      const routes = buildSharedAuthRoutes({}, true, [authFeature]);
      expect(routes.loginLink).toEqual({
        requestHandler: AuthHandlers.requestLoginLink,
        infoHandler: AuthQueries.loginLinkInfo,
      });
      expect(routes.sessionExchangeHandlers).toEqual({
        [LOGIN_LINK_SESSION_EXCHANGE_METHOD]: AuthHandlers.loginWithLink,
      });
      expect(routes.loginErrorStatusMap?.[AuthErrors.invalidLoginLink]).toBe(422);
      expect(routes.loginErrorStatusMap?.[AuthErrors.invalidCredentials]).toBe(401);
    });

    test("the loginLink of a run*App auth block registers the handlers and mounts the routes", () => {
      const auth = { loginLink: { appUrl: "https://app.example/login/link" } };
      const routes = buildSharedAuthRoutes({}, false, composeAppFeatures([], [], auth));
      expect(routes.loginLink?.requestHandler).toBe(AuthHandlers.requestLoginLink);
      expect(routes.sessionExchangeHandlers).toEqual({
        [LOGIN_LINK_SESSION_EXCHANGE_METHOD]: AuthHandlers.loginWithLink,
      });
    });

    test("another exchange handler still aborts boot with auth-mfa", () => {
      expect(() =>
        buildSharedAuthRoutes({ sessionExchangeHandlers: handlers }, true, [authFeature]),
      ).toThrow(/session-exchange handlers cannot enforce MFA yet/);
    });

    test("a foreign handler under the login-link method still aborts boot with auth-mfa", () => {
      expect(() =>
        buildSharedAuthRoutes(
          { sessionExchangeHandlers: { [LOGIN_LINK_SESSION_EXCHANGE_METHOD]: handlers.code } },
          true,
          [],
        ),
      ).toThrow(/session-exchange handlers cannot enforce MFA yet/);
    });

    test("nothing is wired without the option", () => {
      expect(buildSharedAuthRoutes({}, true, [])).not.toHaveProperty("loginLink");
    });
  });
});
