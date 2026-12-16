---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-framework": patch
---

A personal access token now reads the same rows as its owner in the UI, also where an ownership rule depends on an auth claim.

<!-- kumiko-changes
feature: personal-access-tokens
type: fix
title: Tokens resolve the owner's auth claims, so ownership rules over claims return the owner's rows
detail: Login and tenant switch put the r.authClaims results into the JWT, but a token request carried none, so an ownership rule over a claim returned empty lists over /api/query and /api/mcp. A middleware now resolves the claims live on every token request (no cache), after the tenant state check, the route scoping and the rate limit, so a rejected request costs no hook run, unless the token verifier already returned claims. If a claim hook fails, the request answers 503 (claims_unavailable, repeatable) instead of an empty list; login and tenant switch stay best effort. A group change or a revoked membership shows on the next request. A claim hook now runs on every token request: look the claim up with `ctx.db`, a SYSTEM identity or a handler with its own `rateLimit`. A system-scope handler called as the user counts against the default limit (600 a minute per tenant and handler) that logins share, and a login over that limit signs a session without the claim.
-->
