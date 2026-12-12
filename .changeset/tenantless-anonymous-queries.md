---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
---

A query handler can declare `tenantlessAnonymous: true`, like a write handler. An anonymous single `POST /api/query` on a host that resolves no tenant then runs under SYSTEM_TENANT_ID instead of failing with 400 `tenant_required`. `auth-email-password:query:login-options` and `auth-mfa:query:challenge-info` declare it, so a sign-in page on the apex can show the passkey button and the second-factor prompt.

<!-- kumiko-changes
feature: framework
type: improvement
title: anonymous queries can run without a tenant
detail: defineQueryHandler accepts `tenantlessAnonymous: true`. An anonymous single POST /api/query without a resolvable tenant runs under SYSTEM_TENANT_ID for such a handler; /api/query-batch and a client-named X-Tenant get no exemption. Boot requires an anonymous-only access rule and an ip-scoped rateLimit, as for writes. Other anonymous queries keep answering 400 `tenant_required` on such a host. login-options and challenge-info are marked, so the sign-in page works on a host without a tenant.
affects: defineQueryHandler
-->
