---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-server-runtime": patch
---

A signup link can be described before it is confirmed: POST /api/auth/signup-link-info returns the masked address.

<!-- kumiko-changes
feature: auth-email-password
type: improvement
title: Signup links name their masked address
detail: POST /api/auth/signup-link-info with the token answers with maskedEmail for a live link and an empty object otherwise, without consuming it. Mounted together with signup by email link.
-->
