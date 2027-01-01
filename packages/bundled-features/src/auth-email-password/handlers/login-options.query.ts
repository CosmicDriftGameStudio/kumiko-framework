import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { AUTH_PASSKEY_LOGIN_VERIFY_HANDLER } from "../../auth-foundation/web/index.ts";
import { AuthHandlers, type LoginMethod } from "../web/constants.ts";

const LOGIN_METHOD_HANDLERS: Readonly<Record<LoginMethod, string>> = {
  password: AuthHandlers.login,
  code: AuthHandlers.requestLoginCode,
};

// Anonymous-readable so the (unauthenticated) login screen can show the
// forgot-password and unlock links only when the matching mail flows are
// actually mounted, without every app having to pass hrefs by hand.
// tenantlessAnonymous: it reads only ctx.registry, so a login page on a host
// that resolves no tenant (apex) can still ask.
export function createLoginOptionsQuery(configured: readonly LoginMethod[]) {
  return defineQueryHandler({
    name: "login-options",
    schema: z.object({}),
    access: { roles: ["anonymous"], anySignedIn: true },
    tenantlessAnonymous: true,
    rateLimit: { per: "ip+handler", limit: 30, windowSeconds: 60 },
    description:
      "Reports which optional login-page flows (password reset, account unlock, changing the own email address), which login methods (password, code) and whether passkey sign-in are available, readable without signing in, so the login screen links only to flows that exist.",
    handler: async (_query, ctx) => ({
      passwordReset: ctx.registry.getWriteHandler(AuthHandlers.requestPasswordReset) !== undefined,
      accountUnlock: ctx.registry.getWriteHandler(AuthHandlers.requestAccountUnlock) !== undefined,
      emailChange: ctx.registry.getWriteHandler(AuthHandlers.requestEmailChange) !== undefined,
      passkey: ctx.registry.getWriteHandler(AUTH_PASSKEY_LOGIN_VERIFY_HANDLER) !== undefined,
      // The configured order is kept: the login screen leads with the first method.
      loginMethods: configured.filter(
        (method) => ctx.registry.getWriteHandler(LOGIN_METHOD_HANDLERS[method]) !== undefined,
      ),
    }),
  });
}
