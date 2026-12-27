import { describe, expect, test } from "bun:test";
import {
  AuthErrors,
  AuthHandlers,
  AuthQueries,
  LOGIN_LINK_SESSION_EXCHANGE_METHOD,
} from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import { AuthExternalIdentityHandlers } from "@cosmicdrift/kumiko-bundled-features/auth-external-identity";
import type { FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { buildSharedAuthRoutes, composeAppFeatures } from "../shared-boot-steps.ts";

describe("buildSharedAuthRoutes with sessionExchangeHandlers", () => {
  const handlers = { code: "demo-exchange:write:code" };
  // Only the registered handler names matter to the route builder.
  const loginLinkFeature = {
    name: "auth-email-password",
    writeHandlers: { "login-with-link": {}, "request-login-link": {}, "issue-login-link": {} },
  } as unknown as FeatureDefinition;
  const loginLinkExchange = { [LOGIN_LINK_SESSION_EXCHANGE_METHOD]: AuthHandlers.loginWithLink };

  test.each<[string, Record<string, string>, FeatureDefinition[]]>([
    ["an app exchange handler", handlers, []],
    ["auth-external-identity sign-in", { apple: AuthExternalIdentityHandlers.signIn }, []],
    ["an app exchange handler beside the login link", handlers, [loginLinkFeature]],
    [
      "a foreign handler under the login-link method",
      { [LOGIN_LINK_SESSION_EXCHANGE_METHOD]: handlers.code },
      [],
    ],
  ])("with auth-mfa mounted %s aborts boot", (_case, sessionExchangeHandlers, features) => {
    expect(() => buildSharedAuthRoutes({ sessionExchangeHandlers }, true, features)).toThrow(
      /session-exchange handlers cannot enforce MFA yet/,
    );
  });

  test("passes the handlers through without auth-mfa", () => {
    expect(buildSharedAuthRoutes({ sessionExchangeHandlers: handlers }, false, [])).toMatchObject({
      sessionExchangeHandlers: handlers,
    });
  });

  test("auth-mfa with no or empty handlers is fine and wires no login link", () => {
    expect(buildSharedAuthRoutes({}, true, [])).not.toHaveProperty("loginLink");
    expect(() => buildSharedAuthRoutes({ sessionExchangeHandlers: {} }, true, [])).not.toThrow();
  });

  test("the login link boots next to auth-mfa with request route, exchange method and 422", () => {
    const routes = buildSharedAuthRoutes({}, true, [loginLinkFeature]);
    expect(routes.loginLink).toEqual({
      requestHandler: AuthHandlers.requestLoginLink,
      infoHandler: AuthQueries.loginLinkInfo,
    });
    expect(routes.sessionExchangeHandlers).toEqual(loginLinkExchange);
    expect(routes.loginErrorStatusMap?.[AuthErrors.invalidLoginLink]).toBe(422);
    expect(routes.loginErrorStatusMap?.[AuthErrors.invalidCredentials]).toBe(401);
  });

  test("the loginLink of a run*App auth block registers the handlers and mounts the routes", () => {
    const auth = { loginLink: { appUrl: "https://app.example/login/link" } };
    const routes = buildSharedAuthRoutes({}, false, composeAppFeatures([], [], auth));
    expect(routes.loginLink?.requestHandler).toBe(AuthHandlers.requestLoginLink);
    expect(routes.sessionExchangeHandlers).toEqual(loginLinkExchange);
  });
});
