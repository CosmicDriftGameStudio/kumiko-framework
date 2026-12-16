---
"@cosmicdrift/kumiko-bundled-features": minor
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Access tokens whose kind the app no longer allows are now reported to onTokenRefused (and the audit log) with the reason kind_not_allowed instead of silently resolving to nothing. The MCP route counts only tools the app exposes over MCP but the token scope excludes as scope rejections. Tenants with a customized admin-reset mail template must add the {passkeys} placeholder themselves; system templates are reseeded at boot. The sign-in link lookup gives up after 5 seconds so the Sign in button no longer stays disabled. LoginResponse and toLoginResponse moved to auth-foundation/web (still re-exported from auth-email-password/web).

<!-- kumiko-changes
feature: personal-access-tokens
type: fix
title: Tokens of a kind the app no longer allows are reported with their own reason
detail: onTokenRefused and the audit log now report kind_not_allowed for such tokens. The MCP route counts only tools excluded by the token scope as scope rejections. A customized admin-reset mail template needs the {passkeys} placeholder. The sign-in link lookup times out after 5 seconds.
-->

<!-- kumiko-changes
feature: personal-access-tokens
type: breaking
title: PatHandlers no longer carries revokeForUser
detail: The key `PatHandlers.revokeForUser` was dropped from the exported `PatHandlers` map in 0.429.0 without a note. The handler `personal-access-tokens:write:revoke-for-user` itself is unchanged.
affects: PatHandlers.revokeForUser
migration: Build the name with `qn(PAT_FEATURE, QnTypes.write, "revoke-for-user")` where `PatHandlers.revokeForUser` was used.
-->
