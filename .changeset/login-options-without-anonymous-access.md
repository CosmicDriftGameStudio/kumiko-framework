---
"@cosmicdrift/kumiko-framework": patch
---

The sign-in page shows "Forgot password?" and the other offered sign-in ways in an app without `anonymousAccess`.

<!-- kumiko-changes
feature: framework
type: fix
title: The sign-in page learns its options without anonymousAccess
detail: The sign-in page asks the server which ways to sign in exist. In an app without anonymousAccess that query was refused with 401, so the "Forgot password?" link stayed hidden although the reset flow was mounted. The server now answers this one query without a session, also when the browser still sends an expired session cookie. Every other handler of such an app keeps requiring a session.
-->
