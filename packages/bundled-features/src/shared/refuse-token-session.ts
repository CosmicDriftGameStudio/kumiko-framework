import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { AccessDeniedError, FrameworkReasons } from "@cosmicdrift/kumiko-framework/errors";

// Tokens never manage tokens: without this a leaked token with a broad scope could mint a
// successor or revoke the tokens of others. Applies to api and mcp tokens whatever scopes they carry.
export function refuseTokenSession(user: SessionUser): void {
  if (user.pat === undefined) return;
  throw new AccessDeniedError({
    message: "personal access tokens cannot manage personal access tokens",
    details: { reason: FrameworkReasons.tokenSessionManagesTokens },
  });
}
