---
"@cosmicdrift/kumiko-bundled-features": minor
---

The 0.429 upgrade notes now name the three changes that broke apps on upgrade: the new token admin navs, the split of the auth provider deps type and the new `resolveTokenVerifier` deps.

<!-- kumiko-changes
feature: audit
type: breaking
title: Two new admin navs need a place in apps with their own workspaces
detail: `audit` brings `audit:nav:token-access` and `personal-access-tokens` brings `personal-access-tokens:nav:pat-admin`, both with `adminArea: "tenant"`. An app on the default admin-shell workspaces sees them without doing anything. An app whose own workspaces (`registerWorkspaces: false`) do not set `collectAdminArea: "tenant"`, or that passes an explicit `navAllowlist`, gets the boot warning `nav/screen-unreachable` for each, and a test that fails on boot warnings turns red.
migration: Give each of these navs your app registers a place in your tenant admin workspace (`personal-access-tokens:nav:pat-admin` exists only when the app mounts `personal-access-tokens`). Either set `collectAdminArea: "tenant"` on that workspace (it then collects every present and future tenant admin nav), or list the two QNs in its `nav` array, for example `nav: [..., "audit:nav:token-access", "personal-access-tokens:nav:pat-admin"]`. An app with an explicit `navAllowlist` adds the two QNs to that list. Only if the screens are meant to stay out of the sidebar, add the QNs to `navAllowlistExempt` instead.
affects: audit, personal-access-tokens, navAllowlistExempt
-->

<!-- kumiko-changes
feature: auth-foundation
type: breaking
title: AuthProviderBuildDeps is split, session store and tenant providers take AuthProviderBaseDeps
detail: `AuthProviderBaseDeps` (`{ db }`) is the deps type of the `build` function of `sessionStore`, `tenantResolver` and `tenantExistence` providers. `AuthProviderBuildDeps` keeps its name but now adds `redis`, `effectiveFeatures` and `onTokenRefused`, and is only the deps type of `tokenVerifier` providers. A `build` function of a session store or tenant provider that still declares its parameter as `AuthProviderBuildDeps` fails with TS2345, because it asks for more than the framework passes. An alias is not possible, the old name has a new meaning.
migration: Declare the parameter of your session store, tenant resolver and tenant existence `build` function as `AuthProviderBaseDeps` (exported from `@cosmicdrift/kumiko-bundled-features/auth-foundation`): `build: (deps: AuthProviderBaseDeps) => ...`. Token verifier providers keep `AuthProviderBuildDeps`.
affects: AuthProviderBuildDeps, AuthProviderBaseDeps
-->

<!-- kumiko-changes
feature: auth-foundation
type: breaking
title: resolveTokenVerifier needs redis and effectiveFeatures
detail: `resolveTokenVerifier(deps, rawToken)` requires `redis` and `effectiveFeatures` in `deps` next to `db` and `registry`. Both are required: without `effectiveFeatures` a token of a tenant that switched the feature off would be accepted. `redis` is part of `AuthProviderBuildDeps` and goes to every token verifier's `build`; `resolveTokenVerifier` itself does not enforce the MCP row budget.
migration: Pass both where you call `resolveTokenVerifier`, for example `resolveTokenVerifier({ db, registry, redis, effectiveFeatures }, rawToken)`. In an app, `redis` is the connection the server already holds and `effectiveFeatures` the same resolver you gave the server. In tests use `stack.redis.redis` and the function you passed as the stack option, or `() => new Set(stack.registry.features.keys())`.
affects: resolveTokenVerifier
-->
